const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  createRazorpayOrder,
  verifyRazorpayWebhookSignature,
  verifySubscriptionCheckoutSignature
} = require('../src/services/razorpayClient');

const originalFetch = global.fetch;
const originalConsoleError = console.error;
const originalKeyId = process.env.RAZORPAY_KEY_ID;
const originalKeySecret = process.env.RAZORPAY_KEY_SECRET;
const originalWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

test('verifies Razorpay API errors and recurring signatures without leaking secrets', async () => {
  const keyId = 'rzp_test_diagnostic_key';
  const keySecret = 'diagnostic_secret_value';
  const webhookSecret = 'recurring_webhook_test_secret';
  const paymentId = 'pay_recurring123';
  const subscriptionId = 'sub_recurring123';
  const rawBody = Buffer.from('{"event":"subscription.charged"}');
  process.env.RAZORPAY_KEY_ID = keyId;
  process.env.RAZORPAY_KEY_SECRET = keySecret;
  process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
  global.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({
      error: {
        code: 'AUTHENTICATION_ERROR',
        description: `Invalid credentials ${keySecret}`
      }
    })
  });
  let log;
  console.error = (...args) => {
    log = args;
  };

  try {
    await assert.rejects(
      createRazorpayOrder({ amount: 10000, currency: 'INR', receipt: 'test-receipt' }),
      /Razorpay could not process the payment request/
    );
    assert.deepEqual(log, [
      'Razorpay API request rejected',
      {
        status: 401,
        resource: 'orders',
        code: 'AUTHENTICATION_ERROR',
        description: 'Invalid credentials [redacted]'
      }
    ]);
    assert.equal(JSON.stringify(log).includes(keyId), false);
    assert.equal(JSON.stringify(log).includes(keySecret), false);

    const checkoutSignature = crypto.createHmac('sha256', keySecret)
      .update(`${paymentId}|${subscriptionId}`)
      .digest('hex');
    const webhookSignature = crypto.createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');
    assert.equal(verifySubscriptionCheckoutSignature(subscriptionId, paymentId, checkoutSignature), true);
    assert.equal(verifySubscriptionCheckoutSignature(subscriptionId, paymentId, '0'.repeat(64)), false);
    assert.equal(verifyRazorpayWebhookSignature(rawBody, webhookSignature), true);
    assert.equal(verifyRazorpayWebhookSignature(rawBody, '0'.repeat(64)), false);
  } finally {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
    if (originalKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = originalKeyId;
    if (originalKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = originalKeySecret;
    if (originalWebhookSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = originalWebhookSecret;
  }
});
