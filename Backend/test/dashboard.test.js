const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { getDashboardData } = require('../src/modules/dashboardModule');

const adminUser = { id: 47, user_id: 'shop-owner-1' };
const customDateRange = { startDate: '2026-11-01', endDate: '2026-11-30' };

function dashboardQueryResult(query) {
  if (query.includes('AS total_loans')) return [[{ total_loans: 2 }], []];
  if (query.includes('AS today_loan_collection')) return [[{ today_loan_collection: '725.50' }], []];
  if (query.includes('l.loan_number')) {
    return [[{
      id: 2,
      loan_number: 'GL-20261202-000004',
      jewellery_type: 'Bangles',
      gold_purity: '24K',
      principal_amount: '12500.00',
      gold_valuation: '15000.00',
      loan_status: 'Active',
      activity_date: '2026-12-02',
      customer_name: 'Sample Customer'
    }], []];
  }
  if (query.includes('AS total_customers')) return [[{ total_customers: 1 }], []];
  if (query.includes('AS total_gold_stock_value')) return [[{ total_gold_stock_value: 1250 }], []];
  if (query.includes('AS total_products')) {
    return [[{ total_products: 3, low_stock_products: 1 }], []];
  }
  if (query.includes('AS total_categories')) return [[{ total_categories: 2 }], []];
  return [[], []];
}

async function captureDashboardQueries(range, dateRange) {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (query, values) => {
    queries.push({ sql: String(query).replace(/\s+/g, ' ').trim(), values });
    return dashboardQueryResult(String(query));
  };
  try {
    const data = await getDashboardData(range, dateRange, adminUser);
    return { data, queries };
  } finally {
    pool.execute = originalExecute;
  }
}

test('scopes every admin report dataset to its authenticated shop and date range', async () => {
  const { data, queries } = await captureDashboardQueries('month', customDateRange);
  const expectedLoanValues = [adminUser.user_id, customDateRange.startDate, customDateRange.endDate];
  const expectedShopValues = [adminUser.user_id, customDateRange.startDate, customDateRange.endDate];
  const findQuery = (fragment) => queries.find(({ sql }) => sql.includes(fragment));

  for (const fragment of ['AS total_loans', 'SELECT l.loan_status', 'l.loan_number', 'AS total_customers']) {
    const query = findQuery(fragment);
    assert.ok(query, `Expected dashboard query containing ${fragment}`);
    assert.match(query.sql, /l\.created_by = \?/);
    assert.deepEqual(query.values, expectedLoanValues);
  }

  const todayCollectionQuery = findQuery('AS today_loan_collection');
  assert.ok(todayCollectionQuery);
  assert.match(todayCollectionQuery.sql, /l\.created_by = \?/);
  assert.match(todayCollectionQuery.sql, /lr\.renewal_date = CURRENT_DATE\(\)/);
  assert.deepEqual(todayCollectionQuery.values, [adminUser.user_id]);

  const recentLoansQuery = findQuery('l.loan_number');
  assert.match(recentLoansQuery.sql, /l\.loan_status = 'Active'/);

  for (const fragment of ['AS total_products', 'p.product_code', 'AS total_categories']) {
    const query = findQuery(fragment);
    assert.ok(query, `Expected dashboard query containing ${fragment}`);
    assert.match(query.sql, fragment === 'AS total_categories' ? /c\.user_id = \?/ : /p\.created_by = \?/);
    assert.deepEqual(query.values, expectedShopValues);
  }

  const stockValueQuery = findQuery('AS total_gold_stock_value');
  assert.match(stockValueQuery.sql, /p\.created_by = \?/);
  assert.deepEqual(stockValueQuery.values, [adminUser.user_id]);

  const goldRateQuery = findQuery('FROM gold_rates r');
  assert.match(goldRateQuery.sql, /r\.user_id = \?/);
  assert.deepEqual(goldRateQuery.values, [adminUser.user_id]);

  const revenueQuery = findQuery('SUM(b.total_amount)');
  assert.match(revenueQuery.sql, /b\.user_id = \?/);
  assert.deepEqual(revenueQuery.values, expectedShopValues);
  assert.equal(data.totalLoansCount, 2);
  assert.equal(data.stats.find(({ id }) => id === 'total_customers').value, '1');
  assert.equal(data.stats.find(({ id }) => id === 'today_collection').value, '₹ 725.5');
  assert.equal(data.recentLoans[0].amount, 12500);
});

test('scopes preset revenue trends to the authenticated shop', async () => {
  const { queries } = await captureDashboardQueries('month', null);
  const revenueQuery = queries.find(({ sql }) => sql.includes('SUM(b.total_amount)'));
  assert.ok(revenueQuery);
  assert.match(revenueQuery.sql, /b\.user_id = \?/);
  assert.deepEqual(revenueQuery.values, [adminUser.user_id]);
});

test('returns the authenticated admin account plan and subscription period', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (query, values) => {
    const sql = String(query).replace(/\s+/g, ' ').trim();
    queries.push({ sql, values });
    if (sql.includes('FROM gold_shops gs')) {
      return [[{
        plan_name: 'Gold Trail Plan',
        start_date: '2026-11-25',
        end_date: '2026-12-25',
        trial_days: 3,
        trial_start_date: '2026-11-25',
        trial_end_date: '2026-11-27',
        payment_status: 'pending',
        database_date: '2026-11-25'
      }], []];
    }
    return dashboardQueryResult(sql);
  };

  try {
    const data = await getDashboardData('month', null, adminUser);
    const accountPlanQuery = queries.find(({ sql }) => sql.includes('FROM gold_shops gs'));

    assert.ok(accountPlanQuery);
    assert.match(accountPlanQuery.sql, /gs\.owner_user_id = \?/);
    assert.deepEqual(accountPlanQuery.values, [adminUser.user_id]);
    assert.equal(data.accountPlan.plan_name, 'Gold Trail Plan');
    assert.equal(data.accountPlan.account_plan_type, 'trial');
    assert.equal(data.accountPlan.trial_days_remaining, 3);
    assert.equal(data.accountPlan.account_end_date, '2026-11-27');
  } finally {
    pool.execute = originalExecute;
  }
});

test('requires an authenticated shop identity before loading report data', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      getDashboardData('month', null),
      /authenticated admin user is required/i
    );
  } finally {
    console.error = originalError;
  }
});
