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

test('counts shared pledged weight once across multiple product names', () => {
  const { loan, error } = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Gold Bangle',
    metal_type: 'Gold',
    gold_purity: '',
    gross_weight: '20',
    stone_weight: '0',
    pledged_products: JSON.stringify([
      {
        product_name: 'Gold Bangle',
        gold_purity: '',
        gross_weight: '20',
        stone_weight: '0',
        gold_rate_per_gram: '7500'
      },
      {
        product_name: 'Gold Bar',
        gold_purity: '',
        gross_weight: '0',
        stone_weight: '0',
        gold_rate_per_gram: '7500'
      }
    ]),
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
  assert.equal(loan.gross_weight, '20.000');
  assert.equal(loan.stone_weight, '0.000');
  assert.equal(loan.net_gold_weight, '20.000');
});

test('normalizes the optional manual bill number and rejects oversized values', () => {
  const loanDetails = {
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
  };
  const { loan, error } = normalizeLoan({ ...loanDetails, manual_bill_no: '  MB-001  ' });

  assert.equal(error, undefined);
  assert.equal(loan.manual_bill_no, 'MB-001');
  assert.equal(normalizeLoan({ ...loanDetails }).loan.manual_bill_no, null);
  assert.match(
    normalizeLoan({ ...loanDetails, manual_bill_no: 'x'.repeat(101) }).error,
    /^Manual bill number must be 100 characters or fewer$/
  );
});

test('normalizes first-month interest waiver as an optional boolean', () => {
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

  assert.equal(normalizeLoan({ ...loanDetails }).loan.waive_first_month_interest, 0);
  assert.equal(normalizeLoan({
    ...loanDetails,
    waive_first_month_interest: 'true'
  }).loan.waive_first_month_interest, 1);
  assert.match(
    normalizeLoan({ ...loanDetails, waive_first_month_interest: 'yes' }).error,
    /^First-month interest waiver must be a boolean value$/
  );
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

  test('normalizes multiple pledged products with optional purity', () => {
    const { loan, error } = normalizeLoan({
      customer_id: '1',
      jewellery_type: 'Gold Bangle',
      metal_type: 'Gold',
      pledged_products: [
        {
          product_name: 'Gold Bangle',
          gold_purity: '',
          gross_weight: '10',
          stone_weight: '0',
          gold_rate_per_gram: '7000'
        },
        {
          product_name: 'Gold Chain',
          gold_purity: '22K',
          gross_weight: '5',
          stone_weight: '1',
          gold_rate_per_gram: '6500'
        }
      ],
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
    assert.equal(loan.jewellery_type, 'Gold Bangle');
    assert.equal(loan.gold_purity, '');
    assert.equal(loan.gross_weight, '15.000');
    assert.equal(loan.stone_weight, '1.000');
    assert.equal(loan.net_gold_weight, '14.000');
    assert.deepEqual(JSON.parse(loan.pledged_products).map((product) => product.product_name), [
      'Gold Bangle',
      'Gold Chain'
    ]);
  });

  assert.equal(error, undefined);
  assert.equal(loan.gold_rate_per_gram, '8123.4500');
  assert.match(normalizeLoan({ ...loanDetails, gold_rate_per_gram: '0' }).error, /^Gold rate per gram must be between 0\.01 and/);
  assert.match(normalizeLoan({ ...loanDetails, gold_rate_per_gram: 'invalid' }).error, /^Gold rate per gram must be between 0\.01 and/);
});

test('preserves an optional manual gold valuation', () => {
  const { loan, error } = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    gross_weight: '10',
    stone_weight: '0',
    gold_rate_per_gram: '7000',
    gold_valuation: '65000',
    principal_amount: '32500',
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
  assert.equal(loan.gold_valuation, '65000.0000');
  const blankValuation = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    gross_weight: '10',
    stone_weight: '0',
    gold_valuation: '',
    gold_valuation: '',
    principal_amount: '32500',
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
  assert.equal(blankValuation.error, undefined);
  assert.equal(blankValuation.loan.gold_valuation, null);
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

test('calculates half the collateral total value in automatic mode', () => {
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

test('normalizes supported metal names and rejects unsupported loan metal types', () => {
  const loanDetails = {
    customer_id: '1',
    jewellery_type: 'Other',
    gold_purity: '999',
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
  };

  for (const [metalType, expected] of [
    [' gold ', 'Gold'],
    ['SILVER', 'Silver'],
    ['PlAtInUm', 'Platinum']
  ]) {
    const { loan, error } = normalizeLoan({ ...loanDetails, metal_type: metalType });
    assert.equal(error, undefined);
    assert.equal(loan.metal_type, expected);
  }

  assert.equal(
    normalizeLoan({ ...loanDetails, metal_type: 'Copper' }).error,
    'Select a valid metal type'
  );
});
