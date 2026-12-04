const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { getManagedUserDetails } = require('../src/modules/authModule');

const originalExecute = pool.execute;
const calls = [];

pool.execute = async (query, values) => {
  calls.push({ query, values });
  if (calls.length === 1) {
    return [[{
      id: 8,
      user_id: 'shop-owner-uuid',
      username: 'owner',
      notification_preferences: '{"email":false}'
    }], []];
  }
  return [[{
    loans: '4',
    billings: '12',
    tack_orders: '3',
    customers: '9',
    products: '27'
  }], []];
};

test('returns business counts scoped to the selected user account', async () => {
  calls.length = 0;
  const user = await getManagedUserDetails(8);

  assert.deepEqual(user.usage_counts, {
    loans: 4,
    billings: 12,
    tack_orders: 3,
    customers: 9,
    products: 27
  });
  assert.deepEqual(user.notification_preferences, { email: false, orders: true });
  assert.deepEqual(calls[1].values, Array(6).fill('shop-owner-uuid'));
  for (const table of ['loans', 'billings', 'tack_orders', 'loan_customers', 'products']) {
    assert.match(calls[1].query, new RegExp(`FROM ${table}\\b`));
  }
});

test.after(() => {
  pool.execute = originalExecute;
});
