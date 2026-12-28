const assert = require('node:assert/strict');
const test = require('node:test');
const { postLoanRenewal } = require('../src/controllers/loanController');
const { pool } = require('../src/config/db');
const {
  allocateRenewalPayment,
  applyRenewalInterestDiscount,
  buildLoanInstallmentSchedule,
  getLoanRenewal,
  isLoanReviewDue,
  makeRenewalPreview
} = require('../src/modules/loanModule');

test('carries unpaid interest into the next month balance', () => {
  const loan = {
    loan_date: '2026-01-15',
    maturity_date: '2026-03-15',
    principal_amount: '1200.00',
    outstanding_principal: '1200.00',
    interest_calculation_start_date: '2026-01-15',
    interest_type: 'simple',
    interest_rate: '1.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const breakdown = buildLoanInstallmentSchedule(loan, [], '2026-01-20');

  assert.equal(breakdown.duration_months, 2);
  assert.deepEqual(
    breakdown.schedule.map(({ start_date, end_date, principal, interest, total_payable }) => ({
      start_date, end_date, principal, interest, total_payable
    })),
    [
      {
        start_date: '2026-01-15',
        end_date: '2026-02-14',
        principal: '1200.00',
        interest: '12.00',
        total_payable: '1212.00'
      },
      {
        start_date: '2026-02-15',
        end_date: '2026-03-15',
        principal: '1212.00',
        interest: '12.12',
        total_payable: '1224.12'
      }
    ]
  );
  assert.equal(breakdown.total_interest, '24.12');
  assert.equal(breakdown.total_payable, '1224.12');
});

test('carries a fixed monthly interest amount forward with the balance', () => {
  const loan = {
    loan_date: '2026-01-15',
    maturity_date: '2026-03-15',
    principal_amount: '10.00',
    outstanding_principal: '10.00',
    interest_calculation_start_date: '2026-01-15',
    interest_type: 'fixed',
    fixed_interest_amount: '2.00',
    interest_rate: '0.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const breakdown = buildLoanInstallmentSchedule(loan, [], '2026-01-15');

  assert.equal(breakdown.schedule[0].principal, '10.00');
  assert.equal(breakdown.schedule[0].interest, '2.00');
  assert.equal(breakdown.schedule[0].total_payable, '12.00');
  assert.equal(breakdown.schedule[1].principal, '12.00');
  assert.equal(breakdown.schedule[1].interest, '2.00');
  assert.equal(breakdown.schedule[1].total_payable, '14.00');
});

test('waives only the first interest month when enabled', () => {
  const loan = {
    loan_date: '2026-01-15',
    maturity_date: '2026-03-15',
    principal_amount: '1200.00',
    outstanding_principal: '1200.00',
    interest_calculation_start_date: '2026-01-15',
    interest_type: 'simple',
    interest_rate: '1.0000',
    interest_frequency: 'monthly',
    waive_first_month_interest: 1,
    first_month_interest_waiver_applied: 0,
    grace_period_days: 0,
    interest_free_days: 0
  };

  const normalPreview = makeRenewalPreview({
    ...loan,
    waive_first_month_interest: 0
  }, '2026-03-15');
  const initialPreview = makeRenewalPreview(loan, '2026-03-15');
  assert.equal(normalPreview.regular_interest, 24);
  assert.equal(initialPreview.regular_interest, 12);

  const schedule = buildLoanInstallmentSchedule(loan, [], '2026-01-15');
  assert.equal(schedule.schedule[0].interest, '0.00');
  assert.equal(schedule.schedule[1].interest, '12.00');

  const nextPeriodPreview = makeRenewalPreview({
    ...loan,
    interest_calculation_start_date: '2026-03-15',
    maturity_date: '2026-05-15',
    first_month_interest_waiver_applied: 1
  }, '2026-05-15', '2026-03-15');
  assert.equal(nextPeriodPreview.regular_interest, 24);
});

test('does not apply minimum interest inside a waived first month', () => {
  const preview = makeRenewalPreview({
    loan_date: '2026-01-15',
    maturity_date: '2026-02-01',
    principal_amount: '1200.00',
    outstanding_principal: '1200.00',
    interest_calculation_start_date: '2026-01-15',
    interest_type: 'simple',
    interest_rate: '1.0000',
    interest_frequency: 'monthly',
    waive_first_month_interest: 1,
    minimum_interest_amount: '50.00',
    grace_period_days: 0,
    interest_free_days: 0
  }, '2026-02-01');

  assert.equal(preview.regular_interest, 0);
});

test('uses payment history for row status and the current outstanding balance', () => {
  const loan = {
    loan_date: '2026-01-01',
    maturity_date: '2026-03-01',
    principal_amount: '1000.00',
    outstanding_principal: '910.00',
    interest_calculation_start_date: '2026-01-31',
    interest_type: 'simple',
    interest_rate: '1.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };
  const renewals = [{
    renewal_date: '2026-01-31',
    payment_amount: '100.00',
    interest_paid: '10.00',
    principal_paid: '90.00',
    principal_after: '910.00',
    accrued_interest: '10.00'
  }];

  const breakdown = buildLoanInstallmentSchedule(loan, renewals, '2026-02-01');

  assert.equal(breakdown.schedule[0].status, 'Partially Paid');
  assert.equal(breakdown.schedule[0].paid_amount, '100.00');
  assert.equal(breakdown.schedule[0].remaining_balance, '910.00');
  assert.equal(breakdown.total_paid, '100.00');
  assert.equal(breakdown.remaining_balance, '910.32');
});

test('includes a final partial month and marks unpaid past rows overdue', () => {
  const loan = {
    loan_date: '2026-01-15',
    maturity_date: '2026-02-14',
    principal_amount: '1000.00',
    outstanding_principal: '1000.00',
    interest_calculation_start_date: '2026-01-15',
    interest_type: 'simple',
    interest_rate: '1.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const breakdown = buildLoanInstallmentSchedule(loan, [], '2026-03-01');

  assert.equal(breakdown.duration_months, 1);
  assert.equal(breakdown.schedule[0].end_date, '2026-02-14');
  assert.equal(breakdown.schedule[0].interest, '9.68');
  assert.equal(breakdown.schedule[0].status, 'Overdue');
  assert.equal(breakdown.payment_status, 'Overdue');
});

test('stops projected installments after a recorded full settlement', () => {
  const loan = {
    loan_date: '2026-01-15',
    maturity_date: '2026-04-15',
    principal_amount: '3000.00',
    outstanding_principal: '0.00',
    interest_calculation_start_date: '2026-02-20',
    interest_type: 'simple',
    interest_rate: '1.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };
  const renewals = [{
    renewal_date: '2026-02-20',
    payment_amount: '3040.00',
    interest_paid: '50.00',
    principal_paid: '2000.00',
    principal_before: '2000.00',
    principal_after: '0.00',
    accrued_interest: '50.00'
  }];

  const breakdown = buildLoanInstallmentSchedule(loan, renewals, '2026-03-01');

  assert.equal(breakdown.payment_status, 'Paid');
  assert.equal(breakdown.remaining_balance, '0.00');
  assert.equal(breakdown.schedule[1].status, 'Paid');
  assert.equal(breakdown.schedule[2].status, 'Paid');
  assert.equal(breakdown.schedule[2].total_payable, '0.00');
  assert.equal(breakdown.total_principal, '3000.00');
  assert.equal(breakdown.total_paid, '3040.00');
});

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

test('uses the loan date for initial interest and the latest payment date for later periods', () => {
  const loan = {
    loan_date: '2026-12-02',
    interest_calculation_start_date: '2027-01-03',
    maturity_date: '2027-12-02',
    principal_amount: '2500.00',
    outstanding_principal: '2500.00',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const initialPreview = makeRenewalPreview(loan, '2027-01-02');
  assert.equal(initialPreview.period_start_date, '2026-12-02');
  assert.equal(initialPreview.regular_interest, 50);

  const laterPreview = makeRenewalPreview(loan, '2027-02-02', '2027-01-02');
  assert.equal(laterPreview.period_start_date, '2027-01-02');
  assert.equal(laterPreview.regular_interest, 50);
});

test('loads renewal previews from the loan date first and the latest payment date afterward', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let lastRenewalDate = '';
  const loan = {
    id: 42,
    loan_date: '2026-12-02',
    interest_calculation_start_date: '2027-01-03',
    maturity_date: '2027-12-02',
    principal_amount: '2500.00',
    outstanding_principal: '2500.00',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };
  pool.getConnection = async () => ({
    async query() {
      return [[{ renewal_date: '2027-02-02' }]];
    },
    async execute(sql) {
      if (sql.includes('FROM loan_renewals')) {
        return [lastRenewalDate ? [{ renewal_date: lastRenewalDate }] : []];
      }
      if (sql.includes('FROM loan_review_actions')) return [[]];
      throw new Error(`Unexpected query: ${sql}`);
    },
    release() {}
  });
  pool.execute = async () => [[loan]];
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  const initialPreview = await getLoanRenewal(42, undefined, '2027-01-02');
  assert.equal(initialPreview.preview.period_start_date, '2026-12-02');
  assert.equal(initialPreview.preview.regular_interest, 50);

  lastRenewalDate = '2027-01-02';
  const laterPreview = await getLoanRenewal(42, undefined, '2027-02-02');
  assert.equal(laterPreview.preview.period_start_date, '2027-01-02');
  assert.equal(laterPreview.preview.regular_interest, 50);
});

test('rejects payment dates before the loan or latest payment date', () => {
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
    () => makeRenewalPreview(loan, '2027-01-02', '2027-01-03'),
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

test('discounts regular interest only and keeps late fees due', () => {
  const regularInterestPreview = applyRenewalInterestDiscount({
    current_principal: 38000,
    regular_interest: 25,
    late_payment_fee: 0,
    accrued_interest: 25,
    total_due: 38025,
    minimum_payment: 25
  }, 10);

  assert.equal(regularInterestPreview.interest_due_after_discount, 15);
  assert.equal(regularInterestPreview.minimum_payment, 15);
  assert.equal(regularInterestPreview.total_due, 38015);
  assert.deepEqual(allocateRenewalPayment(regularInterestPreview, 15), {
    paymentAmount: 15,
    interestPaid: 15,
    principalPaid: 0,
    principalAfter: 38000
  });

  const overduePreview = applyRenewalInterestDiscount({
    current_principal: 38000,
    regular_interest: 25,
    late_payment_fee: 5,
    accrued_interest: 30,
    total_due: 38030,
    minimum_payment: 30
  }, 25);
  assert.equal(overduePreview.interest_due_after_discount, 5);
  assert.equal(overduePreview.total_due, 38005);
  assert.throws(
    () => applyRenewalInterestDiscount(overduePreview, 25.01),
    { code: 'INVALID_INTEREST_DISCOUNT' }
  );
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

test('rejects a malformed interest discount before recording a renewal', async () => {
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
      interest_discount: 'not-an-amount',
      payment_method: 'Cash'
    },
    adminUser: { user_id: 'admin-user-uuid' }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /^Interest discount must be between/);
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
