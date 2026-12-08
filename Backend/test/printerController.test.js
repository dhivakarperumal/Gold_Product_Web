const assert = require('node:assert/strict');
const test = require('node:test');
const { getDefaultPrinter } = require('../src/controllers/printerController');

test('reports when no default printer is configured so callers can use browser printing', () => {
  let response;
  const res = {
    json(payload) {
      response = payload;
      return this;
    }
  };

  getDefaultPrinter({}, res);

  assert.deepEqual(response, {
    configured: false,
    message: 'No default printer is configured; use the browser print dialog.'
  });
});
