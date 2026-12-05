const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  normalizePlan,
  SubscriptionPlanError,
  updateSubscriptionPlan
} = require('../src/modules/subscriptionPlanModule');

test('normalizes plan values and preserves independent prices', () => {
  const plan = normalizePlan({
    planName: ' Premium ',
    planCode: 'premium-01',
    monthlyPrice: 999,
    quarterlyPrice: 2700,
    halfYearlyPrice: 5200,
    yearlyPrice: 9999,
    maxBranches: 5,
    maxStaff: 10,
    maxUsers: 20,
    features: { salesBilling: true },
    status: 'active'
  });

  assert.equal(plan.plan_name, 'Premium');
  assert.equal(plan.plan_code, 'PREMIUM-01');
  assert.equal(plan.quarterly_price, 2700);
  assert.equal(plan.half_yearly_price, 5200);
  assert.equal(plan.yearly_price, 9999);
  assert.equal(plan.setup_fee, 0);
  assert.equal(plan.features.salesBilling, true);
});

test('normalizes an optional custom day term and requires its duration and price together', () => {
  const plan = normalizePlan({
    planName: 'Day Plan',
    monthlyPrice: 100,
    quarterlyPrice: 300,
    halfYearlyPrice: 600,
    yearlyPrice: 1200,
    durationDays: 15,
    daysPrice: 75
  });
  assert.equal(plan.duration_days, 15);
  assert.equal(plan.days_price, 75);

  assert.throws(
    () => normalizePlan({
      planName: 'Incomplete Day Plan',
      monthlyPrice: 100,
      quarterlyPrice: 300,
      halfYearlyPrice: 600,
      yearlyPrice: 1200,
      durationDays: 15
    }),
    /must both be provided/
  );
  assert.throws(
    () => normalizePlan({
      planName: 'Invalid Day Plan',
      monthlyPrice: 100,
      quarterlyPrice: 300,
      halfYearlyPrice: 600,
      yearlyPrice: 1200,
      durationDays: 0,
      daysPrice: 75
    }),
    /whole number between/
  );
});

test('normalizes trial plans without requiring live billing prices', () => {
  const plan = normalizePlan({
    planName: 'Trial Plan',
    planType: 'trial',
    trialDays: 14,
    trialAmount: 99
  });

  assert.equal(plan.plan_type, 'trial');
  assert.equal(plan.trial_days, 14);
  assert.equal(plan.trial_amount, 99);
  assert.equal(plan.monthly_price, 0);
  assert.equal(plan.duration_days, null);
  assert.equal(plan.free_trial_days, 0);
});

test('normalizes a one-time Lifetime Plan price without recurring billing prices', () => {
  const plan = normalizePlan({
    planName: 'Lifetime Plan',
    planType: 'lifetime',
    lifetimePrice: 25000,
    freeTrialDays: 30
  });

  assert.equal(plan.plan_type, 'lifetime');
  assert.equal(plan.lifetime_price, 25000);
  assert.equal(plan.monthly_price, 0);
  assert.equal(plan.free_trial_days, 0);

  assert.throws(
    () => normalizePlan({ planName: 'Lifetime Plan', planType: 'lifetime' }),
    /positive amount/
  );
});

test('updates the configured Lifetime Plan one-time price', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const queries = [];
  const oldPlan = {
    id: 8,
    plan_name: 'Lifetime Plan',
    plan_code: 'LIFETIME-01',
    plan_type: 'lifetime',
    lifetime_price: '25000.00',
    status: 'active'
  };
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query, values = []) {
      queries.push({ sql: String(query), values });
      if (String(query).includes('SELECT * FROM subscription_plans WHERE id=? FOR UPDATE')) {
        return [[oldPlan], []];
      }
      if (String(query).includes("plan_type = 'lifetime'")) return [[], []];
      return [{ affectedRows: 1 }, []];
    }
  });
  pool.execute = async (query) => {
    if (String(query).includes('SELECT sp.*')) return [[{ ...oldPlan, lifetime_price: '30000.00' }], []];
    return [[], []];
  };
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  const updated = await updateSubscriptionPlan(8, {
    planName: 'Lifetime Plan',
    planCode: 'LIFETIME-01',
    planType: 'lifetime',
    lifetimePrice: 30000,
    status: 'active'
  }, 4);

  const update = queries.find(({ sql }) => sql.startsWith('UPDATE subscription_plans SET plan_name'));
  assert.equal(update.values[10], 30000);
  assert.equal(updated.lifetime_price, 30000);
});

test('requires a valid duration and amount for trial plans', () => {
  assert.throws(
    () => normalizePlan({ planName: 'Missing Trial Days', planType: 'trial', trialAmount: 10 }),
    /Trial days must be/
  );
  assert.throws(
    () => normalizePlan({ planName: 'Missing Trial Amount', planType: 'trial', trialDays: 14 }),
    /Trial amount must be/
  );
});

test('rejects negative prices', () => {
  assert.throws(
    () => normalizePlan({
      planName: 'Bad Plan',
      monthlyPrice: -1,
      quarterlyPrice: 3,
      halfYearlyPrice: 6,
      yearlyPrice: 12
    }),
    SubscriptionPlanError
  );
});

test('rejects invalid plan status and unsafe limits', () => {
  assert.throws(
    () => normalizePlan({
      planName: 'Plan',
      monthlyPrice: 1,
      quarterlyPrice: 3,
      halfYearlyPrice: 6,
      yearlyPrice: 12,
      status: 'disabled'
    }),
    /status is invalid/
  );
  assert.throws(
    () => normalizePlan({
      planName: 'Plan',
      monthlyPrice: 1,
      quarterlyPrice: 3,
      halfYearlyPrice: 6,
      yearlyPrice: 12,
      maxBranches: 1.5
    }),
    /max branches is invalid/
  );
});

test('requires a value for every billing period price', () => {
  for (const missingPrice of ['monthlyPrice', 'quarterlyPrice', 'halfYearlyPrice', 'yearlyPrice']) {
    for (const emptyValue of ['', '  ']) {
      const prices = {
        monthlyPrice: 1,
        quarterlyPrice: 3,
        halfYearlyPrice: 6,
        yearlyPrice: 12,
        [missingPrice]: emptyValue
      };
      assert.throws(
        () => normalizePlan({ planName: 'Plan', ...prices }),
        /prices are required/
      );
    }
  }
});
