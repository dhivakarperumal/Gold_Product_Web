const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { pool } = require('../src/config/db');
const { insertUser } = require('../src/modules/authModule');
const {
  createLoanCustomer,
  canAccessLoanCustomerPhoto,
  deleteLoanCustomer,
  getLoanCustomerById,
  getLoanCustomerDocumentById,
  getLoanCustomerDocumentByRef,
  linkExistingLoanCustomer,
  resolveBillingCustomerProfile,
  listLoanCustomerDocumentNumbers,
  listLoanCustomerDocuments,
  listLoanCustomers,
  updateLoanCustomer,
  updateLoanCustomerDocumentNumber
} = require('../src/modules/loanCustomerModule');
const {
  duplicateCustomerAccountMessage,
  normalizeCustomer,
  normalizeCustomerUsername
} = require('../src/controllers/loanCustomerController');
const {
  normalizeLoanCustomerDocumentNumber
} = require('../src/utils/loanCustomerDocumentNumber');

test('normalizes and validates KYC document numbers by document type', () => {
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('aadhaar', ' 1234-5678-9012 '), {
    documentNumber: '123456789012'
  });
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('pan', 'abcde1234f'), {
    documentNumber: 'ABCDE1234F'
  });
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('passport', 'a1234567'), {
    documentNumber: 'A1234567'
  });
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('voter_id', 'abc1234567'), {
    documentNumber: 'ABC1234567'
  });
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('driving_license', 'TN-0123456789'), {
    documentNumber: 'TN-0123456789'
  });
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('ration_card', 'TN/123456'), {
    documentNumber: 'TN/123456'
  });
  assert.deepEqual(normalizeLoanCustomerDocumentNumber('other', 'ID 12345'), {
    documentNumber: 'ID 12345'
  });
  assert.equal(
    normalizeLoanCustomerDocumentNumber('aadhaar', '12345678901').error,
    'Enter a valid Aadhaar Card number (12 digits)'
  );
  assert.equal(
    normalizeLoanCustomerDocumentNumber('pan', 'ABCDE12345').error,
    'Enter a valid PAN Card number (ABCDE1234F)'
  );
  assert.equal(
    normalizeLoanCustomerDocumentNumber('unsupported', 'ABC123').error,
    'Select a supported KYC document type'
  );
});

test('stores a KYC document number even when no files have been uploaded', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (sql, values) => {
    queries.push({ sql, values });
    if (sql.startsWith('INSERT INTO loan_customer_kyc_numbers')) return [{ affectedRows: 1 }, []];
    if (sql.startsWith('UPDATE loan_customer_documents')) return [{ affectedRows: 0 }, []];
    if (sql.includes('SELECT document_type, document_number')) {
      return [[{ document_type: 'aadhaar', document_number: '123456789012' }], []];
    }
    throw new Error(`Unexpected statement: ${sql}`);
  };

  try {
    assert.equal(
      await updateLoanCustomerDocumentNumber(25, 'aadhaar', '123456789012', 7),
      true
    );
    assert.deepEqual(queries[0].values, [25, 7, 'aadhaar', '123456789012']);
    assert.deepEqual(queries[1].values, ['123456789012', 25, 'aadhaar', 7]);
    assert.deepEqual(await listLoanCustomerDocumentNumbers(25, 7), [
      { document_type: 'aadhaar', document_number: '123456789012' }
    ]);
    assert.deepEqual(queries[2].values, [25, 7]);
  } finally {
    pool.execute = originalExecute;
  }
});

function handleCodeGenerationQuery(sql, values, ownerUserId, sequences) {
  const sequenceKey = `${ownerUserId}:${values[1]}`;
  if (sql.includes('SELECT gold_shop.shop_name')) return [[{ shop_name: 'Sri Gold' }], []];
  if (sql.includes('admin_code_settings')) return [[], []];
  if (sql.startsWith('INSERT IGNORE INTO admin_code_sequences')) return [{ affectedRows: 1 }, []];
  if (sql.includes('SELECT next_number FROM admin_code_sequences')) {
    return [[{ next_number: sequences.get(sequenceKey) || 0 }], []];
  }
  if (sql.includes('REGEXP')) return [[{ max_number: 0 }], []];
  if (sql.startsWith('UPDATE admin_code_sequences')) {
    sequences.set(`${values[1]}:${values[2]}`, Number(values[0]));
    return [{ affectedRows: 1 }, []];
  }
  return null;
}

test('describes duplicate customer account fields clearly', () => {
  assert.equal(
    duplicateCustomerAccountMessage(new Error("Duplicate entry '9876543210' for key 'users.phone'")),
    'An account already uses this email or mobile number. Verify the customer identity before registering again.'
  );
  assert.equal(
    duplicateCustomerAccountMessage(new Error("Duplicate entry 'customer@example.com' for key 'users.email'")),
    'An account already uses this email or mobile number. Verify the customer identity before registering again.'
  );
  assert.equal(
    duplicateCustomerAccountMessage(new Error('Duplicate account')),
    'This customer account name, email, or mobile number is already registered.'
  );
  assert.equal(
    duplicateCustomerAccountMessage(new Error("Duplicate entry 'Gold Customer' for key 'users.username'")),
    'Could not create a customer login username. Please try again.'
  );
});

test('stores the creating admin UUID in both customer audit fields', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const adminUserId = '2c9f163f-e700-11f1-8318-51021565bd83';
  let insertedCustomerValues;
  let insertedUserValues;
  let assignedCustomerCode;
  const codeSequences = new Map();

  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      const codeGenerationResult = handleCodeGenerationQuery(sql, values, adminUserId, codeSequences);
      if (codeGenerationResult) return codeGenerationResult;
      if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
        return [[{ user_id: adminUserId, gold_shop_id: 1 }], []];
      }
      if (sql.includes('FROM loan_customers') && sql.includes('FOR UPDATE')) return [[], []];
      if (sql.includes('FROM users') && sql.includes('WHERE username = ?')) return [[], []];
      if (sql.startsWith('INSERT INTO users')) {
        insertedUserValues = values;
        return [{ insertId: 14 }, []];
      }
      if (sql.startsWith('INSERT INTO loan_customers')) {
        insertedCustomerValues = values;
        return [{ insertId: 25 }, []];
      }
      if (sql.startsWith('UPDATE loan_customers SET customer_code')) {
        assignedCustomerCode = values[0];
      }
      return [{ affectedRows: 1 }, []];
    }
  });
  pool.execute = async () => [[{ id: 25, created_by: adminUserId, updated_by: adminUserId }], []];

  try {
    const customer = await createLoanCustomer(
      { full_name: 'Gold Customer', mobile: '9876543210' },
      'Gold Customer',
      'customer-pass-123',
      adminUserId
    );
    assert.equal(insertedCustomerValues[1], adminUserId);
    assert.equal(insertedCustomerValues[2], adminUserId);
    assert.equal(customer.created_by, adminUserId);
    assert.equal(customer.updated_by, adminUserId);
    assert.equal(assignedCustomerCode, 'SR-CUST-001');
    assert.equal(insertedUserValues[3], 'loan-customer-9876543210@customers.invalid');
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('stores a billing customer profile without creating a login account', async () => {
  const originalGetConnection = pool.getConnection;
  const adminUserId = 'shop-admin-id';
  const queries = [];
  const codeSequences = new Map();
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      queries.push({ sql, values });
      if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
        return [[{ user_id: adminUserId, gold_shop_id: 3 }], []];
      }
      if (sql.includes('FROM loan_customers') && sql.includes('FOR UPDATE')) return [[], []];
      if (sql.includes('FROM users') && sql.includes('REGEXP_REPLACE')) return [[], []];
      const codeGenerationResult = handleCodeGenerationQuery(sql, values, adminUserId, codeSequences);
      if (codeGenerationResult) return codeGenerationResult;
      if (sql.startsWith('INSERT INTO loan_customers')) return [{ insertId: 31 }, []];
      return [{ affectedRows: 1 }, []];
    }
  });

  try {
    const result = await resolveBillingCustomerProfile({
      full_name: 'Billing Customer',
      mobile: '9876543210',
      alternate_mobile: '9876543211',
      email: 'customer@example.com',
      address: 'Tirupattur'
    }, adminUserId);

    assert.equal(result.created, true);
    assert.equal(result.customer.id, 31);
    assert.equal(result.customer.created_by, adminUserId);
    const insertQuery = queries.find(({ sql }) => sql.startsWith('INSERT INTO loan_customers'));
    assert.ok(insertQuery);
    assert.match(insertQuery.sql, /alternate_mobile/);
    assert.equal(insertQuery.values[6], '9876543211');
    assert.equal(result.customer.alternate_mobile, '9876543211');
    assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO customer_shops')));
    assert.ok(!queries.some(({ sql }) => sql.startsWith('INSERT INTO users')));
  } finally {
    pool.getConnection = originalGetConnection;
  }
});

test('links a billing profile to a matching shop account and uses its saved details', async () => {
  const originalGetConnection = pool.getConnection;
  const adminUserId = 'shop-admin-id';
  const profileValues = [];
  const codeSequences = new Map();
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
        return [[{ user_id: adminUserId, gold_shop_id: 3 }], []];
      }
      if (sql.includes('FROM users') && sql.includes('REGEXP_REPLACE')) {
        return [[{
          id: 45,
          name: 'Saved Customer',
          phone: '9876543210',
          email: 'saved@example.com',
          address: 'Saved address'
        }], []];
      }
      if (sql.includes('SELECT id FROM loan_customers WHERE user_id')) return [[], []];
      if (sql.includes('FROM loan_customers') && sql.includes('FOR UPDATE')) return [[], []];
      const codeGenerationResult = handleCodeGenerationQuery(sql, values, adminUserId, codeSequences);
      if (codeGenerationResult) return codeGenerationResult;
      if (sql.startsWith('INSERT INTO loan_customers')) {
        profileValues.push(...values);
        return [{ insertId: 32 }, []];
      }
      return [{ affectedRows: 1 }, []];
    }
  });

  try {
    const result = await resolveBillingCustomerProfile({
      full_name: 'Entered Name',
      mobile: '9876543210',
      email: '',
      address: ''
    }, adminUserId);

    assert.equal(result.customer.user_id, 45);
    assert.equal(result.customer.full_name, 'Saved Customer');
    assert.equal(result.customer.email, 'saved@example.com');
    assert.equal(result.customer.address, 'Saved address');
    assert.equal(profileValues[1], 45);
    assert.equal(profileValues[4], 'Saved Customer');
    assert.equal(profileValues[5], '9876543210');
  } finally {
    pool.getConnection = originalGetConnection;
  }
});

test('creates a customer when another account already uses the same full name', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let insertedUserValues;
  let insertedCustomerValues;
  const codeSequences = new Map();

  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      const codeGenerationResult = handleCodeGenerationQuery(sql, values, 'admin-one', codeSequences);
      if (codeGenerationResult) return codeGenerationResult;
      if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
        return [[{ user_id: 'admin-one', gold_shop_id: 1 }], []];
      }
      if (sql.includes('FROM loan_customers') && sql.includes('FOR UPDATE')) return [[], []];
      if (sql.includes('FROM users') && sql.includes('WHERE username = ?')) {
        return [[{ id: 14, username: 'Gold Customer', email: 'other@example.com', phone: '1234567890' }], []];
      }
      if (sql.startsWith('INSERT INTO users')) {
        insertedUserValues = values;
        return [{ insertId: 15 }, []];
      }
      if (sql.includes('SELECT COALESCE(MAX(')) return [[{ max_code: 0 }], []];
      if (sql.startsWith('INSERT INTO loan_customers')) {
        insertedCustomerValues = values;
        return [{ insertId: 26 }, []];
      }
      return [{ affectedRows: 1 }, []];
    }
  });
  pool.execute = async () => [[{ id: 26, full_name: 'Gold Customer' }], []];

  try {
    const customer = await createLoanCustomer(
      { full_name: 'Gold Customer', mobile: '9876543211' },
      'Gold Customer',
      'customer-pass-123',
      'admin-one'
    );

    assert.equal(customer.full_name, 'Gold Customer');
    assert.notEqual(insertedUserValues[1], 'Gold Customer');
    assert.match(insertedUserValues[1], /^customer-[0-9a-f-]{36}$/);
    assert.equal(insertedCustomerValues[3], 'Gold Customer');
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('numbers customer codes independently for each admin', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const codeSequences = new Map();
  const assignedCodes = [];
  let nextCustomerId = 1;

  pool.getConnection = async () => {
    let ownerUserId;
    return {
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async execute(sql, values) {
        const codeGenerationResult = handleCodeGenerationQuery(sql, values, ownerUserId, codeSequences);
        if (codeGenerationResult) return codeGenerationResult;
        if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
          ownerUserId = values[0];
          return [[{ user_id: ownerUserId, gold_shop_id: ownerUserId === 'admin-one' ? 1 : 2 }], []];
        }
        if (sql.includes('FROM loan_customers') && sql.includes('FOR UPDATE')) return [[], []];
        if (sql.includes('FROM users') && sql.includes('WHERE username = ?')) return [[], []];
        if (sql.startsWith('INSERT INTO users')) return [{ insertId: 100 }, []];
        if (sql.startsWith('INSERT INTO loan_customers')) {
          return [{ insertId: nextCustomerId++ }, []];
        }
        if (sql.startsWith('UPDATE loan_customers SET customer_code')) {
          const code = values[0];
          assignedCodes.push({ ownerUserId, code });
        }
        return [{ affectedRows: 1 }, []];
      }
    };
  };
  pool.execute = async () => [[{}], []];

  try {
    const customer = { full_name: 'Gold Customer', mobile: '9876543210' };
    await createLoanCustomer(customer, 'Customer One', 'customer-pass-123', 'admin-one');
    await createLoanCustomer(customer, 'Customer Two', 'customer-pass-123', 'admin-two');
    await createLoanCustomer(customer, 'Customer Three', 'customer-pass-123', 'admin-one');

    assert.deepEqual(assignedCodes, [
      { ownerUserId: 'admin-one', code: 'SR-CUST-001' },
      { ownerUserId: 'admin-two', code: 'SR-CUST-001' },
      { ownerUserId: 'admin-one', code: 'SR-CUST-002' }
    ]);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('scopes loan customer reads and mutations to the creating admin', async () => {
  const originalExecute = pool.execute;
  const adminUserId = '2c9f163f-e700-11f1-8318-51021565bd83';
  const calls = [];
  pool.execute = async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes('COALESCE(canonical_customer_id, id)')) return [[{ id: 25 }], []];
    if (sql.includes('SELECT')) return [[], []];
    return [{ affectedRows: 1 }, []];
  };

  try {
    await listLoanCustomers('', {}, adminUserId);
    assert.match(calls[0].sql, /customer_shops/);
    assert.deepEqual(calls[0].values.slice(-2), [adminUserId, adminUserId]);

    await getLoanCustomerById(25, adminUserId);
    assert.match(calls[1].sql, /WHERE id = COALESCE/);
    assert.deepEqual(calls[1].values, [25, 25, adminUserId, adminUserId]);

    await updateLoanCustomer(25, { full_name: 'Updated Customer' }, adminUserId, adminUserId);
    assert.match(calls[3].sql, /updated_by = \?[\s\S]*WHERE id = \? AND \([\s\S]*customer_shops/);
    assert.deepEqual(calls[3].values, ['Updated Customer', adminUserId, 25, adminUserId, adminUserId]);

    await deleteLoanCustomer(25, adminUserId);
    assert.match(calls[6].sql, /SELECT gold_shop_id FROM users/);
    assert.deepEqual(calls[6].values, [adminUserId]);
  } finally {
    pool.execute = originalExecute;
  }
});

test('excludes customers with active loans for the current shop when requested', async () => {
  const originalExecute = pool.execute;
  const calls = [];
  pool.execute = async (sql, values) => {
    calls.push({ sql, values });
    return [[], []];
  };

  try {
    await listLoanCustomers('', {}, 'admin-one', {
      excludeActiveLoans: true,
      ownerShopId: 17
    });

    assert.match(calls[0].sql, /NOT EXISTS\s*\(\s*SELECT 1 FROM loans active_loan/);
    assert.match(calls[0].sql, /active_loan\.loan_status = 'Active'/);
    assert.match(calls[0].sql, /active_loan\.gold_shop_id = \?/);
    assert.deepEqual(calls[0].values.slice(-3), ['admin-one', 'admin-one', 17]);
  } finally {
    pool.execute = originalExecute;
  }
});

test('scopes customer KYC document queries to the linked shop', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    return [[], []];
  };
  context.after(() => { pool.execute = originalExecute; });

  await listLoanCustomerDocuments(25, 7);
  await getLoanCustomerDocumentById(41, 7);
  await getLoanCustomerDocumentByRef('/api/loan-customers/documents/example.pdf', 'admin-seven');
  await canAccessLoanCustomerPhoto('/api/loan-customers/photos/example.webp', 'admin-seven');

  assert.match(statements[0].sql, /customer_id = \? AND shop_id = \?/);
  assert.deepEqual(statements[0].values, [25, 7]);
  assert.match(statements[1].sql, /id = \? AND shop_id = \?/);
  assert.deepEqual(statements[1].values, [41, 7]);
  assert.match(statements[2].sql, /document\.shop_id = \([\s\S]*shop_customer\.status = 'active'/);
  assert.deepEqual(statements[2].values, [
    '/api/loan-customers/documents/example.pdf',
    'admin-seven',
    'admin-seven'
  ]);
  assert.match(statements[3].sql, /customer_shops shop_customer/);
  assert.deepEqual(statements[3].values, [
    '/api/loan-customers/photos/example.webp',
    '/api/loan-customers/photos/example.webp',
    'admin-seven',
    'admin-seven'
  ]);
});

test('links the concurrently-created customer after a duplicate global account insert', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let identityLookups = 0;
  let customerLinkCreated = false;
  const profile = {
    id: 25,
    full_name: 'Dhivakar',
    mobile: '+91 9876543210',
    email: 'legacy@example.com',
    account_email: 'dhiva@example.com',
    account_phone: '9876543210'
  };

  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql) {
      if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
        return [[{ user_id: 'admin-b', gold_shop_id: 2 }], []];
      }
      if (sql.includes('SELECT gold_shop_id FROM users WHERE user_id = ?')) {
        return [[{ gold_shop_id: 2 }], []];
      }
      if (sql.includes('FROM loan_customers') && sql.includes('canonical_customer_id IS NULL')) {
        identityLookups += 1;
        return [identityLookups === 1 ? [] : [profile], []];
      }
      if (sql.includes('FROM users') && sql.includes('WHERE username = ?')) return [[], []];
      if (sql.startsWith('INSERT INTO users')) {
        const error = new Error("Duplicate entry 'dhiva@example.com' for key 'users.email'");
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      if (sql.includes('INSERT INTO customer_shops')) {
        customerLinkCreated = true;
        return [{ affectedRows: 1 }, []];
      }
      throw new Error(`Unexpected statement: ${sql}`);
    }
  });
  pool.execute = async (sql) => {
    if (sql.includes('FROM loan_customers') && sql.includes('WHERE id = COALESCE')) return [[profile], []];
    throw new Error(`Unexpected pool statement: ${sql}`);
  };
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  const customer = await createLoanCustomer(
    {
      full_name: 'Dhiva',
      mobile: '9876543210',
      email: 'dhiva@example.com',
      gender: 'Female'
    },
    'Dhiva',
    'customer-pass-123',
    'admin-b'
  );

  assert.equal(customer.linked_existing, true);
  assert.equal(customer.id, profile.id);
  assert.equal(customerLinkCreated, true);
  assert.equal(identityLookups, 2);
});

test('links one customer identity to Shops A-D without creating duplicate login accounts', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const shopByAdmin = new Map([
    ['admin-a', 1],
    ['admin-b', 2],
    ['admin-c', 3],
    ['admin-d', 4]
  ]);
  const customers = [];
  const users = [];
  const links = new Set();
  const loans = [];
  const documents = [];
  const codeSequences = new Map();
  let nextCustomerId = 1;
  let nextUserId = 1;

  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values = []) {
      const codeGenerationResult = handleCodeGenerationQuery(sql, values, values[0], codeSequences);
      if (codeGenerationResult) return codeGenerationResult;
      if (sql.includes('SELECT user_id, gold_shop_id FROM users')) {
        return [[{ user_id: values[0], gold_shop_id: shopByAdmin.get(values[0]) }], []];
      }
      if (sql.includes('SELECT gold_shop_id FROM users WHERE user_id = ?')) {
        return [[{ gold_shop_id: shopByAdmin.get(values[0]) }], []];
      }
      if (sql.includes('FROM loan_customers WHERE id = ? FOR UPDATE')) {
        const customer = customers.find((item) => item.id === Number(values[0]));
        return [customer ? [customer] : [], []];
      }
      if (sql.includes('FROM loan_customers') && sql.includes('FOR UPDATE')) {
        const [mobile, email] = values;
        return [customers.filter((customer) => !customer.canonical_customer_id && (
          customer.mobile === mobile || (email && customer.email.toLowerCase() === email)
        )), []];
      }
      if (sql.includes('SELECT id, username, email, phone FROM users')) {
        const [username, email, phone] = values;
        return [users.filter((user) =>
          user.username === username || user.email === email || user.phone === phone
        ), []];
      }
      if (sql.startsWith('INSERT INTO users')) {
        const [userId, username, name, email, phone] = values;
        users.push({ id: nextUserId, user_id: userId, username, name, email, phone });
        return [{ insertId: nextUserId++ }, []];
      }
      if (sql.includes('SELECT COALESCE(MAX(')) return [[{ max_code: 0 }], []];
      if (sql.startsWith('INSERT INTO loan_customers')) {
        const columns = sql.match(/\(([\s\S]*?)\)\s*VALUES/)[1]
          .split(',').map((field) => field.replace(/`/g, '').trim());
        const customer = Object.fromEntries(columns.map((field, index) => [field, values[index]]));
        customer.id = nextCustomerId++;
        customer.customer_code = null;
        customers.push(customer);
        return [{ insertId: customer.id }, []];
      }
      if (sql.startsWith('UPDATE loan_customers SET customer_code')) {
        const customer = customers.find((item) => item.id === Number(values[1]));
        customer.customer_code = values[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('customer_shops') && sql.includes('INSERT')) {
        if (sql.includes('SELECT ?, gold_shop_id, linked_by')) {
          for (const aliasId of values.slice(1).map(Number)) {
            for (const key of Array.from(links)) {
              const [customerId, shopId] = key.split(':').map(Number);
              if (customerId === aliasId) links.add(`${values[0]}:${shopId}`);
            }
          }
          return [{ affectedRows: 1 }, []];
        }
        const key = `${values[0]}:${values[1]}`;
        const alreadyLinked = links.has(key);
        links.add(key);
        return [{ affectedRows: alreadyLinked ? 0 : 1 }, []];
      }
      if (sql.startsWith('UPDATE loans SET customer_id')) {
        for (const loan of loans) {
          if (values.slice(1).map(Number).includes(loan.customer_id)) loan.customer_id = Number(values[0]);
        }
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('UPDATE loan_customer_documents SET customer_id')) {
        for (const document of documents) {
          if (values.slice(1).map(Number).includes(document.customer_id)) document.customer_id = Number(values[0]);
        }
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('UPDATE loan_customers SET canonical_customer_id')) {
        for (const aliasId of values.slice(2).map(Number)) {
          const alias = customers.find((item) => item.id === aliasId);
          alias.canonical_customer_id = Number(values[0]);
        }
        return [{ affectedRows: values.length - 2 }, []];
      }
      throw new Error(`Unexpected statement: ${sql}`);
    }
  });
  pool.execute = async (sql, values = []) => {
    if (sql.includes('FROM loan_customers WHERE id = ?')) {
      const customer = customers.find((item) => item.id === Number(values[0]));
      if (!customer) return [[], []];
      if (values.length > 1) {
        const shopId = shopByAdmin.get(values[values.length - 2]);
        if (!links.has(`${customer.id}:${shopId}`)) return [[], []];
      }
      return [[customer], []];
    }
    throw new Error(`Unexpected pool statement: ${sql}`);
  };

  try {
    const identity = {
      full_name: 'Dhivakar',
      mobile: '9876543210',
      email: 'dhivakar@gmail.com',
      gender: 'Male'
    };
    const firstCustomer = await createLoanCustomer(identity, 'Dhivakar', 'customer-pass-123', 'admin-a');
    assert.equal(firstCustomer.id, 1);
    for (const [id, shopId] of [[2, 2], [3, 3]]) {
      customers.push({
        ...identity,
        id,
        user_id: id + 10,
        created_by: `admin-${String.fromCharCode(95 + shopId)}`,
        canonical_customer_id: null
      });
      links.add(`${id}:${shopId}`);
    }
    loans.push({ id: 101, customer_id: 2 }, { id: 102, customer_id: 3 });
    documents.push({ id: 201, customer_id: 2 }, { id: 202, customer_id: 3 });
    for (const adminId of ['admin-b', 'admin-c', 'admin-d']) {
      const linkedCustomer = await createLoanCustomer(
        identity,
        'Dhivakar',
        'customer-pass-123',
        adminId
      );
      assert.equal(linkedCustomer.linked_existing, true);
      assert.equal(String(linkedCustomer.id), String(firstCustomer.id));
      const result = await linkExistingLoanCustomer(firstCustomer.id, identity, adminId);
      assert.equal(String(result.customer.id), String(firstCustomer.id));
    }
    assert.equal(customers.length, 3);
    assert.equal(users.length, 1);
    assert.deepEqual(Array.from(links).filter((key) => key.startsWith('1:')).sort(), [
      '1:1', '1:2', '1:3', '1:4'
    ]);
    assert.deepEqual(customers.slice(1).map((customer) => customer.canonical_customer_id), [1, 1]);
    assert.deepEqual(loans.map((loan) => loan.customer_id), [1, 1]);
    assert.deepEqual(documents.map((document) => document.customer_id), [1, 1]);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('allows customer email and guarantor address to be omitted', () => {
  const { customer, error } = normalizeCustomer({
    full_name: 'Gold Customer',
    mobile: '+91 6338349343',
    gender: 'Female',
    address: 'Customer address',
    city: 'Chennai',
    district: 'Chennai',
    state: 'Tamil Nadu',
    pincode: '600001',
    guarantor_name: 'Guarantor Name',
    guarantor_mobile: '+91 6338349343',
    guarantor_relationship: 'Parent',
    photo_url: '/api/loan-customers/photos/27d248e2-50a3-4f3b-aba8-6735bafb40a3.jpg'
  });

  assert.equal(error, undefined);
  assert.equal(customer.mobile, '+91 6338349343');
  assert.equal(customer.guarantor_mobile, '+91 6338349343');
  assert.equal(customer.email, null);
  assert.equal(customer.guarantor_address, null);
});

test('identifies which customer phone field is invalid', () => {
  const { error } = normalizeCustomer({
    full_name: 'Gold Customer',
    mobile: '+91 6338349343',
    gender: 'Female',
    address: 'Customer address',
    city: 'Chennai',
    district: 'Chennai',
    state: 'Tamil Nadu',
    pincode: '600001',
    guarantor_name: 'Guarantor Name',
    guarantor_mobile: 'not a number',
    guarantor_relationship: 'Parent',
    photo_url: '/api/loan-customers/photos/27d248e2-50a3-4f3b-aba8-6735bafb40a3.jpg'
  });

  assert.equal(error, 'Enter a valid guarantor mobile number');
});

test('requires only customer name, mobile, and gender', () => {
  const { customer, error } = normalizeCustomer({
    full_name: 'Gold Customer',
    mobile: '9876543210',
    gender: 'Female'
  });

  assert.equal(error, undefined);
  assert.equal(customer.email, null);
  assert.equal(customer.photo_url, null);
  assert.equal(customer.guarantor_photo_url, null);
  assert.equal(customer.gender, 'Female');
  assert.equal(customer.guarantor_name, null);
  assert.deepEqual(normalizeCustomer({ mobile: '9876543210' }).error, 'Customer name and primary mobile are required');
  assert.deepEqual(normalizeCustomer({ full_name: 'Gold Customer', mobile: '9876543210' }).error, 'Gender is required');
});

test('accepts and validates customer and guarantor photo references', () => {
  const photoUrl = '/api/loan-customers/photos/27d248e2-50a3-4f3b-aba8-6735bafb40a3.jpg';
  const guarantorPhotoUrl = '/api/loan-customers/photos/27d248e2-50a3-4f3b-aba8-6735bafb40a3.webp';
  const { customer, error } = normalizeCustomer({
    full_name: 'Gold Customer',
    mobile: '9876543210',
    gender: 'Female',
    photo_url: photoUrl,
    guarantor_photo_url: guarantorPhotoUrl
  });

  assert.equal(error, undefined);
  assert.equal(customer.photo_url, photoUrl);
  assert.equal(customer.guarantor_photo_url, guarantorPhotoUrl);
  assert.equal(
    normalizeCustomer({
      full_name: 'Gold Customer',
      mobile: '9876543210',
      gender: 'Female',
      guarantor_photo_url: '/api/loan-customers/photos/not-a-valid-reference.jpg'
    }).error,
    'Guarantor photo reference is invalid'
  );
});

test('requires a non-empty customer account username', () => {
  assert.deepEqual(normalizeCustomerUsername('  '), { error: 'Username is required' });
  assert.deepEqual(normalizeCustomerUsername(null), { error: 'Username is required' });
});

test('trims customer account usernames and enforces the full-name limit', () => {
  assert.deepEqual(normalizeCustomerUsername('  gold.customer  '), { username: 'gold.customer' });
  assert.deepEqual(normalizeCustomerUsername('u'.repeat(151)), {
    error: 'Username must be 150 characters or fewer'
  });
});

test('uses the customer full name as the login username', () => {
  assert.deepEqual(normalizeCustomerUsername('  Full Name  '), { username: 'Full Name' });
});

test('creates an active customer user with a bcrypt-hashed password', async () => {
  let insertedValues;
  const connection = {
    async execute(_query, values) {
      insertedValues = values;
      return [{ insertId: 14 }];
    }
  };

  const userId = await insertUser(connection, {
    username: 'gold.customer',
    name: 'Gold Customer',
    email: 'customer@example.com',
    phone: '9876543210',
    password: 'customer-pass-123',
    status: 'Active',
    role: 'user'
  });

  assert.equal(userId, 14);
  assert.match(insertedValues[0], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(insertedValues[1], 'gold.customer');
  assert.equal(insertedValues[2], 'Gold Customer');
  assert.equal(insertedValues[3], 'customer@example.com');
  assert.equal(insertedValues[4], '9876543210');
  assert.equal(await bcrypt.compare('customer-pass-123', insertedValues[5]), true);
  assert.equal(insertedValues[6], 'user');
  assert.equal(insertedValues[7], 'active');
});
