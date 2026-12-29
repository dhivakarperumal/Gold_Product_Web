const assert = require('node:assert/strict');
const test = require('node:test');
const { OAuth2Client } = require('google-auth-library');
const googleAuth = require('../src/utils/googleAuth');

const originalVerifyIdToken = OAuth2Client.prototype.verifyIdToken;
const originalClientId = process.env.GOOGLE_CLIENT_ID;
const originalViteClientId = process.env.VITE_GOOGLE_CLIENT_ID;
const state = { options: null, payload: { email: ' OWNER@EXAMPLE.COM ', email_verified: true } };

OAuth2Client.prototype.verifyIdToken = async function (options) {
  state.options = options;
  return { getPayload: () => state.payload };
};

test('verifies Google ID tokens against the configured audience and normalized verified email', async () => {
  process.env.GOOGLE_CLIENT_ID = 'web-client-id';
  state.options = null;
  state.payload = { email: ' OWNER@EXAMPLE.COM ', email_verified: true };

  assert.deepEqual(
    await googleAuth.verifyGoogleCredential('google-id-token'),
    { email: 'owner@example.com' }
  );
  assert.deepEqual(state.options, { idToken: 'google-id-token', audience: 'web-client-id' });
});

test('accepts the frontend-prefixed OAuth client ID as a backend configuration fallback', async () => {
  delete process.env.GOOGLE_CLIENT_ID;
  process.env.VITE_GOOGLE_CLIENT_ID = 'web-client-id';
  state.options = null;
  state.payload = { email: 'owner@example.com', email_verified: true };

  assert.deepEqual(
    await googleAuth.verifyGoogleCredential('google-id-token'),
    { email: 'owner@example.com' }
  );
  assert.deepEqual(state.options, { idToken: 'google-id-token', audience: 'web-client-id' });
});

test('rejects Google identities without a verified email', async () => {
  process.env.GOOGLE_CLIENT_ID = 'web-client-id';
  state.payload = { email: 'owner@example.com', email_verified: false };

  await assert.rejects(
    googleAuth.verifyGoogleCredential('google-id-token'),
    googleAuth.InvalidGoogleCredentialError
  );
});

test('reports missing server-side Google OAuth configuration', async () => {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.VITE_GOOGLE_CLIENT_ID;

  await assert.rejects(
    googleAuth.verifyGoogleCredential('google-id-token'),
    googleAuth.GoogleSignInConfigurationError
  );
});

test.after(() => {
  OAuth2Client.prototype.verifyIdToken = originalVerifyIdToken;
  if (originalClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
  else process.env.GOOGLE_CLIENT_ID = originalClientId;
  if (originalViteClientId === undefined) delete process.env.VITE_GOOGLE_CLIENT_ID;
  else process.env.VITE_GOOGLE_CLIENT_ID = originalViteClientId;
});
