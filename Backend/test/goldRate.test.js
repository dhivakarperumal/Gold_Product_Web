const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { normalizeBatch } = require('../src/controllers/goldRateController');
const {
  createRateBatch,
  ensureGoldRateIndexes,
  findGoldRateForPurity,
  getConfiguredRateSpecs,
  RATE_SPECS
} = require('../src/modules/goldRateModule');

const validRequest = () => ({
  rate_date: '2026-06-01',
  effective_from: '2026-06-01T09:00',
  making_charge_type: 'Percentage',
  making_charge_value: 12,
  wastage_percentage: 2,
  reason: 'Daily market update',
  rates: {
    gold_999: 10000,
    gold_916: 9160,
    gold_833: 8330,
    gold_750: 7500,
    gold_585: 5850,
    silver_999: 150,
    platinum_950: 3500,
    platinum_900: 3300,
    diamond_df_vvs: 250000,
    diamond_gh_vs: 150000,
    diamond_ij_si: 90000
  }
});

test('normalizes a complete rate set without mixing gold and silver 999 purities', () => {
  const result = normalizeBatch(validRequest());
  assert.equal(result.error, undefined);
  assert.equal(result.batch.rates.gold_999, 10000);
  assert.equal(result.batch.rates.silver_999, 150);
  assert.equal(result.batch.rates.platinum_950, 3500);
  assert.equal(result.batch.rates.diamond_df_vvs, 250000);
  assert.equal(result.batch.reason, 'Daily market update');
});

test('defines platinum as per gram and diamond quality rates as per carat', () => {
  assert.deepEqual(
    RATE_SPECS.filter((spec) => spec.metal_type === 'Platinum').map(({ purity, rate_unit }) => [purity, rate_unit]),
    [['950', 'gram'], ['900', 'gram']]
  );
  assert.deepEqual(
    RATE_SPECS.filter((spec) => spec.metal_type === 'Diamond').map(({ purity, rate_unit }) => [purity, rate_unit]),
    [['D-F / VVS', 'carat'], ['G-H / VS', 'carat'], ['I-J / SI', 'carat']]
  );
});

test('allows omitted purity rates but rejects invalid entered rates', () => {
  const missing = validRequest();
  delete missing.rates.diamond_gh_vs;
  const partialResult = normalizeBatch(missing);
  assert.equal(partialResult.error, undefined);
  assert.equal(partialResult.batch.rateSpecs.length, RATE_SPECS.length - 1);

  const zero = validRequest();
  zero.rates.gold_916 = 0;
  assert.match(normalizeBatch(zero).error, /gold 916/i);

  const boolean = validRequest();
  boolean.rates.gold_916 = true;
  assert.match(normalizeBatch(boolean).error, /gold 916/i);

  const invalidDate = validRequest();
  invalidDate.rate_date = '2026-02-30';
  assert.match(normalizeBatch(invalidDate).error, /rate date/i);

  const empty = validRequest();
  empty.rates = {};
  assert.match(normalizeBatch(empty).error, /at least one/i);
});

test('normalizes rates only for configured metal purities', () => {
  const configuredPurities = [
    { key: 'copper::999', metal_type: 'Copper', purity: '999', rate_unit: 'gram' },
    { key: 'gold::22k', metal_type: 'Gold', purity: '22K', rate_unit: 'gram' }
  ];
  const request = {
    ...validRequest(),
    rates: [
      { metal_type: 'Copper', purity: '999', rate_per_unit: 123 },
      { metal_type: 'Gold', purity: '22K', rate_per_unit: 6500 }
    ]
  };
  const result = normalizeBatch(request, configuredPurities);

  assert.equal(result.error, undefined);
  assert.deepEqual(result.batch.rateSpecs, configuredPurities);
  assert.deepEqual(result.batch.rates, {
    'copper::999': 123,
    'gold::22k': 6500
  });

  const partialResult = normalizeBatch({ ...request, rates: [request.rates[0]] }, configuredPurities);
  assert.equal(partialResult.error, undefined);
  assert.deepEqual(partialResult.batch.rateSpecs.map(({ key }) => key), ['copper::999']);
  assert.deepEqual(partialResult.batch.rates, { 'copper::999': 123 });

  request.rates.push({ metal_type: 'Gold', purity: '24K', rate_per_unit: 7100 });
  assert.match(normalizeBatch(request, configuredPurities).error, /configured metal purities/i);
});

test('removes the unique rate-date index so rate sets can be revised on the same date', async (context) => {
  const originalExecute = pool.execute;
  const originalQuery = pool.query;
  const schemaChanges = [];
  pool.execute = async () => [[
    { INDEX_NAME: 'uq_gold_rates_user_date_metal_purity' },
    { INDEX_NAME: 'uq_gold_rates_batch_metal_purity' },
    { INDEX_NAME: 'idx_gold_rates_user_current' }
  ]];
  pool.query = async (query) => {
    schemaChanges.push(query);
    return [{ affectedRows: 0 }];
  };
  context.after(() => {
    pool.execute = originalExecute;
    pool.query = originalQuery;
  });

  await ensureGoldRateIndexes();

  assert.deepEqual(schemaChanges, [
    'ALTER TABLE gold_rates DROP INDEX uq_gold_rates_user_date_metal_purity'
  ]);
});

test('loads active rate purities from the authenticated metal catalog', async (context) => {
  const originalExecute = pool.execute;
  let query;
  let params;
  pool.execute = async (sql, values) => {
    query = sql;
    params = values;
    return [[
      { name: 'Gold', purity: '22K', purity_options: '[{"purity":"22K","price":6500},{"purity":"24K","price":7100}]' },
      { name: 'Silver', purity: '999', purity_options: null }
    ]];
  };
  context.after(() => { pool.execute = originalExecute; });

  const specs = await getConfiguredRateSpecs('authenticated-user-uuid');
  assert.match(query, /created_by = \?/);
  assert.match(query, /status = 'Active'/);
  assert.deepEqual(params, ['authenticated-user-uuid']);
  assert.deepEqual(specs.map(({ metal_type, purity }) => [metal_type, purity]), [
    ['Gold', '22K'],
    ['Gold', '24K'],
    ['Silver', '999']
  ]);
});

test('creates rate rows for configured metal purities rather than the legacy defaults', async (context) => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const insertedRates = [];
  const insertedHistory = [];
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      if (query.includes('INSERT INTO gold_rates')) {
        insertedRates.push(values);
        return [{ insertId: 41 }];
      }
      if (query.includes('INSERT INTO gold_rate_history')) {
        insertedHistory.push(values);
        return [{ insertId: 1 }];
      }
      throw new Error(`Unexpected rate query: ${query}`);
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async (query) => {
    assert.match(query, /FROM gold_rates/);
    return [[]];
  };
  context.after(() => {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  });

  await createRateBatch({
    rate_date: '2026-06-01',
    effective_from: '2026-06-01 09:00:00',
    making_charge_type: 'Percentage',
    making_charge_value: 12,
    wastage_percentage: 2,
    rates: { 'copper::999': 123 },
    rateSpecs: [{ key: 'copper::999', metal_type: 'Copper', purity: '999', rate_unit: 'gram' }],
    reason: 'Configured metal update'
  }, 'authenticated-user-uuid');

  assert.equal(insertedRates.length, 1);
  assert.equal(insertedRates[0][3], 'Copper');
  assert.equal(insertedRates[0][4], '999');
  assert.equal(insertedRates[0][5], 123);
  assert.equal(insertedHistory.length, 1);
});

test('matches purity labels to the configured rate for the selected metal', () => {
  const current = {
    rates: [
      { metal_type: 'Gold', purity: '916', rate_per_gram: 9160 },
      { metal_type: 'Gold', purity: '999', rate_per_gram: 10000 },
      { metal_type: 'Silver', purity: '999', rate_per_gram: 150 },
      { metal_type: 'Platinum', purity: '950', rate_per_gram: 3500 },
      { metal_type: 'Diamond', purity: 'D-F / VVS', rate_per_gram: 250000, rate_unit: 'carat' }
    ]
  };
  assert.equal(findGoldRateForPurity(current, '22K')?.rate_per_gram, 9160);
  assert.equal(findGoldRateForPurity(current, '24K / 999')?.rate_per_gram, 10000);
  assert.equal(findGoldRateForPurity(current, '999', 'Silver')?.rate_per_gram, 150);
  assert.equal(findGoldRateForPurity(current, '950', 'Platinum')?.rate_per_gram, 3500);
  assert.equal(findGoldRateForPurity(current, 'D-F / VVS', 'Diamond')?.rate_per_gram, 250000);
  assert.equal(findGoldRateForPurity(current, 'D-F / VVS', 'Gold'), null);
  assert.equal(findGoldRateForPurity(current, '14K')?.rate_per_gram, undefined);
});
