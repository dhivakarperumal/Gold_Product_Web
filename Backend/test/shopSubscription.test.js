const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  completeSubscriptionOrder,
  calculatePaidSubscriptionPeriod,
  getSubscriptionHistoryForOwner,
  listAvailableSubscriptionPlans
} = require('../src/modules/shopSubscriptionModule');

function createOrderConnection(order, queries) {
  return {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query, values) {
      const sql = String(query).replace(/\s+/g, ' ');
      queries.push({ sql, values });
      if (sql.includes('SELECT o.*, gs.owner_user_id')) return [[order], []];
      if (sql.includes('SELECT DATE_FORMAT(CURRENT_DATE()')) return [[{ today: '2026-11-25' }], []];
      if (sql.includes('SELECT DATE_FORMAT(trial_end_date')) return [[], []];
      if (sql.startsWith('INSERT INTO subscriptions')) return [{ insertId: 15 }, []];
      return [{ affectedRows: 1 }, []];
    }
  };
}

test('lists active Live plans for admin subscription checkout', async (context) => {
  const originalExecute = pool.execute;
  let executedQuery = '';
  pool.execute = async (query) => {
    executedQuery = String(query).replace(/\s+/g, ' ');
    return [[{
      id: 1,
      plan_name: 'Live',
      plan_type: 'live',
      monthly_price: '499.00',
      quarterly_price: '1497.00',
      half_yearly_price: '2994.00',
      yearly_price: '5988.00',
      duration_days: null,
      days_price: null,
      free_trial_days: 0
    }], []];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  const plans = await listAvailableSubscriptionPlans();

  assert.match(executedQuery, /status = 'active' AND \(plan_type = 'live'/);
  assert.deepEqual(plans.map((plan) => plan.plan_type), ['live']);
});

test('exposes an active Lifetime Plan as a one-time checkout option', async (context) => {
  const originalExecute = pool.execute;
  let executedQuery = '';
  pool.execute = async (query) => {
    executedQuery = String(query).replace(/\s+/g, ' ');
    return [[{
      id: 2,
      plan_name: 'Lifetime Plan',
      plan_type: 'lifetime',
      monthly_price: '0.00',
      quarterly_price: '0.00',
      half_yearly_price: '0.00',
      yearly_price: '0.00',
      duration_days: null,
      days_price: null,
      lifetime_price: '25000.00',
      free_trial_days: 0
    }], []];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  const plans = await listAvailableSubscriptionPlans();

  assert.match(executedQuery, /plan_type = 'lifetime' AND lifetime_price > 0/);
  assert.deepEqual(plans.map((plan) => [plan.plan_type, plan.lifetime_price]), [['lifetime', 25000]]);
});

test('separates the current, upcoming, and previous owner subscriptions', async (context) => {
  const originalExecute = pool.execute;
  let executedQuery = '';
  let executedValues = [];
  pool.execute = async (query, values) => {
    executedQuery = String(query).replace(/\s+/g, ' ');
    executedValues = values;
    return [[
      {
        subscription_id: 3,
        plan_name: 'Next Live Plan',
        plan_type: 'live',
        duration: 'monthly',
        duration_days: null,
        amount: '499.00',
        start_date: '2026-12-08',
        end_date: '2027-01-08',
        trial_days: 0,
        payment_status: 'pending',
        subscription_status: 'pending',
        database_date: '2026-12-05'
      },
      {
        subscription_id: 2,
        plan_name: 'Current Trial Plan',
        plan_type: 'trial',
        duration: 'days',
        duration_days: 3,
        amount: '1.00',
        start_date: '2026-12-05',
        end_date: '2026-12-08',
        trial_days: 3,
        trial_start_date: '2026-12-05',
        trial_end_date: '2026-12-07',
        payment_status: 'pending',
        subscription_status: 'active',
        database_date: '2026-12-05'
      },
      {
        subscription_id: 1,
        plan_name: 'Previous Live Plan',
        plan_type: 'live',
        duration: 'monthly',
        duration_days: null,
        amount: '399.00',
        start_date: '2026-10-01',
        end_date: '2026-11-01',
        trial_days: 0,
        payment_status: 'paid',
        subscription_status: 'expired',
        database_date: '2026-12-05'
      }
    ], []];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  const history = await getSubscriptionHistoryForOwner('owner-1');

  assert.match(executedQuery, /gs\.owner_user_id = \? AND gs\.deleted_at IS NULL/);
  assert.deepEqual(executedValues, ['owner-1']);
  assert.equal(history.current.subscription_id, 2);
  assert.deepEqual(history.upcoming.map((subscription) => subscription.subscription_id), [3]);
  assert.deepEqual(history.previous.map((subscription) => subscription.subscription_id), [1]);
  assert.equal(history.current.amount, 1);
});

test('treats a paid active lifetime subscription with no end date as current', async (context) => {
  const originalExecute = pool.execute;
  pool.execute = async () => [[{
    subscription_id: 3,
    plan_name: 'Lifetime Plan',
    plan_type: 'lifetime',
    duration: 'lifetime',
    duration_days: null,
    amount: '25000.00',
    start_date: '2026-12-01',
    end_date: null,
    is_lifetime: 1,
    auto_renewal: 0,
    payment_status: 'paid',
    subscription_status: 'active',
    database_date: '2026-12-05'
  }], []];
  context.after(() => {
    pool.execute = originalExecute;
  });

  const history = await getSubscriptionHistoryForOwner('owner-1');
  assert.equal(history.current.subscription_id, 3);
  assert.equal(history.current.end_date, null);
});

test('starts a paid month after the remaining active trial days', () => {
  assert.deepEqual(
    calculatePaidSubscriptionPeriod('2026-11-25', '2026-11-26', 'monthly'),
    {
      startDate: '2026-11-27',
      endDate: '2026-12-27',
      trialDays: 2,
      trialStartDate: '2026-11-25',
      trialEndDate: '2026-11-26'
    }
  );
});

test('starts the paid term immediately when no active trial remains', () => {
  assert.deepEqual(
    calculatePaidSubscriptionPeriod('2026-11-25', '2026-11-24', 'monthly'),
    {
      startDate: '2026-11-25',
      endDate: '2026-12-25',
      trialDays: 0,
      trialStartDate: null,
      trialEndDate: null
    }
  );
});

test('calculates a custom day term after any remaining trial', () => {
  assert.deepEqual(
    calculatePaidSubscriptionPeriod('2026-11-25', '2026-11-26', 'days', 15),
    {
      startDate: '2026-11-27',
      endDate: '2026-12-12',
      trialDays: 2,
      trialStartDate: '2026-11-25',
      trialEndDate: '2026-11-26'
    }
  );
});

test('starts a Lifetime subscription immediately with no expiry or trial', () => {
  assert.deepEqual(
    calculatePaidSubscriptionPeriod('2026-11-25', '2026-12-10', 'lifetime'),
    {
      startDate: '2026-11-25',
      endDate: null,
      trialDays: 0,
      trialStartDate: null,
      trialEndDate: null
    }
  );
});

test('activates a Lifetime subscription only from a captured payment and records no expiry', async (context) => {
  const originalGetConnection = pool.getConnection;
  const queries = [];
  const order = {
    id: 11,
    gold_shop_id: 4,
    plan_id: 2,
    duration: 'lifetime',
    duration_days: null,
    amount: '25000.00',
    razorpay_order_id: 'order_lifetime_1',
    order_status: 'created',
    created_by: 7,
    owner_user_id: 'owner-1'
  };
  pool.getConnection = async () => createOrderConnection(order, queries);
  context.after(() => {
    pool.getConnection = originalGetConnection;
  });

  const result = await completeSubscriptionOrder('order_lifetime_1', {
    id: 'pay_lifetime_1',
    order_id: 'order_lifetime_1',
    amount: 2500000,
    currency: 'INR',
    status: 'captured'
  }, 'owner-1');

  const insert = queries.find(({ sql }) => sql.startsWith('INSERT INTO subscriptions'));
  assert.equal(result.endDate, null);
  assert.equal(insert.values[2], 'lifetime');
  assert.equal(insert.values[5], '2026-11-25');
  assert.equal(insert.values[6], null);
  assert.equal(insert.values[7], 1);
  assert.equal(insert.values[8], 0);
  assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO payments')));
});

test('does not activate a Lifetime subscription for a failed payment or process a paid order twice', async (context) => {
  const originalGetConnection = pool.getConnection;
  const queries = [];
  const order = {
    id: 11,
    gold_shop_id: 4,
    plan_id: 2,
    duration: 'lifetime',
    amount: '25000.00',
    razorpay_order_id: 'order_lifetime_2',
    order_status: 'created',
    created_by: 7,
    owner_user_id: 'owner-1'
  };
  pool.getConnection = async () => createOrderConnection(order, queries);
  context.after(() => {
    pool.getConnection = originalGetConnection;
  });

  await assert.rejects(completeSubscriptionOrder('order_lifetime_2', {
    id: 'pay_failed',
    order_id: 'order_lifetime_2',
    amount: 2500000,
    currency: 'INR',
    status: 'failed'
  }, 'owner-1'), /has not confirmed/);
  assert.equal(queries.some(({ sql }) => sql.startsWith('INSERT INTO subscriptions')), false);

  queries.length = 0;
  const alreadyPaidOrder = {
    ...order,
    order_status: 'paid',
    razorpay_payment_id: 'pay_lifetime_2'
  };
  pool.getConnection = async () => createOrderConnection(alreadyPaidOrder, queries);
  assert.deepEqual(
    await completeSubscriptionOrder('order_lifetime_2', { id: 'pay_lifetime_2' }, 'owner-1'),
    { alreadyPaid: true }
  );
  assert.equal(queries.some(({ sql }) => sql.startsWith('INSERT INTO subscriptions')), false);
});
