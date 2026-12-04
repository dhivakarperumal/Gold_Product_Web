const assert = require('node:assert/strict');
const test = require('node:test');
const {
  normalizePlan,
  SubscriptionPlanError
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
