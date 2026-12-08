const {
  ShopSubscriptionError,
  cancelRecurringSubscription,
  createSubscriptionOrder,
  createRecurringSubscription,
  getSubscriptionHistoryForOwner,
  listAvailableSubscriptionPlans,
  processSubscriptionWebhook,
  requestSubscriptionAssistance,
  verifyRecurringSubscriptionAuthorization,
  verifySubscriptionCheckout
} = require('../modules/shopSubscriptionModule');
const {
  RazorpayClientError,
  verifyRazorpayWebhookSignature
} = require('../services/razorpayClient');
const crypto = require('node:crypto');

const ORDER_DURATIONS = new Set(['monthly', 'quarterly', 'half_yearly', 'yearly', 'days', 'lifetime']);
const RECURRING_DURATIONS = new Set(['monthly', 'quarterly', 'half_yearly', 'yearly']);

function handleSubscriptionError(error, res, next) {
  if (error instanceof ShopSubscriptionError
    || error instanceof RazorpayClientError
    || Number.isInteger(error.status)) {
    return res.status(error.status).json({ message: error.message });
  }
  return next(error);
}

async function getPlans(req, res, next) {
  try {
    return res.json({ plans: await listAvailableSubscriptionPlans() });
  } catch (error) {
    return next(error);
  }
}

async function getHistory(req, res, next) {
  try {
    return res.json({
      history: await getSubscriptionHistoryForOwner(req.subscriptionUser.user_id)
    });
  } catch (error) {
    return next(error);
  }
}

async function postAssistanceRequest(req, res, next) {
  try {
    const result = await requestSubscriptionAssistance(req.subscriptionUser);
    return res.status(201).json({
      message: 'Your subscription assistance request was sent to the Super Admin.',
      superAdminContact: result.superAdminContact
    });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

async function postOrder(req, res, next) {
  const planId = Number(req.body?.planId);
  const duration = String(req.body?.duration || '').trim().toLowerCase();
  if (!Number.isSafeInteger(planId) || planId < 1) {
    return res.status(400).json({ message: 'Select a valid subscription plan.' });
  }
  if (!ORDER_DURATIONS.has(duration)) {
    return res.status(400).json({ message: 'Select a valid subscription duration.' });
  }
  try {
    return res.status(201).json({
      message: 'Razorpay order created.',
      order: await createSubscriptionOrder(req.subscriptionUser, planId, duration)
    });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

async function postRecurring(req, res, next) {
  const planId = Number(req.body?.planId);
  const duration = String(req.body?.duration || '').trim().toLowerCase();
  if (!Number.isSafeInteger(planId) || planId < 1) {
    return res.status(400).json({ message: 'Select a valid subscription plan.' });
  }
  if (!RECURRING_DURATIONS.has(duration)) {
    return res.status(400).json({ message: 'Select a valid subscription duration.' });
  }
  try {
    return res.status(201).json({
      message: 'Razorpay recurring subscription created.',
      subscription: await createRecurringSubscription(req.subscriptionUser, planId, duration)
    });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

async function postVerifyPayment(req, res, next) {
  try {
    return res.json({
      message: 'Subscription payment verified.',
      payment: await verifySubscriptionCheckout(req.subscriptionUser, req.body)
    });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

async function postVerifyRecurring(req, res, next) {
  try {
    return res.json({
      message: 'Recurring subscription authorization verified.',
      subscription: await verifyRecurringSubscriptionAuthorization(req.subscriptionUser, req.body)
    });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

async function postCancelRecurring(req, res, next) {
  try {
    const subscription = await cancelRecurringSubscription(req.subscriptionUser);
    return res.json({
      message: subscription.cancelAtCycleEnd
        ? 'Automatic renewal will stop at the end of the current billing period.'
        : 'The unfinished recurring setup was cancelled.',
      subscription
    });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

async function postRazorpayWebhook(req, res, next) {
  const rawBody = req.body;
  if (!Buffer.isBuffer(rawBody)) {
    return res.status(400).json({ message: 'Razorpay webhook body is invalid.' });
  }
  try {
    const signature = req.get('x-razorpay-signature') || '';
    if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
      return res.status(401).json({ message: 'Razorpay webhook signature is invalid.' });
    }
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ message: 'Razorpay webhook payload is invalid.' });
    }
    const eventType = String(payload?.event || '');
    if (!eventType) return res.status(400).json({ message: 'Razorpay webhook event is missing.' });
    const eventId = req.get('x-razorpay-event-id')
      || crypto.createHash('sha256').update(rawBody).digest('hex');
    await processSubscriptionWebhook(eventId, eventType, payload);
    return res.json({ received: true });
  } catch (error) {
    return handleSubscriptionError(error, res, next);
  }
}

module.exports = {
  getHistory,
  getPlans,
  postAssistanceRequest,
  postOrder,
  postRecurring,
  postVerifyPayment,
  postVerifyRecurring,
  postCancelRecurring,
  postRazorpayWebhook
};
