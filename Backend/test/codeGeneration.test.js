const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  formatCode,
  formatInvoiceNumber,
  generateInvoiceNumber,
  getDefaultCodeSettings,
  normalizeCodeSettings,
  readCodeSettings,
  saveCodeSettings
} = require('../src/modules/codeGenerationModule');

test('defaults all record types to shop-prefixed codes with three digit sequences', () => {
  const settings = getDefaultCodeSettings('Sri Gold');
  assert.equal(settings.shopPrefix, 'SR');
  assert.equal(formatCode('product', settings, 1), 'SR-PR-001');
  assert.equal(formatCode('tackOrder', settings, 1), 'SR-TO-001');
  assert.equal(formatCode('billing', settings, 1), 'SR-BILL-001');
  assert.equal(formatCode('loan', settings, 1), 'SR-LOAN-001');
  assert.equal(formatCode('customer', settings, 1), 'SR-CUST-001');
  assert.equal(formatCode('category', settings, 1), 'SR-CAT-001');
  assert.equal(formatCode('metal', settings, 1), 'SR-MET-001');
});

test('formats invoice numbers with the shop prefix, date, and three-digit sequence', () => {
  assert.equal(formatInvoiceNumber('Sri Gold Shop', new Date(2026, 11, 8), 1), 'SR-20261208-001');
  assert.equal(formatInvoiceNumber('M.S. Jewellers', new Date(2026, 11, 8), 11), 'MS-20261208-011');
});

test('generates a locked shop-scoped invoice sequence that continues across dates', async (context) => {
  const originalGetConnection = pool.getConnection;
  const queries = [];
  let sequenceValue = 0;
  let maxInvoiceNumber = 0;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values) => {
      queries.push({ sql, values });
      if (sql.includes('FROM users')) return [[{ shop_name: 'M.S. Jewellers' }]];
      if (sql.includes('SELECT next_number')) return [[{ next_number: sequenceValue }]];
      if (sql.includes('SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(invoice_no')) {
        return [[{ max_number: maxInvoiceNumber }]];
      }
      if (sql.includes('UPDATE admin_code_sequences')) {
        sequenceValue = values[0];
      }
      return [{ affectedRows: 1 }];
    }
  };
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  const firstInvoiceNumber = await generateInvoiceNumber('shop-owner-id', new Date(2026, 11, 8));
  maxInvoiceNumber = 7;
  const nextInvoiceNumber = await generateInvoiceNumber('shop-owner-id', new Date(2026, 11, 9));

  assert.equal(firstInvoiceNumber, 'MS-20261208-001');
  assert.equal(nextInvoiceNumber, 'MS-20261209-008');
  assert.ok(queries.some(({ sql, values }) => (
    sql.includes('FOR UPDATE') && values[1] === 'billingInvoice'
  )));
  assert.ok(queries.some(({ sql, values }) => (
    sql.includes('FROM billings') && values[1] === '^MS-[0-9]{8}-[0-9]+$'
  )));
  assert.ok(queries.some(({ sql, values }) => (
    sql.includes('UPDATE admin_code_sequences') && values[0] === 8
  )));
});

test('stores per-admin code settings and reads them back for that shop', async (context) => {
  const originalExecute = pool.execute;
  const savedSettings = {
    ...getDefaultCodeSettings('Sri Gold'),
    shopPrefix: 'SG',
    codes: {
      ...getDefaultCodeSettings('Sri Gold').codes,
      product: { prefix: 'ITEM', digits: 4 }
    }
  };
  let savedValues;
  pool.execute = async (sql, values) => {
    if (sql.includes('INSERT INTO admin_code_settings')) {
      savedValues = values;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes('FROM users')) return [[{ shop_name: 'Sri Gold' }]];
    if (sql.includes('FROM admin_code_settings')) {
      return [[{ settings_json: JSON.stringify(savedSettings) }]];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };
  context.after(() => { pool.execute = originalExecute; });

  await saveCodeSettings(savedSettings, 'admin-user-id');
  const loaded = await readCodeSettings('admin-user-id');
  assert.equal(savedValues[0], 'admin-user-id');
  assert.deepEqual(JSON.parse(savedValues[1]), savedSettings);
  assert.deepEqual(loaded, savedSettings);
});

test('normalizes admin code settings and rejects malformed code formats', () => {
  const settings = getDefaultCodeSettings('Sri Gold');
  const normalized = normalizeCodeSettings({
    ...settings,
    shopPrefix: 'sg',
    separator: '_',
    codes: {
      ...settings.codes,
      product: { prefix: 'prd', digits: '4' }
    }
  });
  assert.equal(normalized.error, undefined);
  assert.equal(normalized.settings.shopPrefix, 'SG');
  assert.deepEqual(normalized.settings.codes.product, { prefix: 'PRD', digits: 4 });

  assert.match(normalizeCodeSettings({ ...settings, shopPrefix: 'S-' }).error, /Shop prefix/);
  assert.match(normalizeCodeSettings({ ...settings, separator: '.' }).error, /separator/);
  assert.match(normalizeCodeSettings({
    ...settings,
    codes: { ...settings.codes, loan: { prefix: 'LOAN', digits: 9 } }
  }).error, /number length/);
});
