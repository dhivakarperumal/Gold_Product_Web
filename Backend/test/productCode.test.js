const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { getLatestProductCode } = require('../src/modules/productModule');

test('latest product code includes shop initials, shop ID, and a padded sequence', async (context) => {
  const originalExecute = pool.execute;
  const calls = [];
  pool.execute = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM users')) {
      return [[{ id: 4, shop_name: 'Sri Gold Shop' }]];
    }
    return [[{ latest_number: 9 }]];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  assert.equal(await getLatestProductCode('owner-user-id'), 'SR-4-010');
  assert.deepEqual(calls[0].params, ['owner-user-id']);
  assert.deepEqual(calls[1].params, ['owner-user-id', '^SR-4-[0-9]+$']);
});

test('latest product code requires a linked, active gold shop', async (context) => {
  const originalExecute = pool.execute;
  let callCount = 0;
  pool.execute = async () => {
    callCount += 1;
    return [[]];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  await assert.rejects(getLatestProductCode('owner-user-id'), /linked gold shop is required/);
  assert.equal(callCount, 1);
});
