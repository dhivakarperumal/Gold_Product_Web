const assert = require('node:assert/strict');
const test = require('node:test');
const authModule = require('../src/modules/authModule');

const originalGetManagedUserDetails = authModule.getManagedUserDetails;
let requestedUserId;
let requestedOwnerUserId;
let managedUser;
let moduleError;

authModule.getManagedUserDetails = async (id, ownerUserId) => {
  requestedUserId = id;
  requestedOwnerUserId = ownerUserId;
  if (moduleError) throw moduleError;
  return managedUser;
};

const { getManagedUser } = require('../src/controllers/authController');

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

test('returns safe details for the requested managed user', async () => {
  requestedUserId = null;
  requestedOwnerUserId = null;
  managedUser = { id: 12, username: 'jane', address: 'Main Road' };
  moduleError = null;
  const res = createResponse();

  await getManagedUser({
    params: { id: '12' },
    adminUser: { id: 3, user_id: 'admin-uuid', role: 'admin' }
  }, res, assert.ifError);

  assert.equal(requestedUserId, 12);
  assert.equal(requestedOwnerUserId, 'admin-uuid');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { user: managedUser });
});

test('superadmins receive unscoped managed-user details', async () => {
  requestedOwnerUserId = undefined;
  managedUser = { id: 12, username: 'jane' };
  moduleError = null;
  const res = createResponse();

  await getManagedUser({
    params: { id: '12' },
    adminUser: { id: 1, user_id: 'superadmin-uuid', role: 'superadmin' }
  }, res, assert.ifError);

  assert.equal(requestedOwnerUserId, null);
});

test('rejects invalid IDs and reports users that do not exist', async () => {
  requestedUserId = null;
  const invalidResponse = createResponse();
  await getManagedUser({
    params: { id: 'invalid' },
    adminUser: { id: 3, user_id: 'admin-uuid', role: 'admin' }
  }, invalidResponse, assert.ifError);
  assert.equal(invalidResponse.statusCode, 400);
  assert.equal(requestedUserId, null);

  managedUser = null;
  const missingResponse = createResponse();
  await getManagedUser({
    params: { id: '404' },
    adminUser: { id: 3, user_id: 'admin-uuid', role: 'admin' }
  }, missingResponse, assert.ifError);
  assert.equal(missingResponse.statusCode, 404);
  assert.deepEqual(missingResponse.body, { message: 'Customer not found' });
});

test.after(() => {
  authModule.getManagedUserDetails = originalGetManagedUserDetails;
});
