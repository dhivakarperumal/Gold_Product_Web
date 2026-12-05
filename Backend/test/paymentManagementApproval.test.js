const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const paymentManagementModule = require('../src/modules/paymentManagementModule');
const paymentManagementController = require('../src/controllers/paymentManagementController');

test('payment approval updates gold-shop audit with user_id and keeps numeric audit IDs elsewhere', async (context) => {
  const originalGetConnection = pool.getConnection;
  const statements = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values) => {
      if (sql.includes('SELECT id, gold_shop_id, subscription_id, amount, payment_status')) {
        return [[{
          id: 21,
          gold_shop_id: 7,
          subscription_id: 31,
          amount: 1500,
          payment_status: 'pending',
          transaction_id: 'PENDING',
          payment_method: 'Bank Transfer'
        }]];
      }
      if (sql.includes('SELECT id, gold_shop_id, subscription_status, payment_status')) {
        return [[{ id: 31, gold_shop_id: 7, subscription_status: 'pending', payment_status: 'pending' }]];
      }
      statements.push({ sql, values });
      return [{ affectedRows: 1 }];
    }
  };
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await paymentManagementModule.approvePayment(
    21,
    { transactionId: 'BANK-REF-21' },
    5,
    'admin-user-uuid'
  );

  const paymentUpdate = statements.find(({ sql }) => sql.includes('UPDATE payments'));
  const subscriptionUpdate = statements.find(({ sql }) => sql.includes('UPDATE subscriptions'));
  const shopUpdate = statements.find(({ sql }) => sql.includes('UPDATE gold_shops'));
  const activityInsert = statements.find(({ sql }) => sql.includes('INSERT INTO gold_shop_activity_logs'));
  assert.equal(paymentUpdate.values[4], 5);
  assert.equal(subscriptionUpdate.values[0], 5);
  assert.deepEqual(shopUpdate.values, ['admin-user-uuid', 7]);
  assert.equal(activityInsert.values[1], 5);
  assert.equal(committed, true);
});

test('payment approval controller forwards both admin identifiers', async (context) => {
  const originalApprovePayment = paymentManagementModule.approvePayment;
  let receivedArguments;
  paymentManagementModule.approvePayment = async (...args) => {
    receivedArguments = args;
    return { success: true };
  };
  context.after(() => { paymentManagementModule.approvePayment = originalApprovePayment; });

  const response = {
    json(body) {
      this.body = body;
    },
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    }
  };
  await paymentManagementController.postApprovePayment({
    params: { id: '21' },
    body: { transactionId: 'BANK-REF-21' },
    adminUser: { id: 5, user_id: 'admin-user-uuid' }
  }, response);

  assert.deepEqual(receivedArguments, [
    21,
    { transactionId: 'BANK-REF-21' },
    5,
    'admin-user-uuid'
  ]);
  assert.equal(response.body.success, true);
});
