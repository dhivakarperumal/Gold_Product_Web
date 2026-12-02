const assert = require('node:assert/strict');
const test = require('node:test');
const {
  calculateTrialSchedule,
  razorpayBillingCycle
} = require('../src/modules/shopSubscriptionModule');

test('starts recurring billing after the plan trial purchased today', () => {
  assert.deepEqual(
    calculateTrialSchedule('2026-02-26', 5, 'monthly'),
    {
      trialDays: 5,
      trialStartDate: '2026-02-26',
      trialEndDate: '2026-03-02',
      firstChargeDate: '2026-03-03',
      paidEndDate: '2026-04-03'
    }
  );
});

test('configures each selected billing cycle to renew for at most ten years', () => {
  assert.deepEqual(razorpayBillingCycle('monthly'), {
    period: 'monthly',
    interval: 1,
    totalCount: 120
  });
  assert.deepEqual(razorpayBillingCycle('quarterly'), {
    period: 'monthly',
    interval: 3,
    totalCount: 40
  });
  assert.deepEqual(razorpayBillingCycle('half_yearly'), {
    period: 'monthly',
    interval: 6,
    totalCount: 20
  });
  assert.deepEqual(razorpayBillingCycle('yearly'), {
    period: 'yearly',
    interval: 1,
    totalCount: 10
  });
});
