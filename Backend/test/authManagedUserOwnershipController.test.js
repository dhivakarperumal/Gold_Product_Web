const assert = require('node:assert/strict');
const test = require('node:test');
const authModule = require('../src/modules/authModule');

const originalCreateUser = authModule.createUser;
const originalListUsers = authModule.listUsers;
const originalUpdateUser = authModule.updateUser;
const originalDeleteUser = authModule.deleteUser;
let captured;

authModule.createUser = async (input) => {
  captured = input;
  return { id: 12 };
};
authModule.listUsers = async (
  dateRange, ownerUserId, excludeLoanCustomerAccounts, includeOwnerAccount
) => {
  captured = { dateRange, ownerUserId, excludeLoanCustomerAccounts, includeOwnerAccount };
  return [];
};
authModule.updateUser = async (id, input) => {
  captured = { id, ...input };
  return { id };
};
authModule.deleteUser = async (id, ownerUserId) => {
  captured = { id, ownerUserId };
  return true;
};

const {
  createManagedUser,
  getUsers,
  removeManagedUser,
  updateManagedUser
} = require('../src/controllers/authController');

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

const adminUser = { id: 4, user_id: 'admin-uuid', role: 'admin' };

test('new accounts record the authenticated admin as creator and updater', async () => {
  captured = null;
  const res = createResponse();
  await createManagedUser({
    body: {
      username: 'staff',
      name: 'Staff User',
      email: 'staff@example.com',
      password: 'password123'
    },
    adminUser
  }, res, assert.ifError);

  assert.equal(captured.createdBy, adminUser.user_id);
  assert.equal(captured.updatedBy, adminUser.user_id);
  assert.equal(res.statusCode, 201);
});

test('dealer-role accounts can no longer be created or updated', async () => {
  captured = null;
  const createRes = createResponse();
  await createManagedUser({
    body: {
      username: 'former-dealer',
      name: 'Former Dealer',
      email: 'former-dealer@example.com',
      password: 'password123',
      role: 'dealer'
    },
    adminUser
  }, createRes, assert.ifError);
  assert.equal(createRes.statusCode, 400);
  assert.equal(captured, null);

  const updateRes = createResponse();
  await updateManagedUser({
    params: { id: '12' },
    body: {
      username: 'former-dealer',
      name: 'Former Dealer',
      email: 'former-dealer@example.com',
      role: 'dealer'
    },
    adminUser
  }, updateRes, assert.ifError);
  assert.equal(updateRes.statusCode, 400);
  assert.equal(captured, null);
});

test('user list, update, and delete controllers pass authenticated owner scope', async () => {
  captured = null;
  await getUsers({
    query: { excludeLoanCustomers: 'true', includeCurrentAdmin: 'true' },
    adminUser
  }, createResponse(), assert.ifError);
  assert.equal(captured.ownerUserId, adminUser.user_id);
  assert.equal(captured.excludeLoanCustomerAccounts, true);
  assert.equal(captured.includeOwnerAccount, true);

  await updateManagedUser({
    params: { id: '12' },
    body: {
      username: 'staff',
      name: 'Staff User',
      email: 'staff@example.com',
      role: 'user',
      status: 'active'
    },
    adminUser
  }, createResponse(), assert.ifError);
  assert.equal(captured.ownerUserId, adminUser.user_id);
  assert.equal(captured.updatedBy, adminUser.user_id);

  await removeManagedUser({
    params: { id: '12' },
    adminUser
  }, createResponse(), assert.ifError);
  assert.equal(captured.ownerUserId, adminUser.user_id);
});

test('superadmin listing and mutations remain global', async () => {
  const superadmin = { id: 1, user_id: 'superadmin-uuid', role: 'superadmin' };

  await getUsers({ query: {}, adminUser: superadmin }, createResponse(), assert.ifError);
  assert.equal(captured.ownerUserId, null);

  await updateManagedUser({
    params: { id: '12' },
    body: {
      username: 'staff',
      name: 'Staff User',
      email: 'staff@example.com',
      role: 'user'
    },
    adminUser: superadmin
  }, createResponse(), assert.ifError);
  assert.equal(captured.ownerUserId, null);

  await removeManagedUser({
    params: { id: '12' },
    adminUser: superadmin
  }, createResponse(), assert.ifError);
  assert.equal(captured.ownerUserId, null);
});

test.after(() => {
  authModule.createUser = originalCreateUser;
  authModule.listUsers = originalListUsers;
  authModule.updateUser = originalUpdateUser;
  authModule.deleteUser = originalDeleteUser;
});
