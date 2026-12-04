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

test('trial shop filtering applies to payment counts and rows using the current latest trial', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'trial' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.match(sql, /latest\.trial_days > 0/);
    assert.match(sql, /latest\.trial_start_date <= CURRENT_DATE\(\)/);
    assert.match(sql, /latest\.trial_end_date >= CURRENT_DATE\(\)/);
  }
});

test('expired shop filtering applies to payment counts and rows using the latest subscription', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'expired' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.match(sql, /latest\.subscription_status = 'expired'/);
    assert.match(sql, /latest\.end_date <= CURRENT_DATE\(\)/);
  }
});

test('today-expired shop filtering only includes latest subscriptions ending today', async (context) => {
  const queries = await capturePaymentQueries(context, { shopType: 'today-expired' });

  assert.equal(queries.length, 2);
  for (const { sql } of queries) {
    assert.match(sql, /latest\.end_date = CURRENT_DATE\(\)/);
    assert.doesNotMatch(sql, /latest\.end_date <= CURRENT_DATE\(\)/);
  }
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

  assert.match(query, /latest\.subscription_status = 'expired'/);
  assert.match(query, /latest\.end_date <= CURRENT_DATE\(\)/);
});

test('today-expired overview only includes shops whose latest subscription ends today', async (context) => {
  const query = await captureOverviewQuery(context, 'today-expired');

  assert.match(query, /latest\.end_date = CURRENT_DATE\(\)/);
  assert.doesNotMatch(query, /latest\.end_date <= CURRENT_DATE\(\)/);
});