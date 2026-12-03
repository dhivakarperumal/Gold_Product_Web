const assert = require('node:assert/strict');
const test = require('node:test');
const { postLoanRenewal } = require('../src/controllers/loanController');
const {
  allocateRenewalPayment,
  isLoanReviewDue,
  makeRenewalPreview
} = require('../src/modules/loanModule');

test('requires both maturity and the 15-month date before review is due', () => {
  const loan = {
    loan_date: '2025-01-31',
    maturity_date: '2025-12-31',
    loan_status: 'Active',
    release_status: 'Not Ready',
    outstanding_principal: '50000.00',
    principal_amount: '50000.00'
  };

  assert.equal(isLoanReviewDue(loan, '2026-04-29'), false);
  assert.equal(isLoanReviewDue(loan, '2026-04-30'), true);
  assert.equal(isLoanReviewDue({ ...loan, maturity_date: '2026-04-30' }, '2026-04-30'), false);
});

test('keeps a suspended unpaid loan in the 15-month manual review workflow', () => {
  const loan = {
    loan_date: '2025-01-31',
    maturity_date: '2025-12-31',
    loan_status: 'Suspended',
    release_status: 'Not Ready',
    outstanding_principal: '50000.00',
    principal_amount: '50000.00'
  };

  assert.equal(isLoanReviewDue(loan, '2026-05-01'), true);
});

test('calculates eleven monthly interest periods and the next eleven-month maturity', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    loan_date: '2025-10-19',
    interest_calculation_start_date: '2025-10-19',
    maturity_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2026-09-19');

  assert.equal(preview.accrued_interest, 11000);
  assert.equal(preview.total_due, 61000);
  assert.equal(preview.next_maturity_date, '2027-08-19');
});

test('calculates interest only through an early payment date and preserves the loan term', () => {
  const loan = {
    principal_amount: '2500.00',
    outstanding_principal: '2500.00',
    loan_date: '2026-12-02',
    interest_calculation_start_date: '2026-12-02',
    maturity_date: '2027-11-02',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2027-04-03');

  assert.equal(preview.regular_interest, 201.67);
  assert.equal(preview.late_payment_fee, 0);
  assert.equal(preview.total_due, 2701.67);
  assert.equal(preview.next_maturity_date, '2028-03-03');
});

test('uses the loan date as the interest period start when no separate start date is saved', () => {
  const loan = {
    principal_amount: '2500.00',
    outstanding_principal: '2500.00',
    loan_date: '2026-12-03',
    maturity_date: '2027-11-02',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2027-06-03');

  assert.equal(preview.period_start_date, '2026-12-03');
  assert.equal(preview.regular_interest, 300);
  assert.equal(preview.total_due, 2800);
});

test('rejects payment dates before the loan or current interest period start', () => {
  const loan = {
    loan_date: '2026-12-02',
    interest_calculation_start_date: '2027-01-03',
    maturity_date: '2027-12-03',
    principal_amount: '2500.00',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly'
  };

  assert.throws(
    () => makeRenewalPreview(loan, '2026-12-01'),
    { code: 'INVALID_LOAN_PAYMENT_DATE' }
  );
  assert.throws(
    () => makeRenewalPreview(loan, '2027-01-02'),
    { code: 'INVALID_LOAN_PAYMENT_DATE' }
  );
});

test('applies the saved late-payment rate only after maturity and reports it separately', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2025-10-19',
    maturity_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    late_payment_interest_rate: '3.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2026-10-19');

  assert.equal(preview.regular_interest, 11000);
  assert.equal(preview.late_payment_fee, 1500);
  assert.equal(preview.accrued_interest, 12500);
  assert.equal(preview.total_due, 62500);
});

test('does not apply late-payment fee on or before maturity', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2025-10-19',
    maturity_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    late_payment_interest_rate: '3.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2026-09-19');

  assert.equal(preview.late_payment_fee, 0);
});

test('allocates payment to accrued interest first and reduces principal with the remainder', () => {
  const allocation = allocateRenewalPayment({
    accrued_interest: 11000,
    current_principal: 50000
  }, 41000);

  assert.deepEqual(allocation, {
    paymentAmount: 41000,
    interestPaid: 11000,
    principalPaid: 30000,
    principalAfter: 20000
  });
});

test('fully settles a loan only when payment covers principal and all accrued interest', () => {
  const payment = allocateRenewalPayment({
    accrued_interest: 12500,
    current_principal: 50000
  }, 62500);

  assert.equal(payment.principalAfter, 0);
});

test('does not charge minimum interest for a period with no elapsed time', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    minimum_interest_amount: '100.00',
    grace_period_days: 0,
    interest_free_days: 0
  };

  assert.equal(makeRenewalPreview(loan, '2026-09-19').accrued_interest, 0);
});

test('returns a validation response when the renewal payment method is missing', async () => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  await postLoanRenewal({
    params: { id: '5' },
    body: { payment_amount: '100' },
    adminUser: { user_id: 'admin-user-uuid' }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Select a valid payment method');
});

test('rejects an invalid selected payment date', async () => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  await postLoanRenewal({
    params: { id: '5' },
    body: {
      payment_amount: '100',
      payment_method: 'Cash',
      payment_date: '2027-02-30'
    },
    adminUser: { user_id: 'admin-user-uuid' }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Payment date is invalid');
});

test('rejects an invalid payment date when requesting a renewal preview', async () => {
  const { getLoanRenewalDetails } = require('../src/controllers/loanController');
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  await getLoanRenewalDetails({
    params: { id: '5' },
    query: { payment_date: '2027-02-30' },
    adminUser: { role: 'admin', user_id: 'admin-user-uuid' }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Payment date is invalid');
});
