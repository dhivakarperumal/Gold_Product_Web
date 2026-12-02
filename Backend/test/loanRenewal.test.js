const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { postLoanRenewal } = require('../src/controllers/loanController');
const {
  allocateRenewalPayment,
  isLoanReviewDue,
  listLoans,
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

test('charges the saved maturity interest in full regardless of payment date', () => {
  const loan = {
    principal_amount: '100000.00',
    outstanding_principal: '100000.00',
    interest_calculation_start_date: '2026-12-02',
    maturity_date: '2027-01-11',
    interest_type: 'simple',
    interest_rate: '3.0000',
    fixed_interest_amount: '33041.00',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const previews = ['2026-12-02', '2026-12-03', '2027-01-11']
    .map((date) => makeRenewalPreview(loan, date));

  assert.deepEqual(previews.map((preview) => preview.regular_interest), [33041, 33041, 33041]);
  assert.deepEqual(previews.map((preview) => preview.total_due), [133041, 133041, 133041]);

  const fixedLoan = {
    ...loan,
    interest_type: 'fixed',
    fixed_interest_amount: '1000.00'
  };
  const fixedPreviews = ['2026-12-02', '2026-12-03', '2027-01-11']
    .map((date) => makeRenewalPreview(fixedLoan, date));
  assert.equal(fixedPreviews[0].regular_interest, fixedPreviews[1].regular_interest);
  assert.equal(fixedPreviews[1].regular_interest, fixedPreviews[2].regular_interest);
  assert.ok(fixedPreviews[0].regular_interest > 0);
});

test('includes current and maturity interest previews in the loan list', async (context) => {
  const originalExecute = pool.execute;
  pool.execute = async (sql) => {
    assert.match(sql, /DATE_FORMAT\(CURRENT_DATE\(\), '%Y-%m-%d'\) AS preview_date/);
    return [[{
      id: 8,
      principal_amount: '100000.00',
      outstanding_principal: '100000.00',
      interest_calculation_start_date: '2025-10-19',
      maturity_date: '2026-09-19',
      interest_type: 'simple',
      interest_rate: '3.0000',
      fixed_interest_amount: '33041.00',
      interest_frequency: 'monthly',
      day_count_convention: 'actual_365',
      grace_period_days: 0,
      interest_free_days: 0,
      preview_date: '2026-09-19'
    }]];
  };
  context.after(() => { pool.execute = originalExecute; });

  const [loan] = await listLoans({});

  assert.equal(loan.current_preview.accrued_interest, 33041);
  assert.equal(loan.current_preview.total_due, 133041);
  assert.equal(loan.maturity_preview.accrued_interest, 33041);
  assert.equal(loan.maturity_preview.total_due, 133041);
  assert.equal(loan.preview_date, undefined);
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
