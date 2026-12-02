const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  getAdminReport,
  parseReportFilters
} = require('../src/modules/adminReportsModule');

test('validates report tabs, dates, status, payment method and pagination', () => {
  assert.equal(parseReportFilters({ type: 'unknown' }, 'admin').error, 'Select a valid report type');
  assert.equal(parseReportFilters({ startDate: '2026-02-30' }, 'admin').error, 'Enter valid start and end dates');
  assert.equal(
    parseReportFilters({ startDate: '2026-03-02', endDate: '2026-03-01' }, 'admin').error,
    'Start date must be on or before end date'
  );
  assert.equal(parseReportFilters({ paymentMethod: 'Bitcoin' }, 'admin').error, 'Select a valid payment method');
  assert.equal(parseReportFilters({ type: 'dealer', status: 'Unknown' }, 'admin').error, 'Select a valid status');
  assert.equal(parseReportFilters({ type: 'dealer', status: 'On Hold' }, 'admin').error, undefined);
  assert.equal(parseReportFilters({ type: 'dealer', shopId: '4' }, 'superadmin').value.shopId, 4);
  assert.equal(parseReportFilters({ page: '1.5' }, 'admin').error, 'Page must be a positive whole number');
  assert.equal(parseReportFilters({ pageSize: '101' }, 'admin').error, 'Page size must be between 1 and 100');

  const parsed = parseReportFilters({ type: 'billing', shopId: '4', page: '2' }, 'admin');
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.value.shopId, null);
  assert.equal(parsed.value.offset, 25);
});

test('scopes an individual shop admin to their shop for loan reports', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('DATE_FORMAT(CURRENT_DATE()')) return [[{ report_date: '2026-12-01' }], []];
    if (sql.includes('AS total_loans')) return [[{ total_loans: 1 }], []];
    if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: 1 }], []];
    if (sql.includes('SELECT id, shop_name FROM gold_shops WHERE id = ?')) return [[{ id: 8, shop_name: 'Shop Eight' }], []];
    return [[{ id: 23, loan_number: 'LN-23' }], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  const parsed = parseReportFilters({ type: 'all', shopId: '99', search: 'Customer' }, 'admin');
  const report = await getAdminReport(parsed.value, {
    role: 'admin',
    user_id: 'owner-eight',
    gold_shop_id: 8
  });

  assert.equal(report.rows[0].loan_number, 'LN-23');
  assert.equal(report.shopName, 'Shop Eight');
  const reportQueries = statements.filter(({ sql }) => sql.includes('FROM loans l'));
  assert.equal(reportQueries.length, 2);
  for (const { sql, values } of reportQueries) {
    assert.match(sql, /l\.gold_shop_id = \?/);
    assert.ok(values.includes(8));
    assert.ok(!values.includes(99));
  }
});

test('scopes billing reports to the requesting shop owner, not a supplied shop ID', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT id, shop_name FROM gold_shops WHERE id = ?')) return [[{ id: 4, shop_name: 'Owner Shop' }], []];
    if (sql.includes('AS total_bills')) return [[{ total_bills: 1 }], []];
    if (sql.includes('AS transactions')) return [[{ total: 1 }], []];
    return [[{ id: 15, invoice_no: 'INV-15' }], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  const parsed = parseReportFilters({ type: 'billing', shopId: '99', paymentMethod: 'Cash' }, 'admin');
  const report = await getAdminReport(parsed.value, {
    role: 'admin',
    user_id: 'owner-four',
    gold_shop_id: 4
  });

  assert.equal(report.rows[0].invoice_no, 'INV-15');
  const billingQueries = statements.filter(({ sql }) => sql.includes('FROM billings b'));
  assert.equal(billingQueries.length, 3);
  for (const { sql, values } of billingQueries) {
    assert.match(sql, /b\.user_id = \?/);
    assert.ok(values.includes('owner-four'));
    assert.ok(values.includes('Cash'));
    assert.ok(!values.includes(99));
  }
});

test('allows a superadmin to select one authorized shop without changing combined-report scope', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('DATE_FORMAT(CURRENT_DATE()')) return [[{ report_date: '2026-12-01' }], []];
    if (sql.includes('AS total_loans') || sql.includes('AS total_bills')) return [[{}], []];
    if (sql.includes('AS transactions')) return [[{ total: 0 }], []];
    if (sql.includes('FROM gold_shops WHERE deleted_at IS NULL')) {
      return [[{ id: 6, shop_name: 'Shop Six' }], []];
    }
    return [[], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  for (const type of ['all', 'billing']) {
    statements.length = 0;
    const parsed = parseReportFilters({ type, shopId: '6' }, 'superadmin');
    const report = await getAdminReport(parsed.value, { role: 'superadmin' });
    assert.equal(report.shopName, 'Shop Six');
    const scopedQueries = statements.filter(({ sql }) => sql.includes(type === 'billing' ? 'FROM billings b' : 'FROM loans l'));
    assert.ok(scopedQueries.length > 0);
    for (const { sql, values } of scopedQueries) {
      assert.match(sql, type === 'billing' ? /owner\.gold_shop_id = \?/ : /l\.gold_shop_id = \?/);
      assert.ok(values.includes(6));
    }
  }
});

test('shows only released and settled loans in the completed report', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('DATE_FORMAT(CURRENT_DATE()')) return [[{ report_date: '2026-12-01' }], []];
    if (sql.includes('AS total_loans')) return [[{}], []];
    if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: 0 }], []];
    if (sql.includes('SELECT id, shop_name FROM gold_shops')) return [[], []];
    return [[], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  const parsed = parseReportFilters({ type: 'completed' }, 'superadmin');
  await getAdminReport(parsed.value, { role: 'superadmin' });
  const loanQueries = statements.filter(({ sql }) => sql.includes('FROM loans l'));
  assert.equal(loanQueries.length, 2);
  for (const { sql } of loanQueries) {
    assert.match(sql, /l\.loan_status = 'Completed'/);
    assert.match(sql, /l\.release_status = 'Released'/);
    assert.match(sql, /l\.gold_released_at IS NOT NULL/);
  }
});

test('marks overdue loans only after their due date while a principal balance remains', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('DATE_FORMAT(CURRENT_DATE()')) return [[{ report_date: '2026-12-01' }], []];
    if (sql.includes('AS total_loans')) return [[{}], []];
    if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: 0 }], []];
    if (sql.includes('SELECT id, shop_name FROM gold_shops')) return [[], []];
    return [[], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  const parsed = parseReportFilters({ type: 'overdue' }, 'superadmin');
  await getAdminReport(parsed.value, { role: 'superadmin' });
  const reportQueries = statements.filter(({ sql }) => sql.includes('FROM loans l'));
  assert.equal(reportQueries.length, 2);
  for (const { sql } of reportQueries) {
    assert.match(sql, /l\.maturity_date < CURRENT_DATE\(\)/);
    assert.match(sql, /COALESCE\(l\.outstanding_principal, l\.principal_amount\) > 0/);
  }
});

test('builds a dealer report with date-filtered invoice and payment totals', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('AS total_dealers')) {
      return [[{
        total_dealers: '1',
        purchase_invoices: '2',
        purchase_amount: '2500.50',
        payments_made: '1',
        payment_amount: '1000',
        invoice_balance: '1500.50',
        overdue_amount: '500',
        payable_balance: '1200.50',
        receivable_balance: '100'
      }], []];
    }
    if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: 1 }], []];
    if (sql.includes('FROM dealers d')) {
      return [[{
        id: 8,
        dealer_code: 'DLR-0008',
        dealer_name: 'Sample Dealer',
        status: 'Active',
        purchase_amount: '2500.50',
        payment_amount: '1000',
        payable_balance: '1200.50'
      }], []];
    }
    return [[{ id: 2, shop_name: 'Shop Two' }], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  const parsed = parseReportFilters({
    type: 'dealer',
    status: 'Active',
    search: 'Sample',
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    page: '1'
  }, 'admin');
  const report = await getAdminReport(parsed.value, {
    role: 'admin',
    user_id: 'owner-two',
    gold_shop_id: 2
  });

  assert.equal(report.title, 'Dealer Reports');
  assert.equal(report.shopName, 'Shop Two');
  assert.equal(report.summary.purchase_amount, 2500.5);
  assert.equal(report.summary.payment_amount, 1000);
  assert.equal(report.rows[0].dealer_code, 'DLR-0008');
  const dealerQueries = statements.filter(({ sql }) => sql.includes('FROM dealers d'));
  assert.equal(dealerQueries.length, 3);
  for (const { sql, values } of dealerQueries) {
    assert.match(sql, /d\.status = \?/);
    assert.match(sql, /p\.document_date >= \?/);
    assert.match(sql, /dp\.payment_date >= \?/);
    assert.match(sql, /reversal\.payment_id IS NULL/);
    assert.match(sql, /dealer_owner\.gold_shop_id = \?/);
    assert.ok(values.includes('Active'));
    assert.ok(values.includes(2));
    assert.ok(values.includes('%Sample%'));
  }
});

test('calculates current principal and accrued interest with the loan renewal rules', async (context) => {
  const originalExecute = pool.execute;
  const loan = {
    id: 33,
    loan_number: 'LN-33',
    customer_name: 'Sample Customer',
    principal_amount: '1000.00',
    outstanding_principal: '1000.00',
    principal_balance: '1000.00',
    loan_status: 'Active',
    release_status: 'Not Ready',
    maturity_date: '2026-12-10',
    interest_type: 'simple',
    interest_rate: '1',
    fixed_interest_amount: null,
    interest_frequency: 'monthly',
    custom_period_days: null,
    interest_calculation_start_date: '2026-11-01',
    compounding_frequency: null,
    interest_free_days: 0,
    grace_period_days: 0,
    minimum_interest_amount: null,
    maximum_interest_amount: null,
    late_payment_interest_rate: null,
    report_status: 'Active'
  };
  pool.execute = async (sql) => {
    if (sql.includes('DATE_FORMAT(CURRENT_DATE()')) return [[{ report_date: '2026-12-01' }], []];
    if (sql.includes('AS total_loans')) return [[{ active_loans: 1 }], []];
    if (sql.includes('l.id, l.loan_number')) return [[loan], []];
    if (sql.includes('SELECT id, shop_name FROM gold_shops')) return [[], []];
    throw new Error(`Unexpected report query: ${sql}`);
  };
  context.after(() => { pool.execute = originalExecute; });

  const parsed = parseReportFilters({ type: 'active' }, 'superadmin');
  const report = await getAdminReport(parsed.value, { role: 'superadmin' });
  assert.equal(report.rows[0].accrued_interest, 10);
  assert.equal(report.rows[0].outstanding_amount, 1010);
  assert.equal(report.summary.active_outstanding_amount, 1010);
});
