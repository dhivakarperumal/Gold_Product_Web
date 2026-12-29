const { OAuth2Client } = require('google-auth-library');

class GoogleSignInConfigurationError extends Error {
  constructor() {
    super('Google sign-in is not configured');
    this.name = 'GoogleSignInConfigurationError';
  }
}

class InvalidGoogleCredentialError extends Error {
  constructor() {
    super('The Google sign-in credential is invalid');
    this.name = 'InvalidGoogleCredentialError';
  }
}

let oauthClient;
let oauthClientId;

async function verifyGoogleCredential(credential) {
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) throw new GoogleSignInConfigurationError();
  if (typeof credential !== 'string' || !credential || credential.length > 8192) {
    throw new InvalidGoogleCredentialError();
  }

  if (!oauthClient || oauthClientId !== clientId) {
    oauthClient = new OAuth2Client(clientId);
    oauthClientId = clientId;
  }

  let ticket;
  try {
    ticket = await oauthClient.verifyIdToken({ idToken: credential, audience: clientId });
  } catch (error) {
    if (error?.response || error?.code) throw error;
    throw new InvalidGoogleCredentialError();
  }

  const payload = ticket.getPayload();
  if (payload?.email_verified !== true || typeof payload.email !== 'string' || !payload.email.trim()) {
    throw new InvalidGoogleCredentialError();
  }

  return { email: payload.email.trim().toLowerCase() };
}

module.exports = {
  GoogleSignInConfigurationError,
  InvalidGoogleCredentialError,
  verifyGoogleCredential
};
