const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  calculatePaidSubscriptionPeriod,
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
