const test = require('node:test');
const assert = require('node:assert/strict');
const { postLoan } = require('../src/controllers/loanController');

test('loan creation requires a pledged gold image', async () => {
  const response = {
    statusCode: null,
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

  await postLoan({ body: {} }, response, (error) => {
    throw error;
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'A pledged gold image is required to create a loan');
});
