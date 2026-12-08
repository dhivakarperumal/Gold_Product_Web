const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getProductNames,
  normalizeProductName,
  postProductName,
  putProductName
} = require('../src/controllers/productNameController');
const { pool } = require('../src/config/db');
const {
  initializeProductNameModule,
  listProductNames,
  updateProductName
} = require('../src/modules/productNameModule');

test('migrates the Tamil product-name column to utf8mb4', async () => {
  const originalQuery = pool.query;
  const statements = [];
  let collation = 'latin1_swedish_ci';
  pool.query = async (query) => {
    statements.push(query);
    if (query === 'SHOW FULL COLUMNS FROM product_names') {
      return [[{ Field: 'name_tamil', Collation: collation }], []];
    }
    if (query === "SHOW INDEX FROM product_names WHERE Key_name = 'uq_product_names_user_tamil'") {
      return [[], []];
    }
    if (query.includes('GROUP BY user_id, name_tamil')) {
      return [[], []];
    }
    if (query.startsWith('ALTER TABLE product_names MODIFY COLUMN name_tamil')) {
      collation = 'utf8mb4_unicode_ci';
    }
    return [{}, []];
  };
  try {
    await initializeProductNameModule();
  } finally {
    pool.query = originalQuery;
  }
  assert.match(statements[0], /name_tamil VARCHAR\(150\) CHARACTER SET utf8mb4/);
  assert.ok(statements.some((query) => query.startsWith('ALTER TABLE product_names MODIFY COLUMN name_tamil')));
  assert.ok(statements.some((query) => query.startsWith(
    'ALTER TABLE product_names ADD UNIQUE KEY uq_product_names_user_tamil'
  )));
  assert.equal(statements.filter((query) => query === 'SHOW FULL COLUMNS FROM product_names').length, 2);
});

test('validates bilingual product names and supported statuses', () => {
  assert.deepEqual(normalizeProductName({
    name_english: '  Gold Necklace  ',
    name_tamil: ' தங்க நெக்லஸ் '
  }), {
    productName: {
      nameEnglish: 'Gold Necklace',
      nameTamil: 'தங்க நெக்லஸ்',
      status: 'Active'
    }
  });
  assert.match(normalizeProductName({ name_english: 'Ring' }).error, /English and Tamil/i);
  assert.match(normalizeProductName({
    name_english: 'Ring',
    name_tamil: 'மோதிரம்',
    status: 'Archived'
  }).error, /status must be Active or Inactive/i);
});

test('lists product names within the authenticated owner scope', async () => {
  const originalExecute = pool.execute;
  pool.execute = async (query, values) => {
    assert.match(query, /WHERE user_id = \?/);
    assert.deepEqual(values, ['shop-owner-1']);
    return [[{ id: 1, name_english: 'Ring', name_tamil: 'மோதிரம்', status: 'Active' }], []];
  };
  try {
    const result = await listProductNames('shop-owner-1');
    assert.equal(result[0].name_english, 'Ring');
  } finally {
    pool.execute = originalExecute;
  }
});

test('does not update product names owned by another user', async () => {
  const originalExecute = pool.execute;
  pool.execute = async (query, values) => {
    assert.match(query, /WHERE id = \? AND user_id = \?/);
    assert.deepEqual(values, ['Ring', 'மோதிரம்', 'Inactive', 1, 'shop-owner-1']);
    return [{ affectedRows: 0 }, []];
  };
  try {
    const result = await updateProductName(1, {
      nameEnglish: 'Ring',
      nameTamil: 'மோதிரம்',
      status: 'Inactive',
      userId: 'shop-owner-1'
    });
    assert.equal(result, null);
  } finally {
    pool.execute = originalExecute;
  }
});

test('creates a bilingual product name for the authenticated shop', async () => {
  const originalExecute = pool.execute;
  let callCount = 0;
  pool.execute = async (query, values) => {
    callCount += 1;
    if (callCount === 1) {
      assert.match(query, /INSERT INTO product_names/);
      assert.deepEqual(values, ['shop-owner-1', 'Gold Necklace', 'தங்க நெக்லஸ்']);
      return [{ insertId: 7 }, []];
    }
    assert.match(query, /WHERE id = \? AND user_id = \?/);
    assert.deepEqual(values, [7, 'shop-owner-1']);
    return [[{
      id: 7,
      name_english: 'Gold Necklace',
      name_tamil: 'தங்க நெக்லஸ்',
      status: 'Active'
    }], []];
  };
  const response = createResponseRecorder();
  try {
    await postProductName({
      body: { name_english: 'Gold Necklace', name_tamil: 'தங்க நெக்லஸ்' },
      adminUser: { user_id: 'shop-owner-1' }
    }, response, assert.fail);
    assert.equal(response.statusCode, 201);
    assert.equal(response.body.id, 7);
    assert.equal(callCount, 2);
  } finally {
    pool.execute = originalExecute;
  }
});

test('reports duplicate English or Tamil names as a conflict', async () => {
  const originalExecute = pool.execute;
  pool.execute = async () => {
    const error = new Error('Duplicate key');
    error.code = 'ER_DUP_ENTRY';
    throw error;
  };
  const response = createResponseRecorder();
  try {
    await postProductName({
      body: { name_english: 'Ring', name_tamil: 'மோதிரம்' },
      adminUser: { user_id: 'shop-owner-1' }
    }, response, assert.fail);
    assert.equal(response.statusCode, 409);
    assert.match(response.body.message, /English or Tamil/);
  } finally {
    pool.execute = originalExecute;
  }
});

function createResponseRecorder() {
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

test('rejects invalid name updates before touching storage', async () => {
  const response = createResponseRecorder();
  let nextCalled = false;
  await putProductName({
    params: { id: '1' },
    body: { name_english: 'Ring', name_tamil: '', status: 'Active' },
    adminUser: { user_id: 'shop-owner-1' }
  }, response, () => { nextCalled = true; });
  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /English and Tamil/i);
  assert.equal(nextCalled, false);
});

test('returns only the authenticated owner product names from the list handler', async () => {
  const originalExecute = pool.execute;
  pool.execute = async (_query, values) => {
    assert.deepEqual(values, ['shop-owner-2']);
    return [[{ id: 2, name_english: 'Bangle', name_tamil: 'வளையல்', status: 'Active' }], []];
  };
  const response = createResponseRecorder();
  try {
    await getProductNames({ adminUser: { user_id: 'shop-owner-2' } }, response, assert.fail);
    assert.equal(response.body[0].name_english, 'Bangle');
  } finally {
    pool.execute = originalExecute;
  }
});
