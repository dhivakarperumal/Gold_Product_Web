const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { getLatestProductCode } = require('../src/modules/productModule');

test('latest product code uses saved shop format and a padded sequence', async (context) => {
  const originalExecute = pool.execute;
  const calls = [];
  pool.execute = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM users')) {
      return [[{ shop_name: 'Sri Gold Shop' }]];
    }
    if (sql.includes('admin_code_settings')) return [[]];
    if (sql.includes('admin_code_sequences')) return [[]];
    return [[{ max_number: 9 }]];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  assert.equal(await getLatestProductCode('owner-user-id'), 'SR-PR-010');
  assert.deepEqual(calls[0].params, ['owner-user-id']);
  assert.deepEqual(calls[2].params, ['owner-user-id', 'product']);
  assert.deepEqual(calls[3].params, ['-', 'owner-user-id', '^SR-PR-[0-9]+$']);
});

test('latest product code requires a linked, active gold shop', async (context) => {
  const originalExecute = pool.execute;
  let callCount = 0;
  pool.execute = async () => {
    callCount += 1;
    return callCount === 1 ? [[]] : [[]];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  await assert.rejects(getLatestProductCode('owner-user-id'), /linked gold shop is required/);
  assert.equal(callCount, 1);
});
