const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  deleteUser,
  getManagedUserDetails,
  listUsers,
  updateUser
} = require('../src/modules/authModule');

const originalExecute = pool.execute;

test('regular admins only list accounts they created', async () => {
  let call;
  pool.execute = async (query, values) => {
    call = { query, values };
    return [[], []];
  };

  await listUsers({}, 'admin-uuid');

  assert.match(call.query, /WHERE created_by = \?/);
  assert.deepEqual(call.values, ['admin-uuid']);
});

test('registered-user directory can exclude accounts linked to loan customers', async () => {
  let query;
  pool.execute = async (statement) => {
    query = statement;
    return [[], []];
  };

  await listUsers({}, 'admin-uuid', true);

  assert.match(query, /NOT EXISTS\s*\(\s*SELECT 1 FROM loan_customers loan_customer/i);
  assert.match(query, /loan_customer\.user_id = users\.id/);
});

test('registered-user directory can include the authenticated admin account', async () => {
  let call;
  pool.execute = async (query, values) => {
    call = { query, values };
    return [[], []];
  };

  await listUsers({}, 'admin-uuid', true, true);

  assert.match(call.query, /WHERE \(created_by = \? OR user_id = \?\)/);
  assert.match(call.query, /NOT EXISTS\s*\(\s*SELECT 1 FROM loan_customers loan_customer/i);
  assert.deepEqual(call.values, ['admin-uuid', 'admin-uuid']);
});

test('superadmin listing remains global', async () => {
  let query;
  pool.execute = async (statement) => {
    query = statement;
    return [[], []];
  };

  await listUsers({});

  assert.doesNotMatch(query, /created_by = \?/);
});

test('managed-user details are owner-scoped before counts are queried', async () => {
  const calls = [];
  pool.execute = async (query, values) => {
    calls.push({ query, values });
    if (calls.length === 1) {
      return [[{
        id: 8,
        user_id: 'customer-uuid',
        notification_preferences: null
      }], []];
    }
    return [[{
      loans: 0,
      billings: 0,
      tack_orders: 0,
      customers: 0,
      products: 0
    }], []];
  };

  const user = await getManagedUserDetails(8, 'admin-uuid');

  assert.match(calls[0].query, /WHERE id = \? AND created_by = \?/);
  assert.deepEqual(calls[0].values, [8, 'admin-uuid']);
  assert.equal(user.user_id, 'customer-uuid');
});

test('updates and deletes require the same owner scope', async () => {
  const updateCalls = [];
  pool.execute = async (query, values) => {
    updateCalls.push({ query, values });
    return updateCalls.length === 1
      ? [{ affectedRows: 1 }, []]
      : [[{ id: 8, user_id: 'customer-uuid' }], []];
  };

  const updated = await updateUser(8, {
    username: 'customer',
    name: 'Customer',
    email: 'customer@example.com',
    phone: '',
    role: 'user',
    status: 'active',
    updatedBy: 'admin-uuid',
    ownerUserId: 'admin-uuid'
  });

  assert.match(updateCalls[0].query, /updated_by = \?/);
  assert.match(updateCalls[0].query, /WHERE id = \? AND created_by = \?/);
  assert.deepEqual(updateCalls[0].values.slice(-3), ['admin-uuid', 8, 'admin-uuid']);
  assert.match(updateCalls[1].query, /WHERE id = \? AND created_by = \?/);
  assert.equal(updated.user_id, 'customer-uuid');

  let deleteCall;
  pool.execute = async (query, values) => {
    deleteCall = { query, values };
    return [{ affectedRows: 1 }, []];
  };
  assert.equal(await deleteUser(8, 'admin-uuid'), true);
  assert.match(deleteCall.query, /WHERE id = \? AND created_by = \?/);
  assert.deepEqual(deleteCall.values, [8, 'admin-uuid']);
});

test.after(() => {
  pool.execute = originalExecute;
});
