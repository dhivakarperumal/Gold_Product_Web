const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { calculateEndDate, getPlanPrice, GoldShopError } = require('./superAdminGoldShopModule');
const { getSubscriptionAccountPlan } = require('../utils/subscriptionPlanType');
const {
  cancelRazorpaySubscription,
  createRazorpayPlan,
  createRazorpayOrder,
  createRazorpaySubscription,
  getRazorpayPayment,
  getRazorpaySubscription,
  razorpayCredentials,
  razorpayWebhookSecret,
  verifySubscriptionCheckoutSignature,
  verifyCheckoutSignature
} = require('../services/razorpayClient');

class ShopSubscriptionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function amountInPaise(amount) {
  const paise = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new ShopSubscriptionError(409, 'The subscription price is invalid.');
  }
  return paise;
}

function addCalendarDay(dateValue) {
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new ShopSubscriptionError(409, 'The trial end date is invalid.');
  }
  date.setUTCDate(date.getUTCDate() + 1);
  if (date.getUTCFullYear() > 9999) {
    throw new ShopSubscriptionError(409, 'The trial period is too long.');
  }
  return date.toISOString().slice(0, 10);
}

function calculatePaidSubscriptionPeriod(today, activeTrialEndDate, duration, durationDays = null) {
  if (duration === 'lifetime') {
    return {
      startDate: today,
      endDate: null,
      trialDays: 0,
      trialStartDate: null,
      trialEndDate: null
    };
  }
  const trialEndDate = activeTrialEndDate && activeTrialEndDate >= today
    ? activeTrialEndDate
    : null;
  const trialDays = trialEndDate
    ? Math.floor((Date.parse(`${trialEndDate}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / 86400000) + 1
    : 0;
  const startDate = trialEndDate ? addCalendarDay(trialEndDate) : today;
  return {
    startDate,
    endDate: calculateEndDate(startDate, duration, durationDays),
    trialDays,
    trialStartDate: trialEndDate ? today : null,
    trialEndDate
  };
}

function addDays(dateValue, days) {
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || !Number.isSafeInteger(days)) {
    throw new ShopSubscriptionError(409, 'The subscription date is invalid.');
  }
  date.setUTCDate(date.getUTCDate() + days);
  if (date.getUTCFullYear() > 9999) {
    throw new ShopSubscriptionError(409, 'The subscription period is too long.');
  }
  return date.toISOString().slice(0, 10);
}

function dateOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const date = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function razorpayBillingCycle(duration) {
  const cycles = {
    monthly: { period: 'monthly', interval: 1, totalCount: 120 },
    quarterly: { period: 'monthly', interval: 3, totalCount: 40 },
    half_yearly: { period: 'monthly', interval: 6, totalCount: 20 },
    yearly: { period: 'yearly', interval: 1, totalCount: 10 }
  };
  const cycle = cycles[duration];
  if (!cycle) throw new ShopSubscriptionError(400, 'Subscription duration is invalid.');
  return cycle;
}

function calculateTrialSchedule(startDate, trialDays, duration) {
  if (!dateOnly(startDate) || !Number.isSafeInteger(trialDays) || trialDays < 1) {
    throw new ShopSubscriptionError(400, 'The free trial period is invalid.');
  }
  const trialStartDate = dateOnly(startDate);
  const trialEndDate = addDays(trialStartDate, trialDays - 1);
  const firstChargeDate = addCalendarDay(trialEndDate);
  return {
    trialDays,
    trialStartDate,
    trialEndDate,
    firstChargeDate,
    paidEndDate: calculateEndDate(firstChargeDate, duration)
  };
}

async function getOrCreateRazorpayPlan(connection, plan, duration, amountPaise) {
  const [existing] = await connection.execute(
    `SELECT razorpay_plan_id FROM razorpay_subscription_plans
     WHERE plan_id = ? AND duration = ? AND amount_paise = ? LIMIT 1`,
    [plan.id, duration, amountPaise]
  );
  if (existing[0]) return existing[0].razorpay_plan_id;

  const cycle = razorpayBillingCycle(duration);
  const razorpayPlan = await createRazorpayPlan({
    period: cycle.period,
    interval: cycle.interval,
    item: {
      name: `${plan.plan_name} - ${duration.replace('_', ' ')}`,
      amount: amountPaise,
      currency: 'INR',
      description: `${plan.plan_name} gold shop subscription`
    },
    notes: { internal_plan_id: String(plan.id), duration }
  });
  try {
    await connection.execute(
      `INSERT INTO razorpay_subscription_plans
         (plan_id, duration, amount_paise, razorpay_plan_id)
       VALUES (?, ?, ?, ?)`,
      [plan.id, duration, amountPaise, razorpayPlan.id]
    );
    return razorpayPlan.id;
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const [racedPlans] = await connection.execute(
      `SELECT razorpay_plan_id FROM razorpay_subscription_plans
       WHERE plan_id = ? AND duration = ? AND amount_paise = ? LIMIT 1`,
      [plan.id, duration, amountPaise]
    );
    if (!racedPlans[0]) throw error;
    return racedPlans[0].razorpay_plan_id;
  }
}

async function ensureLocalRecurringSubscription(connection, recurring) {
  const trialStartDate = dateOnly(recurring.trial_start_date);
  const trialEndDate = dateOnly(recurring.trial_end_date);
  const firstChargeDate = dateOnly(recurring.first_charge_date)
    || trialEndDate && addCalendarDay(trialEndDate)
    || (await connection.execute(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    ))[0][0]?.today;
  const endDate = calculateEndDate(firstChargeDate, recurring.duration);
  let localSubscriptionId = recurring.local_subscription_id;
  if (localSubscriptionId) {
    const [existingRows] = await connection.execute(
      'SELECT payment_status FROM subscriptions WHERE id = ? AND gold_shop_id = ? FOR UPDATE',
      [localSubscriptionId, recurring.gold_shop_id]
    );
    if (String(existingRows[0]?.payment_status || '').toLowerCase() === 'paid') {
      return localSubscriptionId;
    }
    await connection.execute(
      `UPDATE subscriptions
       SET plan_id = ?, duration = ?, amount = ?, start_date = ?, end_date = ?,
           trial_days = ?, trial_start_date = ?, trial_end_date = ?,
           payment_status = 'pending', subscription_status = ?
       WHERE id = ? AND gold_shop_id = ?`,
      [recurring.plan_id, recurring.duration, recurring.amount, firstChargeDate, endDate,
        recurring.trial_days, trialStartDate, trialEndDate,
        Number(recurring.trial_days) > 0 ? 'active' : 'pending',
        localSubscriptionId, recurring.gold_shop_id]
    );
  } else {
    const [result] = await connection.execute(
      `INSERT INTO subscriptions
         (gold_shop_id, plan_id, duration, amount, start_date, end_date,
          trial_days, trial_start_date, trial_end_date, payment_status,
          subscription_status, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [recurring.gold_shop_id, recurring.plan_id, recurring.duration, recurring.amount,
        firstChargeDate, endDate, recurring.trial_days, trialStartDate,
        trialEndDate, Number(recurring.trial_days) > 0 ? 'active' : 'pending',
        recurring.created_by, recurring.created_by]
    );
    localSubscriptionId = result.insertId;
  }
  await connection.execute(
    `UPDATE gold_shop_recurring_subscriptions
     SET local_subscription_id = ? WHERE id = ?`,
    [localSubscriptionId, recurring.id]
  );
  return localSubscriptionId;
}

async function getAccountPlanForOwner(userId) {
  const [rows] = await pool.execute(
    `SELECT sub.id AS subscription_id, sp.plan_name, sp.plan_type, sub.duration, sub.duration_days, sub.amount,
            DATE_FORMAT(sub.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(sub.end_date, '%Y-%m-%d') AS end_date,
            sub.trial_days,
            DATE_FORMAT(sub.trial_start_date, '%Y-%m-%d') AS trial_start_date,
            DATE_FORMAT(sub.trial_end_date, '%Y-%m-%d') AS trial_end_date,
            sub.payment_status, sub.subscription_status, sub.is_lifetime, sub.auto_renewal,
            recurring.status AS recurring_subscription_status,
            recurring.cancel_at_cycle_end AS recurring_cancel_at_cycle_end,
            DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS database_date
     FROM gold_shops gs
     LEFT JOIN subscriptions sub
       ON sub.id = (SELECT MAX(s2.id) FROM subscriptions s2 WHERE s2.gold_shop_id = gs.id)
     LEFT JOIN subscription_plans sp ON sp.id = sub.plan_id
     LEFT JOIN gold_shop_recurring_subscriptions recurring
       ON recurring.id = (
         SELECT MAX(rs.id) FROM gold_shop_recurring_subscriptions rs
         WHERE rs.gold_shop_id = gs.id
           AND rs.status IN ('created', 'authenticated', 'active', 'cancel_pending', 'cancelled', 'completed', 'halted')
       )
     WHERE gs.owner_user_id = ? AND gs.deleted_at IS NULL
     LIMIT 1`,
    [userId]
  );
  return getSubscriptionAccountPlan(rows[0]);
}

async function getSubscriptionHistoryForOwner(userId) {
  const [rows] = await pool.execute(
    `SELECT gs.id AS gold_shop_id, gs.shop_name,
            sub.id AS subscription_id, sub.plan_id, sp.plan_name, sp.plan_type,
            sub.duration, sub.duration_days, sub.amount,
            DATE_FORMAT(sub.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(sub.end_date, '%Y-%m-%d') AS end_date,
            sub.trial_days,
            DATE_FORMAT(sub.trial_start_date, '%Y-%m-%d') AS trial_start_date,
            DATE_FORMAT(sub.trial_end_date, '%Y-%m-%d') AS trial_end_date,
            sub.payment_status, sub.subscription_status, sub.is_lifetime, sub.auto_renewal,
            DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS database_date
     FROM gold_shops gs
     LEFT JOIN subscriptions sub ON sub.gold_shop_id = gs.id
     LEFT JOIN subscription_plans sp ON sp.id = sub.plan_id
     WHERE gs.owner_user_id = ? AND gs.deleted_at IS NULL
     ORDER BY sub.start_date DESC, sub.id DESC`,
    [userId]
  );
  const today = rows[0]?.database_date;
  const subscriptions = rows
    .filter((row) => row.subscription_id != null)
    .map((row) => ({
      ...row,
      duration_days: row.duration_days == null ? null : Number(row.duration_days),
      trial_days: Number(row.trial_days || 0),
      amount: Number(row.amount || 0)
    }));
  const current = subscriptions.find((subscription) =>
    String(subscription.subscription_status || '').toLowerCase() === 'active'
    && subscription.start_date <= today
    && (Number(subscription.is_lifetime) === 1
      ? String(subscription.payment_status || '').toLowerCase() === 'paid'
      : subscription.end_date > today)
  ) || null;
  const upcoming = subscriptions
    .filter((subscription) =>
      subscription.start_date > today
      && ['active', 'pending'].includes(String(subscription.subscription_status || '').toLowerCase())
    )
    .sort((left, right) =>
      left.start_date.localeCompare(right.start_date)
      || Number(left.subscription_id) - Number(right.subscription_id)
    );
  const upcomingIds = new Set(upcoming.map((subscription) => subscription.subscription_id));
  const previous = subscriptions.filter((subscription) =>
    subscription.subscription_id !== current?.subscription_id
    && !upcomingIds.has(subscription.subscription_id)
  );
  return { current, upcoming, previous };
}

async function listAvailableSubscriptionPlans() {
  const [plans] = await pool.execute(
    `SELECT id, plan_name, plan_type, monthly_price, quarterly_price, half_yearly_price,
            yearly_price, duration_days, days_price, lifetime_price, free_trial_days
     FROM subscription_plans
     WHERE status = 'active'
       AND (plan_type = 'live' OR (plan_type = 'lifetime' AND lifetime_price > 0))
     ORDER BY display_order, plan_name`
  );
  return plans.map((plan) => ({
    ...plan,
    monthly_price: Number(plan.monthly_price),
    quarterly_price: Number(plan.quarterly_price),
    half_yearly_price: Number(plan.half_yearly_price || plan.quarterly_price),
    yearly_price: Number(plan.yearly_price),
    duration_days: plan.duration_days == null ? null : Number(plan.duration_days),
    days_price: plan.days_price == null ? null : Number(plan.days_price),
    lifetime_price: plan.lifetime_price == null ? null : Number(plan.lifetime_price),
    free_trial_days: Number(plan.free_trial_days || 0)
  }));
}

async function getShopForOwner(connection, user) {
  const [shops] = await connection.execute(
    `SELECT gs.id, gs.shop_name, gs.email, gs.mobile
     FROM gold_shops gs
     WHERE gs.owner_user_id = ? AND gs.deleted_at IS NULL
     FOR UPDATE`,
    [user.user_id]
  );
  if (!shops[0]) throw new ShopSubscriptionError(404, 'No active gold shop is linked to this account.');
  return shops[0];
}

async function createSubscriptionOrder(user, planId, duration) {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const shop = await getShopForOwner(connection, user);
    const [plans] = await connection.execute(
      `SELECT id, plan_name, plan_type, monthly_price, quarterly_price, half_yearly_price,
              yearly_price, duration_days, days_price, lifetime_price
       FROM subscription_plans WHERE id = ? AND status = 'active' FOR UPDATE`,
      [planId]
    );
    const plan = plans[0];
    if (!plan) throw new ShopSubscriptionError(400, 'Select an active subscription plan.');
    if (!['live', 'lifetime'].includes(plan.plan_type)) {
      throw new ShopSubscriptionError(400, 'This plan is not available for subscription checkout.');
    }

    const amount = getPlanPrice(plan, duration);
    const durationDays = duration === 'days' ? Number(plan.duration_days) : null;
    const paise = amountInPaise(amount);
    const { keyId } = razorpayCredentials();
    const order = await createRazorpayOrder({
      amount: paise,
      currency: 'INR',
      receipt: `sub_${shop.id}_${crypto.randomUUID().slice(0, 8)}`,
      notes: {
        gold_shop_id: String(shop.id),
        plan_id: String(plan.id),
        duration
      }
    });

    await connection.execute(
      `INSERT INTO gold_shop_subscription_orders
         (gold_shop_id, plan_id, duration, duration_days, amount, razorpay_order_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [shop.id, plan.id, duration, durationDays, amount, order.id, user.id]
    );
    await connection.execute(
      `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
       VALUES (?, ?, 'subscription.checkout_created', ?)`,
      [shop.id, user.id, JSON.stringify({ plan_id: plan.id, duration, amount })]
    );
    await connection.commit();
    return {
      orderId: order.id,
      keyId,
      amount: paise,
      currency: 'INR',
      planName: plan.plan_name,
      shopName: shop.shop_name,
      prefill: { name: user.name, email: shop.email || user.email, contact: shop.mobile }
    };
  } catch (error) {
    if (connection) await connection.rollback();
    if (error instanceof ShopSubscriptionError || error instanceof GoldShopError) throw error;
    throw error;
  } finally {
    connection?.release();
  }
}

async function createRecurringSubscription(user, planId, duration) {
  let connection;
  try {
    razorpayWebhookSecret();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const shop = await getShopForOwner(connection, user);
    const cycle = razorpayBillingCycle(duration);
    const [existingSubscriptions] = await connection.execute(
      `SELECT id FROM gold_shop_recurring_subscriptions
       WHERE gold_shop_id = ? AND status IN ('created', 'authenticated', 'active', 'cancel_pending')
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [shop.id]
    );
    if (existingSubscriptions[0]) {
      throw new ShopSubscriptionError(409, 'This shop already has a recurring subscription setup in progress or active.');
    }

    const [plans] = await connection.execute(
      `SELECT id, plan_name, plan_type, monthly_price, quarterly_price, half_yearly_price,
              yearly_price, free_trial_days
       FROM subscription_plans WHERE id = ? AND status = 'active' FOR UPDATE`,
      [planId]
    );
    const plan = plans[0];
    if (!plan) throw new ShopSubscriptionError(400, 'Select an active subscription plan.');
    if (plan.plan_type !== 'live') {
      throw new ShopSubscriptionError(400, 'Only Live plans are available for subscription checkout.');
    }

    const amount = getPlanPrice(plan, duration);
    const amountPaise = amountInPaise(amount);
    const razorpayPlanId = await getOrCreateRazorpayPlan(connection, plan, duration, amountPaise);
    const [dateRows] = await connection.execute(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    );
    const today = dateRows[0]?.today;
    if (!today) throw new ShopSubscriptionError(409, 'Could not determine the subscription start date.');

    const [activeTrials] = await connection.execute(
      `SELECT id, trial_days,
              DATE_FORMAT(trial_start_date, '%Y-%m-%d') AS trial_start_date,
              DATE_FORMAT(trial_end_date, '%Y-%m-%d') AS trial_end_date
       FROM subscriptions
       WHERE gold_shop_id = ? AND subscription_status = 'active'
         AND trial_days > 0 AND payment_status IN ('pending', 'unpaid')
         AND trial_end_date >= CURRENT_DATE()
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [shop.id]
    );
    const [historyRows] = await connection.execute(
      'SELECT COUNT(*) AS subscription_count FROM subscriptions WHERE gold_shop_id = ?',
      [shop.id]
    );

    let trialDays = 0;
    let trialStartDate = null;
    let trialEndDate = null;
    let localSubscriptionId = null;
    if (activeTrials[0]) {
      trialDays = Number(activeTrials[0].trial_days);
      trialStartDate = activeTrials[0].trial_start_date;
      trialEndDate = activeTrials[0].trial_end_date;
      localSubscriptionId = activeTrials[0].id;
    } else if (Number(historyRows[0]?.subscription_count || 0) === 0) {
      const offeredTrialDays = Number(plan.free_trial_days || 0);
      if (Number.isSafeInteger(offeredTrialDays) && offeredTrialDays > 0) {
        const trialSchedule = calculateTrialSchedule(today, offeredTrialDays, duration);
        trialDays = trialSchedule.trialDays;
        trialStartDate = trialSchedule.trialStartDate;
        trialEndDate = trialSchedule.trialEndDate;
      }
    }
    const firstChargeDate = trialEndDate ? addCalendarDay(trialEndDate) : null;
    const { keyId } = razorpayCredentials();
    const razorpaySubscription = await createRazorpaySubscription({
      plan_id: razorpayPlanId,
      total_count: cycle.totalCount,
      quantity: 1,
      customer_notify: false,
      ...(firstChargeDate
        ? { start_at: Math.floor(Date.parse(`${firstChargeDate}T00:00:00.000Z`) / 1000) }
        : {}),
      notes: {
        gold_shop_id: String(shop.id),
        plan_id: String(plan.id),
        duration
      }
    });

    await connection.execute(
      `INSERT INTO gold_shop_recurring_subscriptions
         (gold_shop_id, plan_id, duration, amount, razorpay_plan_id,
          razorpay_subscription_id, local_subscription_id, trial_days,
          trial_start_date, trial_end_date, first_charge_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [shop.id, plan.id, duration, amount, razorpayPlanId, razorpaySubscription.id,
        localSubscriptionId, trialDays, trialStartDate, trialEndDate, firstChargeDate, user.id]
    );
    await connection.execute(
      `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
       VALUES (?, ?, 'subscription.recurring_created', ?)`,
      [shop.id, user.id, JSON.stringify({
        plan_id: plan.id,
        duration,
        amount,
        free_trial_days: trialDays,
        first_charge_date: firstChargeDate,
        razorpay_subscription_id: razorpaySubscription.id
      })]
    );
    await connection.commit();
    return {
      subscriptionId: razorpaySubscription.id,
      keyId,
      planName: plan.plan_name,
      shopName: shop.shop_name,
      prefill: { name: user.name, email: shop.email || user.email, contact: shop.mobile },
      trialDays,
      trialEndDate,
      firstChargeDate
    };
  } catch (error) {
    if (connection) await connection.rollback();
    if (error instanceof ShopSubscriptionError || error instanceof GoldShopError) throw error;
    throw error;
  } finally {
    connection?.release();
  }
}

async function verifyRecurringSubscriptionAuthorization(user, input) {
  const subscriptionId = String(input?.razorpay_subscription_id || '');
  const paymentId = String(input?.razorpay_payment_id || '');
  const signature = String(input?.razorpay_signature || '');
  if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId) || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
    throw new ShopSubscriptionError(400, 'Razorpay subscription or payment ID is invalid.');
  }
  if (!verifySubscriptionCheckoutSignature(subscriptionId, paymentId, signature)) {
    throw new ShopSubscriptionError(400, 'Razorpay subscription signature is invalid.');
  }
  const providerSubscription = await getRazorpaySubscription(subscriptionId);
  if (!['created', 'authenticated', 'active', 'pending'].includes(providerSubscription.status)) {
    throw new ShopSubscriptionError(409, 'Razorpay has not authorized this recurring subscription.');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT recurring.*
       FROM gold_shop_recurring_subscriptions recurring
       JOIN gold_shops gs ON gs.id = recurring.gold_shop_id
       WHERE recurring.razorpay_subscription_id = ?
         AND gs.owner_user_id = ? AND gs.deleted_at IS NULL
       LIMIT 1 FOR UPDATE`,
      [subscriptionId, user.user_id]
    );
    const recurring = rows[0];
    if (!recurring || recurring.razorpay_plan_id !== providerSubscription.plan_id) {
      throw new ShopSubscriptionError(404, 'The recurring subscription setup was not found.');
    }
    await ensureLocalRecurringSubscription(connection, recurring);
    await connection.execute(
      `UPDATE gold_shop_recurring_subscriptions
       SET status = ? WHERE id = ? AND status = 'created'`,
      [providerSubscription.status === 'active' ? 'active' : 'authenticated', recurring.id]
    );
    await connection.commit();
    return {
      authorized: true,
      trialEndDate: dateOnly(recurring.trial_end_date),
      firstChargeDate: dateOnly(recurring.first_charge_date)
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function cancelRecurringSubscription(user) {
  const [rows] = await pool.execute(
    `SELECT recurring.id, recurring.razorpay_subscription_id, recurring.status,
            DATE_FORMAT(recurring.trial_end_date, '%Y-%m-%d') AS trial_end_date
     FROM gold_shop_recurring_subscriptions recurring
     JOIN gold_shops gs ON gs.id = recurring.gold_shop_id
     WHERE gs.owner_user_id = ? AND gs.deleted_at IS NULL
       AND recurring.status IN ('created', 'authenticated', 'active', 'cancel_pending')
     ORDER BY recurring.id DESC LIMIT 1`,
    [user.user_id]
  );
  const recurring = rows[0];
  if (!recurring) throw new ShopSubscriptionError(404, 'No active recurring subscription was found.');
  if (recurring.status === 'cancel_pending') {
    return { cancelled: true, cancelAtCycleEnd: true };
  }
  const [dateRows] = await pool.execute(
    "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
  );
  const trialStillActive = recurring.trial_end_date
    && dateOnly(recurring.trial_end_date) >= dateRows[0]?.today;
  const cancelAtCycleEnd = recurring.status !== 'created' && !trialStillActive;
  await cancelRazorpaySubscription(recurring.razorpay_subscription_id, cancelAtCycleEnd);
  await pool.execute(
    `UPDATE gold_shop_recurring_subscriptions
     SET status = ?, cancel_at_cycle_end = ? WHERE id = ?`,
    [cancelAtCycleEnd ? 'cancel_pending' : 'cancelled', Number(cancelAtCycleEnd), recurring.id]
  );
  return { cancelled: true, cancelAtCycleEnd };
}

async function processSubscriptionWebhook(eventId, eventType, payload) {
  const subscription = payload?.payload?.subscription?.entity;
  const payment = payload?.payload?.payment?.entity;
  const providerSubscriptionId = String(subscription?.id || '');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [eventInsert] = await connection.execute(
      `INSERT IGNORE INTO razorpay_webhook_events (event_id, event_type)
       VALUES (?, ?)`,
      [eventId, eventType]
    );
    if (!eventInsert.affectedRows) {
      await connection.commit();
      return { duplicate: true };
    }

    if (!/^sub_[A-Za-z0-9]+$/.test(providerSubscriptionId)) {
      await connection.commit();
      return { ignored: true };
    }
    const [rows] = await connection.execute(
      `SELECT * FROM gold_shop_recurring_subscriptions
       WHERE razorpay_subscription_id = ? LIMIT 1 FOR UPDATE`,
      [providerSubscriptionId]
    );
    const recurring = rows[0];
    if (!recurring) {
      await connection.commit();
      return { ignored: true };
    }
    if (['cancelled', 'abandoned'].includes(recurring.status)
      && !['subscription.charged', 'subscription.cancelled'].includes(eventType)) {
      await connection.commit();
      return { ignored: true };
    }

    if (eventType === 'subscription.authenticated' || eventType === 'subscription.activated') {
      await ensureLocalRecurringSubscription(connection, recurring);
      await connection.execute(
        `UPDATE gold_shop_recurring_subscriptions SET status = ?
         WHERE id = ? AND status NOT IN ('cancelled', 'completed')`,
        [eventType === 'subscription.activated' ? 'active' : 'authenticated', recurring.id]
      );
    } else if (eventType === 'subscription.charged') {
      if (!payment?.id || Number(payment.amount) !== amountInPaise(recurring.amount)
        || payment.currency !== 'INR') {
        throw new ShopSubscriptionError(409, 'Razorpay subscription charge does not match the selected plan.');
      }
      const localSubscriptionId = await ensureLocalRecurringSubscription(connection, recurring);
      const [existingPayments] = await connection.execute(
        'SELECT id FROM payments WHERE transaction_id = ? LIMIT 1',
        [payment.id]
      );
      if (!existingPayments[0]) {
        const [localRows] = await connection.execute(
          `SELECT payment_status,
                  DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
           FROM subscriptions WHERE id = ? FOR UPDATE`,
          [localSubscriptionId]
        );
        const localSubscription = localRows[0];
        if (!localSubscription) throw new ShopSubscriptionError(409, 'The recurring subscription record is missing.');
        const paymentDate = payment.created_at
          ? new Date(Number(payment.created_at) * 1000).toISOString().slice(0, 10)
          : null;
        const startDate = String(localSubscription.payment_status).toLowerCase() === 'paid'
          ? (paymentDate && paymentDate > localSubscription.end_date
            ? paymentDate
            : addCalendarDay(localSubscription.end_date))
          : paymentDate || (await connection.execute(
            "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
          ))[0][0]?.today;
        const endDate = calculateEndDate(startDate, recurring.duration);
        await connection.execute(
          `UPDATE subscriptions
           SET plan_id = ?, duration = ?, amount = ?, start_date = ?, end_date = ?,
               payment_status = 'paid', subscription_status = 'active'
           WHERE id = ?`,
          [recurring.plan_id, recurring.duration, recurring.amount,
            startDate, endDate, localSubscriptionId]
        );
        await connection.execute(
          `INSERT INTO payments
             (gold_shop_id, subscription_id, transaction_id, amount, payment_method,
              payment_status, payment_date, created_by, updated_by)
           VALUES (?, ?, ?, ?, 'Razorpay', 'paid', ?, ?, ?)`,
          [recurring.gold_shop_id, localSubscriptionId, payment.id, recurring.amount,
            payment.created_at ? new Date(Number(payment.created_at) * 1000) : new Date(),
            recurring.created_by, recurring.created_by]
        );
      }
      await connection.execute(
        `UPDATE gold_shop_recurring_subscriptions
         SET status = 'active' WHERE id = ? AND status <> 'cancelled'`,
        [recurring.id]
      );
    } else if (eventType === 'subscription.halted') {
      await connection.execute(
        `UPDATE gold_shop_recurring_subscriptions SET status = 'halted' WHERE id = ?`,
        [recurring.id]
      );
    } else if (eventType === 'subscription.cancelled') {
      await connection.execute(
        `UPDATE gold_shop_recurring_subscriptions
         SET status = 'cancelled', cancel_at_cycle_end = 1 WHERE id = ?`,
        [recurring.id]
      );
    } else if (eventType === 'subscription.completed') {
      await connection.execute(
        `UPDATE gold_shop_recurring_subscriptions SET status = 'completed' WHERE id = ?`,
        [recurring.id]
      );
    }
    await connection.commit();
    return { processed: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function completeSubscriptionOrder(orderId, payment, ownerUserId = null) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      `SELECT o.*, gs.owner_user_id
       FROM gold_shop_subscription_orders o
       JOIN gold_shops gs ON gs.id = o.gold_shop_id AND gs.deleted_at IS NULL
       WHERE o.razorpay_order_id = ? FOR UPDATE`,
      [orderId]
    );
    const order = orders[0];
    if (!order || (ownerUserId && String(order.owner_user_id) !== String(ownerUserId))) {
      throw new ShopSubscriptionError(404, 'Subscription payment order was not found.');
    }
    if (order.order_status === 'paid') {
      if (order.razorpay_payment_id !== payment.id) {
        throw new ShopSubscriptionError(409, 'This order has already been paid with a different payment.');
      }
      await connection.commit();
      return { alreadyPaid: true };
    }

    const expectedAmount = amountInPaise(order.amount);
    if (payment.order_id !== order.razorpay_order_id
      || Number(payment.amount) !== expectedAmount
      || payment.currency !== 'INR'
      || payment.status !== 'captured') {
      throw new ShopSubscriptionError(409, 'Razorpay has not confirmed the full subscription payment.');
    }

    const [dateRows] = await connection.execute(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    );
    const [activeTrials] = await connection.execute(
      `SELECT DATE_FORMAT(trial_end_date, '%Y-%m-%d') AS trial_end_date
       FROM subscriptions
       WHERE gold_shop_id = ? AND subscription_status = 'active'
         AND trial_days > 0
         AND trial_start_date <= CURRENT_DATE() AND trial_end_date >= CURRENT_DATE()
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [order.gold_shop_id]
    );
    const period = calculatePaidSubscriptionPeriod(
      dateRows[0]?.today,
      activeTrials[0]?.trial_end_date,
      order.duration,
      order.duration_days == null ? null : Number(order.duration_days)
    );
    const [subscriptionResult] = await connection.execute(
      `INSERT INTO subscriptions
         (gold_shop_id, plan_id, duration, duration_days, amount, start_date, end_date,
          is_lifetime, auto_renewal, trial_days, trial_start_date, trial_end_date, payment_status,
          subscription_status, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', 'active', ?, ?)`,
      [order.gold_shop_id, order.plan_id, order.duration,
        order.duration_days == null ? null : Number(order.duration_days), order.amount,
        period.startDate, period.endDate, order.duration === 'lifetime' ? 1 : 0,
        0, period.trialDays,
        period.trialStartDate, period.trialEndDate, order.created_by, order.created_by]
    );
    await connection.execute(
      `INSERT INTO payments
         (gold_shop_id, subscription_id, razorpay_order_id, transaction_id,
          amount, payment_method, payment_status, payment_date, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, 'Razorpay', 'paid', CURRENT_TIMESTAMP, ?, ?)`,
      [order.gold_shop_id, subscriptionResult.insertId, order.razorpay_order_id,
        payment.id, order.amount, order.created_by, order.created_by]
    );
    await connection.execute(
      `UPDATE gold_shop_subscription_orders
       SET order_status = 'paid', razorpay_payment_id = ?, paid_at = CURRENT_TIMESTAMP
       WHERE id = ? AND order_status = 'created'`,
      [payment.id, order.id]
    );
    await connection.execute(
      `UPDATE gold_shops SET status = 'active', updated_by = ?
       WHERE id = ? AND status IN ('inactive', 'pending') AND approved_at IS NOT NULL`,
      [order.owner_user_id, order.gold_shop_id]
    );
    await connection.execute(
      `UPDATE users SET status = 'active', updated_by = ?, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ? AND status = 'inactive'`,
      [order.owner_user_id, order.owner_user_id]
    );
    await connection.execute(
      `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
       VALUES (?, ?, 'subscription.payment_completed', ?)`,
      [order.gold_shop_id, order.created_by, JSON.stringify({
        plan_id: order.plan_id,
        duration: order.duration,
        amount: Number(order.amount),
        start_date: period.startDate,
        end_date: period.endDate,
        subscription_id: subscriptionResult.insertId
      })]
    );
    await connection.commit();
    return {
      alreadyPaid: false,
      subscriptionId: subscriptionResult.insertId,
      startDate: period.startDate,
      endDate: period.endDate
    };
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      throw new ShopSubscriptionError(409, 'This Razorpay payment has already been recorded.');
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function verifySubscriptionCheckout(user, input) {
  const orderId = String(input?.razorpay_order_id || '');
  const paymentId = String(input?.razorpay_payment_id || '');
  const signature = String(input?.razorpay_signature || '');
  if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
    throw new ShopSubscriptionError(400, 'Razorpay order or payment ID is invalid.');
  }
  if (!verifyCheckoutSignature(orderId, paymentId, signature)) {
    throw new ShopSubscriptionError(400, 'Razorpay payment signature is invalid.');
  }
  const [orders] = await pool.execute(
    `SELECT o.razorpay_order_id, o.amount, o.order_status
     FROM gold_shop_subscription_orders o
     JOIN gold_shops gs ON gs.id = o.gold_shop_id
     WHERE o.razorpay_order_id = ? AND gs.owner_user_id = ?
       AND gs.deleted_at IS NULL`,
    [orderId, user.user_id]
  );
  if (!orders[0]) throw new ShopSubscriptionError(404, 'Subscription payment order was not found.');
  if (orders[0].order_status === 'paid') {
    const [paidOrders] = await pool.execute(
      'SELECT razorpay_payment_id FROM gold_shop_subscription_orders WHERE razorpay_order_id = ?',
      [orderId]
    );
    if (paidOrders[0]?.razorpay_payment_id === paymentId) return { alreadyPaid: true };
    throw new ShopSubscriptionError(409, 'This order has already been paid with a different payment.');
  }

  const payment = await getRazorpayPayment(paymentId);
  if (payment.order_id !== orderId || Number(payment.amount) !== amountInPaise(orders[0].amount)
    || payment.currency !== 'INR' || payment.status !== 'captured') {
    throw new ShopSubscriptionError(409, 'Razorpay has not confirmed the full subscription payment.');
  }
  return completeSubscriptionOrder(orderId, payment, user.user_id);
}

async function requestSubscriptionAssistance(user) {
  const [shops] = await pool.execute(
    `SELECT id FROM gold_shops
     WHERE owner_user_id = ? AND deleted_at IS NULL LIMIT 1`,
    [user.user_id]
  );
  if (!shops[0]) throw new ShopSubscriptionError(404, 'No active gold shop is linked to this account.');

  const [superAdmins] = await pool.execute(
    `SELECT name, email, phone
     FROM users
     WHERE LOWER(role) = 'superadmin' AND LOWER(status) = 'active'
     ORDER BY id
     LIMIT 1`
  );
  await pool.execute(
    `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
     VALUES (?, ?, 'subscription.assistance_requested', ?)`,
    [shops[0].id, user.id, JSON.stringify({ request_type: 'subscription_assistance' })]
  );
  const superAdmin = superAdmins[0];
  return {
    requested: true,
    superAdminContact: superAdmin
      ? { name: superAdmin.name, email: superAdmin.email, phone: superAdmin.phone }
      : null
  };
}

module.exports = {
  ShopSubscriptionError,
  calculatePaidSubscriptionPeriod,
  calculateTrialSchedule,
  cancelRecurringSubscription,
  completeSubscriptionOrder,
  createRecurringSubscription,
  createSubscriptionOrder,
  getAccountPlanForOwner,
  getSubscriptionHistoryForOwner,
  listAvailableSubscriptionPlans,
  processSubscriptionWebhook,
  razorpayBillingCycle,
  requestSubscriptionAssistance,
  verifyRecurringSubscriptionAuthorization,
  verifySubscriptionCheckout
};
