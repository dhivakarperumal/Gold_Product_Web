const assert = require('node:assert/strict');
const test = require('node:test');
const authModule = require('../src/modules/authModule');
const shopSubscriptionModule = require('../src/modules/shopSubscriptionModule');
const googleAuth = require('../src/utils/googleAuth');

const originalAuthMethods = {
  createAccessToken: authModule.createAccessToken,
  createSubscriptionAccessToken: authModule.createSubscriptionAccessToken,
  findUserForGoogleLogin: authModule.findUserForGoogleLogin
};
const originalGetAccountPlanForOwner = shopSubscriptionModule.getAccountPlanForOwner;
const originalVerifyGoogleCredential = googleAuth.verifyGoogleCredential;
const state = {
  user: {
    id: 8,
    user_id: 'shop-admin-uuid',
    email: 'owner@example.com',
    role: 'admin',
    status: 'Active'
  },
  accountPlan: { account_plan_type: 'live' },
  email: 'owner@example.com',
  verificationError: null
};

authModule.findUserForGoogleLogin = async (email) => (
  email === state.email ? state.user : null
);
authModule.createAccessToken = () => 'admin-token';
authModule.createSubscriptionAccessToken = () => 'checkout-token';
shopSubscriptionModule.getAccountPlanForOwner = async () => state.accountPlan;
googleAuth.verifyGoogleCredential = async () => {
  if (state.verificationError) throw state.verificationError;
  return { email: 'owner@example.com' };
};

const { loginWithGoogle } = require('../src/controllers/authController');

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

function resetState() {
  state.user = {
    id: 8,
    user_id: 'shop-admin-uuid',
    email: 'owner@example.com',
    role: 'admin',
    status: 'Active'
  };
  state.accountPlan = { account_plan_type: 'live' };
  state.email = 'owner@example.com';
  state.verificationError = null;
}

test('signs in an existing admin with a verified matching Google email', async () => {
  resetState();
  const res = createResponse();

  await loginWithGoogle({ body: { credential: 'verified-id-token' } }, res, assert.ifError);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.token, 'admin-token');
  assert.equal(res.body.user.user_id, state.user.user_id);
});

test('does not create or sign in accounts without a matching Google email', async () => {
  resetState();
  state.email = 'another-owner@example.com';
  const res = createResponse();

  await loginWithGoogle({ body: { credential: 'verified-id-token' } }, res, assert.ifError);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.token, undefined);
});

test('rejects Google sign-in for non-admin accounts', async () => {
  resetState();
  state.user.role = 'user';
  const res = createResponse();

  await loginWithGoogle({ body: { credential: 'verified-id-token' } }, res, assert.ifError);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.token, undefined);
});

test('issues only subscription checkout access for an expired Google admin account', async () => {
  resetState();
  state.accountPlan = { account_plan_type: 'expired' };
  const res = createResponse();

  await loginWithGoogle({ body: { credential: 'verified-id-token' } }, res, assert.ifError);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'TRIAL_EXPIRED');
  assert.equal(res.body.checkoutToken, 'checkout-token');
  assert.equal(res.body.token, undefined);
});

test('rejects invalid Google credentials and malformed requests', async () => {
  resetState();
  state.verificationError = new googleAuth.InvalidGoogleCredentialError();
  const invalidCredentialResponse = createResponse();
  await loginWithGoogle(
    { body: { credential: 'invalid-id-token' } },
    invalidCredentialResponse,
    assert.ifError
  );
  assert.equal(invalidCredentialResponse.statusCode, 401);

  const malformedResponse = createResponse();
  await loginWithGoogle({ body: {} }, malformedResponse, assert.ifError);
  assert.equal(malformedResponse.statusCode, 400);
});

test.after(() => {
  Object.assign(authModule, originalAuthMethods);
  shopSubscriptionModule.getAccountPlanForOwner = originalGetAccountPlanForOwner;
  googleAuth.verifyGoogleCredential = originalVerifyGoogleCredential;
});
