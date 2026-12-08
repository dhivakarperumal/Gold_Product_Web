const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { ensureGoldRateIndexes } = require('../src/modules/goldRateModule');

test('gold rate index migration allows replacement batches on the same date', async (context) => {
  const originalExecute = pool.execute;
  const originalQuery = pool.query;
  const statements = [];

  pool.execute = async (sql) => {
    statements.push(sql);
    if (sql.includes('information_schema.STATISTICS')) {
      return [[
        { INDEX_NAME: 'uq_gold_rates_user_date_metal_purity' },
        { INDEX_NAME: 'idx_gold_rates_user_current' }
      ]];
    }
    return [[]];
  };
  pool.query = async (sql) => {
    statements.push(sql);
    return [[]];
  };
  context.after(() => {
    pool.execute = originalExecute;
    pool.query = originalQuery;
  });

  await ensureGoldRateIndexes();

  assert.ok(statements.includes(
    'ALTER TABLE gold_rates DROP INDEX uq_gold_rates_user_date_metal_purity'
  ));
  assert.ok(statements.includes(
    'ALTER TABLE gold_rates ADD INDEX idx_gold_rates_user_date (user_id, rate_date)'
  ));
  assert.ok(!statements.some((sql) => sql.includes(
    'ADD UNIQUE KEY uq_gold_rates_user_date_metal_purity'
  )));
});
