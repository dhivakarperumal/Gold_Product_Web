const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/config/db');
const { getPaymentOverview, listPayments } = require('../src/modules/paymentManagementModule');

async function capturePaymentQueries(context, params) {
  const originalExecute = pool.execute;
  const originalQuery = pool.query;
  const queries = [];

  pool.execute = async (sql, values) => {
    queries.push({ sql, values });
    return [[{ total: 0 }], []];
  };
  pool.query = async (sql, values) => {
    queries.push({ sql, values });
    return [[], []];
  };
  context.after(() => {
    pool.execute = originalExecute;
    pool.query = originalQuery;
  });

  await listPayments(params);
  return queries;
}

async function captureOverviewQuery(context, shopType) {
  const originalExecute = pool.execute;
  let query = '';
  pool.execute = async (sql) => {
    query = sql;
    return [[{}], []];
  };
  context.after(() => {
    pool.execute = originalExecute;
  });

  await getPaymentOverview(shopType);
  return query;
}

test('soon-ending plan filter applies to counts and rows using the latest subscription', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'trial' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.match(sql, /latest\.subscription_status IN \('active', 'pending'\)/);
    assert.match(sql, /latest\.end_date > CURRENT_DATE\(\)/);
    assert.match(sql, /latest\.end_date <= DATE_ADD\(CURRENT_DATE\(\), INTERVAL 6 DAY\)/);
  }
});

test('soon-ending plan list includes shops with no payment record', async (context) => {
  const originalExecute = pool.execute;
  const originalQuery = pool.query;
  let listSql = '';
  pool.execute = async () => [[{ total: 1 }], []];
  pool.query = async (sql) => {
    listSql = sql;
    return [[{
      payment_record_id: null,
      payment_id: null,
      gold_shop_id: 42,
      shop_name: 'Trial Shop',
      shop_code: 'TRIAL-42',
      plan_name: 'Starter',
      subscription_start_date: '2026-12-05',
      subscription_end_date: '2026-12-08',
      days_remaining: 3,
      subscription_status: 'active'
    }], []];
  };
  context.after(() => {
    pool.execute = originalExecute;
    pool.query = originalQuery;
  });

  const result = await listPayments({ shopType: 'trial' });

  assert.match(listSql, /LEFT JOIN payments/);
  assert.match(listSql, /latest\.end_date <= DATE_ADD\(CURRENT_DATE\(\), INTERVAL 6 DAY\)/);
  assert.match(listSql, /s\.end_date AS subscription_end_date/);
  assert.equal(result.pagination.total, 1);
  assert.equal(result.items[0].shopId, 42);
  assert.equal(result.items[0].hasPaymentRecord, false);
  assert.equal(result.items[0].paymentStatus, undefined);
  assert.equal(result.items[0].subscriptionStartDate, '2026-12-05');
  assert.equal(result.items[0].subscriptionEndDate, '2026-12-08');
  assert.equal(result.items[0].daysRemaining, 3);
});

test('expired shop filtering only includes shops whose latest plan ended before today', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'expired' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.match(sql, /latest\.end_date < CURRENT_DATE\(\)/);
  }
  assert.match(queries[0].sql, /COUNT\(DISTINCT gs\.id\)/);
  assert.match(queries[1].sql, /LEFT JOIN payments/);
});

test('today-expired shop list includes shops whose latest plan ends today', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'today-expired' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.match(sql, /latest\.end_date = CURRENT_DATE\(\)/);
    assert.doesNotMatch(sql, /latest\.end_date <= CURRENT_DATE\(\)/);
  }
  assert.match(queries[0].sql, /COUNT\(DISTINCT gs\.id\)/);
  assert.match(queries[1].sql, /LEFT JOIN payments/);
});

test('all shops leaves payment queries unfiltered by subscription type', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'all' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.doesNotMatch(sql, /latest\.trial_days/);
    assert.doesNotMatch(sql, /latest\.subscription_status = 'expired'/);
  }
});

test('payment overview uses the same shop type filter as the payment list', async (context) => {
  const query = await captureOverviewQuery(context, 'expired');

  assert.match(query, /latest\.end_date < CURRENT_DATE\(\)/);
});

test('trial overview only includes shops with plans ending in one to six days', async (context) => {
  const query = await captureOverviewQuery(context, 'trial');

  assert.match(query, /latest\.end_date > CURRENT_DATE\(\)/);
  assert.match(query, /latest\.end_date <= DATE_ADD\(CURRENT_DATE\(\), INTERVAL 6 DAY\)/);
});

test('today-expired overview only includes shops whose latest subscription ends today', async (context) => {
  const query = await captureOverviewQuery(context, 'today-expired');

  assert.match(query, /latest\.end_date = CURRENT_DATE\(\)/);
  assert.doesNotMatch(query, /latest\.end_date <= CURRENT_DATE\(\)/);
});