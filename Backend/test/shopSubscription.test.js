const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  calculatePaidSubscriptionPeriod,
  getSubscriptionHistoryForOwner,
  listAvailableSubscriptionPlans
} = require('../src/modules/shopSubscriptionModule');

test('lists only active Live plans for admin subscription checkout', async (context) => {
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

  assert.match(executedQuery, /status = 'active' AND plan_type = 'live'/);
  assert.deepEqual(plans.map((plan) => plan.plan_type), ['live']);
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
