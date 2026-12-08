const assert = require('node:assert/strict');
const test = require('node:test');
const { calculateLoanAmount, calculateMetalValuation, normalizeLoan } = require('../src/controllers/loanController');

test('accepts a manually entered loan amount without tying it to the gold valuation', () => {
  const { loan, error } = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    metal_type: 'Gold',
    gross_weight: '10',
    stone_weight: '0',
    principal_amount: '4200',
    loan_amount_mode: 'manual',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-10-17',
    day_count_convention: 'actual_365',
    loan_date: '2026-10-17',
    maturity_date: '2027-10-17',
    payment_frequency: 'monthly',
    loan_status: 'Active'
  });

  assert.equal(error, undefined);
  assert.equal(loan.principal_amount, '4200.0000');
});

test('normalizes a manually entered collateral rate and rejects invalid rates', () => {
  const loanDetails = {
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    gross_weight: '10',
    stone_weight: '0',
    principal_amount: '4200',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-10-17',
    day_count_convention: 'actual_365',
    loan_date: '2026-10-17',
    maturity_date: '2027-10-17',
    payment_frequency: 'monthly',
    loan_status: 'Active'
  };
  const { loan, error } = normalizeLoan({
    ...loanDetails,
    gold_rate_per_gram: '8123.45'
  });

  assert.equal(error, undefined);
  assert.equal(loan.gold_rate_per_gram, '8123.4500');
  assert.match(normalizeLoan({ ...loanDetails, gold_rate_per_gram: '0' }).error, /^Gold rate per gram must be between 0\.01 and/);
  assert.match(normalizeLoan({ ...loanDetails, gold_rate_per_gram: 'invalid' }).error, /^Gold rate per gram must be between 0\.01 and/);
});

test('allows calculation and maturity dates before the loan date', () => {
  const { loan, error } = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    metal_type: 'Gold',
    gross_weight: '10',
    stone_weight: '0',
    principal_amount: '4200',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-01-01',
    day_count_convention: 'actual_365',
    loan_date: '2027-01-01',
    maturity_date: '2026-12-01',
    payment_frequency: 'monthly',
    loan_status: 'Active'
  });

  assert.equal(error, undefined);
  assert.equal(loan.interest_calculation_start_date, '2026-01-01');
  assert.equal(loan.maturity_date, '2026-12-01');
});

test('calculates half the gold valuation in automatic mode', () => {
  assert.equal(calculateLoanAmount(5000), '2500.00');
  const { loanAmountMode, error } = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    gross_weight: '10',
    stone_weight: '0',
    principal_amount: '2500',
    loan_amount_mode: 'auto',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-10-17',
    day_count_convention: 'actual_365',
    loan_date: '2026-10-17',
    maturity_date: '2027-10-17',
    payment_frequency: 'monthly',
    loan_status: 'Active'
  });

  assert.equal(error, undefined);
  assert.equal(loanAmountMode, 'auto');
});

test('normalizes supported precious-metal collateral types', () => {
  for (const [metal, purity] of [
    ['Silver', '999'],
    ['Platinum', '950'],
    ['Diamond', 'D-F / VVS']
  ]) {
    const { loan, error } = normalizeLoan({
      customer_id: '1',
      jewellery_type: 'Other',
      metal_type: metal,
      gold_purity: purity,
      gross_weight: '2',
      stone_weight: '0',
      principal_amount: '100',
      interest_type: 'simple',
      interest_rate: '12',
      interest_frequency: 'monthly',
      interest_calculation_start_date: '2026-10-17',
      day_count_convention: 'actual_365',
      loan_date: '2026-10-17',
      maturity_date: '2027-10-17',
      payment_frequency: 'monthly',
      loan_status: 'Active'
    });
    assert.equal(error, undefined);
    assert.equal(loan.metal_type, metal);
  }
  assert.equal(calculateMetalValuation(2, 250000), '500000.00');
});
