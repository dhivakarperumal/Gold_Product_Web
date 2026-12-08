const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const codeGenerationModule = require('../src/modules/codeGenerationModule');

test('metal creation stores and returns the generated metal code', async (context) => {
  const modulePath = require.resolve('../src/modules/metalModule');
  const originalExecute = pool.execute;
  const originalGenerateEntityCode = codeGenerationModule.generateEntityCode;
  const insertedValues = [];

  codeGenerationModule.generateEntityCode = async (type, userId) => {
    assert.equal(type, 'metal');
    assert.equal(userId, 'admin-user-id');
    return 'SR-MET-001';
  };
  delete require.cache[modulePath];
  const { createMetal } = require(modulePath);
  pool.execute = async (query, values) => {
    if (query.startsWith('INSERT INTO metals')) {
      insertedValues.push(values);
      return [{ insertId: 14 }];
    }
    if (query.includes('FROM metals m')) {
      return [[{ id: 14, metal_code: 'SR-MET-001', name: 'Gold' }]];
    }
    throw new Error(`Unexpected query: ${query}`);
  };
  context.after(() => {
    pool.execute = originalExecute;
    codeGenerationModule.generateEntityCode = originalGenerateEntityCode;
    delete require.cache[modulePath];
  });

  const created = await createMetal({
    name: 'Gold',
    purity: '22K',
    purityOptions: [
      { purity: '22K', price: 6500 },
      { purity: '24K', price: 7100 }
    ],
    description: '',
    image: null,
    status: 'Active',
    createdBy: 'admin-user-id',
    updatedBy: 'admin-user-id'
  });

  assert.equal(insertedValues[0][0], 'SR-MET-001');
  assert.deepEqual(JSON.parse(insertedValues[0][3]), [
    { purity: '22K', price: 6500 },
    { purity: '24K', price: 7100 }
  ]);
  assert.equal(created.metal_code, 'SR-MET-001');
});
