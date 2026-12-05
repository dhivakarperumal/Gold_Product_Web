const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { requestSubscriptionAssistance } = require('../src/modules/shopSubscriptionModule');

test('subscription assistance returns active Super Admin contact details and logs the request', async (context) => {
  const originalExecute = pool.execute;
  const calls = [];
  pool.execute = async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes('FROM gold_shops')) return [[{ id: 12 }]];
    if (sql.includes("LOWER(role) = 'superadmin'")) {
      return [[{ name: 'Super Admin', email: 'admin@example.com', phone: '9876543210' }]];
    }
    return [{ affectedRows: 1 }];
  };
  context.after(() => { pool.execute = originalExecute; });

  const result = await requestSubscriptionAssistance({ id: 4, user_id: 'shop-owner-uuid' });

  assert.deepEqual(result, {
    requested: true,
    superAdminContact: {
      name: 'Super Admin',
      email: 'admin@example.com',
      phone: '9876543210'
    }
  });
  assert.equal(calls.length, 3);
  assert.match(calls[2].sql, /subscription\.assistance_requested/);
  assert.deepEqual(calls[2].values.slice(0, 2), [12, 4]);
});
