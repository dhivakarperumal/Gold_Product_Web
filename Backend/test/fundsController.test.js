const assert = require('node:assert/strict');
const test = require('node:test');
const fundsModule = require('../src/modules/fundsModule');

const originalCreateFundTransaction = fundsModule.createFundTransaction;
let capturedEntry;
fundsModule.createFundTransaction = async (entry) => {
  capturedEntry = entry;
  return { id: 1, ...entry };
};

const { postTransaction } = require('../src/controllers/fundsController');

function createResponse() {
  return {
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
}

function createRequest(description) {
  const body = {
    transaction_type: 'FUND_ADDED',
    transaction_date: '2026-12-17T12:00',
    amount: '500000',
    payment_method: 'Cash',
    related_reference: '',
    idempotency_key: 'fund-entry-description-test'
  };
  if (description !== undefined) body.description = description;
  return {
    body,
    adminUser: { user_id: 'admin-user-id', name: 'Admin' }
  };
}

test.after(() => {
  fundsModule.createFundTransaction = originalCreateFundTransaction;
});

test('creates a fund entry when description is omitted or blank', async () => {
  for (const description of [undefined, '   ']) {
    capturedEntry = null;
    const res = createResponse();
    await postTransaction(createRequest(description), res, assert.ifError);

    assert.equal(res.statusCode, 201);
    assert.equal(capturedEntry.description, '');
  }
});

test('rejects descriptions that exceed the field limit', async () => {
  capturedEntry = null;
  const res = createResponse();
  await postTransaction(createRequest('x'.repeat(2001)), res, assert.ifError);

  assert.equal(res.statusCode, 400);
  assert.equal(capturedEntry, null);
});
