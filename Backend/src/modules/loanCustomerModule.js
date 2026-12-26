const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { generateEntityCode } = require('./codeGenerationModule');
const { insertUser } = require('./authModule');
const { addDateRangeCondition } = require('../utils/dateRange');

let legacyShopCustomerTableExists = false;

const CUSTOMER_COLUMNS = `
  id, customer_code, user_id, customer_type, full_name, mobile, alternate_mobile,
  email, date_of_birth, gender, occupation, address, city, district, state, pincode,
  guarantor_name, guarantor_mobile, guarantor_email, guarantor_relationship, guarantor_address,
  guarantor_photo_url, kyc_status, photo_url, notes, created_by, updated_by, created_at, updated_at
`;

async function linkExistingCustomerAccounts() {
  const [customers] = await pool.query(`
    SELECT id, full_name, mobile, email
    FROM loan_customers
    WHERE user_id IS NULL AND email IS NOT NULL AND mobile IS NOT NULL
    ORDER BY id
  `);
  let linkedCount = 0;

  for (const customer of customers) {
    const username = String(customer.full_name || '').trim();
    const email = String(customer.email || '').trim().toLowerCase();
    const phone = String(customer.mobile || '').trim();
    if (!username || username.length > 150 || !email || !phone) {
      console.error(`Could not create a user account for loan customer ${customer.id}: name, email, or mobile is invalid.`);
      continue;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingUsers] = await connection.execute(
        `SELECT id, email, phone
         FROM users
         WHERE email = ? OR phone = ? OR username = ?
         FOR UPDATE`,
        [email, phone, username]
      );
      if (existingUsers.length > 0) {
        const matchingUser = existingUsers.find((user) =>
          String(user.email || '').toLowerCase() === email && String(user.phone || '') === phone
        );
        if (!matchingUser) {
          throw new Error('an account already uses the customer name, email, or mobile');
        }
        await connection.execute(
          'UPDATE loan_customers SET user_id = ? WHERE id = ? AND user_id IS NULL',
          [matchingUser.id, customer.id]
        );
      } else {
        const userId = await insertUser(connection, {
          username,
          name: username,
          email,
          phone,
          password: phone,
          status: 'Active',
          role: 'user'
        });
        await connection.execute(
          'UPDATE loan_customers SET user_id = ? WHERE id = ? AND user_id IS NULL',
          [userId, customer.id]
        );
      }
      await connection.commit();
      linkedCount += 1;
    } catch (error) {
      await connection.rollback();
      console.error(`Could not link a user account to loan customer ${customer.id}: ${error.message}`);
    } finally {
      connection.release();
    }
  }

  if (linkedCount > 0) {
    console.info(`Linked user accounts to ${linkedCount} existing loan customer record(s).`);
  }
}

async function initializeLoanCustomerModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_customers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      canonical_customer_id BIGINT UNSIGNED NULL,
      customer_code VARCHAR(50) NULL UNIQUE,
      user_id INT UNSIGNED NULL UNIQUE,
      created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      customer_type VARCHAR(20) NOT NULL DEFAULT 'Individual',
      full_name VARCHAR(150) NOT NULL,
      mobile VARCHAR(15) NOT NULL,
      alternate_mobile VARCHAR(15) NULL,
      email VARCHAR(254) NULL,
      date_of_birth DATE NULL,
      gender VARCHAR(30) NULL,
      occupation VARCHAR(100) NULL,
      address TEXT NULL,
      city VARCHAR(100) NULL,
      district VARCHAR(100) NULL,
      state VARCHAR(100) NULL,
      pincode VARCHAR(10) NULL,
      guarantor_name VARCHAR(150) NULL,
      guarantor_mobile VARCHAR(15) NULL,
      guarantor_email VARCHAR(254) NULL,
      guarantor_relationship VARCHAR(100) NULL,
      guarantor_address TEXT NULL,
      guarantor_photo_url TEXT NULL,
      kyc_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      photo_url TEXT NULL,
      notes TEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  const [customerColumns] = await pool.query('SHOW COLUMNS FROM loan_customers');
  const customerCodeType = String(customerColumns.find((column) => column.Field === 'customer_code')?.Type || '').toLowerCase();
  const customerCodeLength = Number(customerCodeType.match(/^varchar\((\d+)\)/)?.[1] || 0);
  if (customerCodeLength > 0 && customerCodeLength < 50) {
    await pool.query('ALTER TABLE loan_customers MODIFY COLUMN customer_code VARCHAR(50) NULL');
  }
  const existingCustomerColumns = new Set(customerColumns.map((column) => column.Field));
  if (!existingCustomerColumns.has('canonical_customer_id')) {
    await pool.query('ALTER TABLE loan_customers ADD COLUMN canonical_customer_id BIGINT UNSIGNED NULL AFTER id');
  }
  const [canonicalCustomerForeignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loan_customers'
       AND COLUMN_NAME = 'canonical_customer_id' AND REFERENCED_TABLE_NAME = 'loan_customers'
       AND REFERENCED_COLUMN_NAME = 'id'`
  );
  if (!canonicalCustomerForeignKeys.length) {
    await pool.query(`
      ALTER TABLE loan_customers ADD CONSTRAINT fk_loan_customers_canonical
      FOREIGN KEY (canonical_customer_id) REFERENCES loan_customers(id) ON DELETE RESTRICT
    `);
  }
  const [canonicalCustomerIndexes] = await pool.execute(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loan_customers'
       AND INDEX_NAME = 'idx_loan_customers_canonical'`
  );
  if (!canonicalCustomerIndexes.length) {
    await pool.query('CREATE INDEX idx_loan_customers_canonical ON loan_customers (canonical_customer_id)');
  }
  if (!existingCustomerColumns.has('user_id')) {
    await pool.query('ALTER TABLE loan_customers ADD COLUMN user_id INT UNSIGNED NULL UNIQUE AFTER customer_code');
  }
  if (!existingCustomerColumns.has('created_by')) {
    await pool.query(
      'ALTER TABLE loan_customers ADD COLUMN created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER user_id'
    );
  }
  if (!existingCustomerColumns.has('updated_by')) {
    await pool.query(
      'ALTER TABLE loan_customers ADD COLUMN updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER created_by'
    );
  }
  const customerColumnMigrations = {
    email: 'VARCHAR(254) NULL AFTER alternate_mobile',
    guarantor_name: 'VARCHAR(150) NULL AFTER pincode',
    guarantor_mobile: 'VARCHAR(15) NULL AFTER guarantor_name',
    guarantor_email: 'VARCHAR(254) NULL AFTER guarantor_mobile',
    guarantor_relationship: 'VARCHAR(100) NULL AFTER guarantor_email',
    guarantor_address: 'TEXT NULL AFTER guarantor_relationship',
    guarantor_photo_url: 'TEXT NULL AFTER guarantor_address'
  };
  for (const [column, definition] of Object.entries(customerColumnMigrations)) {
    if (!existingCustomerColumns.has(column)) {
      await pool.query(`ALTER TABLE loan_customers ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  await ensureLoanCustomerCodeUniquePerCreator();
  await ensureLoanCustomerAuditForeignKey('created_by', 'fk_loan_customers_created_by_user_id');
  await ensureLoanCustomerAuditForeignKey('updated_by', 'fk_loan_customers_updated_by_user_id');
  await linkExistingCustomerAccounts();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_customer_documents (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      customer_id BIGINT UNSIGNED NOT NULL,
      shop_id INT UNSIGNED NULL,
      document_type VARCHAR(40) NOT NULL,
      document_side VARCHAR(10) NOT NULL DEFAULT 'front',
      document_number VARCHAR(100) NULL,
      file_ref VARCHAR(120) NOT NULL UNIQUE,
      original_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size INT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_customer_documents_customer
        FOREIGN KEY (customer_id) REFERENCES loan_customers(id) ON DELETE CASCADE,
      CONSTRAINT fk_loan_customer_documents_shop
        FOREIGN KEY (shop_id) REFERENCES gold_shops(id) ON DELETE SET NULL,
      KEY idx_loan_customer_documents_shop (shop_id, customer_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_customer_kyc_numbers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      customer_id BIGINT UNSIGNED NOT NULL,
      shop_id INT UNSIGNED NULL,
      shop_scope_id INT UNSIGNED GENERATED ALWAYS AS (IFNULL(shop_id, 0)) STORED,
      document_type VARCHAR(40) NOT NULL,
      document_number VARCHAR(100) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_loan_customer_kyc_number (customer_id, shop_scope_id, document_type),
      CONSTRAINT fk_loan_customer_kyc_number_customer
        FOREIGN KEY (customer_id) REFERENCES loan_customers(id) ON DELETE CASCADE,
      CONSTRAINT fk_loan_customer_kyc_number_shop
        FOREIGN KEY (shop_id) REFERENCES gold_shops(id) ON DELETE CASCADE
    )
  `);
  const [documentShopColumns] = await pool.query("SHOW COLUMNS FROM loan_customer_documents LIKE 'shop_id'");
  if (!documentShopColumns.length) {
    await pool.query('ALTER TABLE loan_customer_documents ADD COLUMN shop_id INT UNSIGNED NULL AFTER customer_id');
  }
  const [documentShopForeignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loan_customer_documents'
       AND COLUMN_NAME = 'shop_id' AND REFERENCED_TABLE_NAME = 'gold_shops'
       AND REFERENCED_COLUMN_NAME = 'id'`
  );
  if (!documentShopForeignKeys.length) {
    await pool.query(`
      ALTER TABLE loan_customer_documents ADD CONSTRAINT fk_loan_customer_documents_shop
      FOREIGN KEY (shop_id) REFERENCES gold_shops(id) ON DELETE SET NULL
    `);
  }
  const [documentShopIndexes] = await pool.execute(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loan_customer_documents'
       AND INDEX_NAME = 'idx_loan_customer_documents_shop'`
  );
  if (!documentShopIndexes.length) {
    await pool.query('CREATE INDEX idx_loan_customer_documents_shop ON loan_customer_documents (shop_id, customer_id)');
  }
  await pool.query(`
    UPDATE loan_customer_documents document
    JOIN loan_customers customer ON customer.id = document.customer_id
    JOIN users owner ON owner.user_id = customer.created_by
    SET document.shop_id = owner.gold_shop_id
    WHERE document.shop_id IS NULL AND owner.gold_shop_id IS NOT NULL
  `);
  const [documentColumns] = await pool.query("SHOW COLUMNS FROM loan_customer_documents LIKE 'document_side'");
  if (documentColumns.length === 0) {
    await pool.query("ALTER TABLE loan_customer_documents ADD COLUMN document_side VARCHAR(10) NOT NULL DEFAULT 'front' AFTER document_type");
  }
  const [documentNumberColumns] = await pool.query("SHOW COLUMNS FROM loan_customer_documents LIKE 'document_number'");
  if (documentNumberColumns.length === 0) {
    await pool.query("ALTER TABLE loan_customer_documents ADD COLUMN document_number VARCHAR(100) NULL AFTER document_side");
  }
  await pool.query(`
    INSERT IGNORE INTO loan_customer_kyc_numbers (customer_id, shop_id, document_type, document_number)
    SELECT customer_id, shop_id, document_type, MAX(document_number)
    FROM loan_customer_documents
    WHERE document_number IS NOT NULL AND document_number <> ''
    GROUP BY customer_id, shop_id, document_type
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS customer_shops (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      customer_id BIGINT UNSIGNED NOT NULL,
      shop_id INT UNSIGNED NOT NULL,
      status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
      linked_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_customer_shops_customer_shop (customer_id, shop_id),
      KEY idx_customer_shops_shop (shop_id, customer_id),
      CONSTRAINT fk_customer_shops_customer FOREIGN KEY (customer_id)
        REFERENCES loan_customers(id) ON DELETE CASCADE,
      CONSTRAINT fk_customer_shops_shop FOREIGN KEY (shop_id)
        REFERENCES gold_shops(id) ON DELETE CASCADE,
      CONSTRAINT fk_customer_shops_linked_by FOREIGN KEY (linked_by)
        REFERENCES users(user_id) ON DELETE SET NULL
    )
  `);
  const [legacyMappingTable] = await pool.query("SHOW TABLES LIKE 'shop_customers'");
  legacyShopCustomerTableExists = legacyMappingTable.length > 0;
  if (legacyMappingTable.length) {
    await pool.query(`
      INSERT IGNORE INTO customer_shops (customer_id, shop_id, linked_by)
      SELECT customer_id, gold_shop_id, linked_by FROM shop_customers
    `);
  }
  await pool.query(`
    INSERT IGNORE INTO customer_shops (customer_id, shop_id, linked_by)
    SELECT customer.id, owner.gold_shop_id, customer.created_by
    FROM loan_customers customer
    JOIN users owner ON owner.user_id = customer.created_by
    WHERE owner.gold_shop_id IS NOT NULL
  `);
}

async function ensureLoanCustomerAuditForeignKey(column, constraintName) {
  const [orphanedUsers] = await pool.execute(
    `SELECT customer.id FROM loan_customers customer
     LEFT JOIN users audit_user ON audit_user.user_id = customer.\`${column}\`
     WHERE customer.\`${column}\` IS NOT NULL AND audit_user.user_id IS NULL
     LIMIT 1`
  );
  if (orphanedUsers.length) {
    throw new Error(`Cannot link loan_customers.${column} for customer ${orphanedUsers[0].id}: the user_id does not exist`);
  }
  const [foreignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loan_customers'
       AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'
       AND REFERENCED_COLUMN_NAME = 'user_id'`,
    [column]
  );
  if (!foreignKeys.length) {
    await pool.query(
      `ALTER TABLE loan_customers ADD CONSTRAINT \`${constraintName}\`
       FOREIGN KEY (\`${column}\`) REFERENCES users(user_id) ON DELETE SET NULL`
    );
  }
}

async function ensureLoanCustomerCodeUniquePerCreator() {
  const [indexRows] = await pool.execute(
    `SELECT INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, NON_UNIQUE
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loan_customers'
     ORDER BY INDEX_NAME, SEQ_IN_INDEX`
  );
  const indexes = new Map();
  for (const row of indexRows) {
    if (!indexes.has(row.INDEX_NAME)) {
      indexes.set(row.INDEX_NAME, { nonUnique: Number(row.NON_UNIQUE), columns: [] });
    }
    indexes.get(row.INDEX_NAME).columns.push(row.COLUMN_NAME);
  }

  for (const [name, index] of indexes) {
    if (index.nonUnique === 0 && index.columns.length === 1 && index.columns[0] === 'customer_code') {
      const escapedName = String(name).replace(/`/g, '``');
      await pool.query(`ALTER TABLE loan_customers DROP INDEX \`${escapedName}\``);
    }
  }

  const hasCreatorCodeUniqueKey = Array.from(indexes.values()).some((index) =>
    index.nonUnique === 0
      && index.columns.length === 2
      && index.columns[0] === 'created_by'
      && index.columns[1] === 'customer_code'
  );
  if (!hasCreatorCodeUniqueKey) {
    const [customers] = await pool.execute(
      'SELECT id, created_by FROM loan_customers ORDER BY created_by, created_at, id'
    );
    const nextCodeByCreator = new Map();
    for (const customer of customers) {
      const creator = customer.created_by === null ? null : String(customer.created_by);
      const nextCode = (nextCodeByCreator.get(creator) || 0) + 1;
      nextCodeByCreator.set(creator, nextCode);
      await pool.execute(
        'UPDATE loan_customers SET customer_code = ? WHERE id = ?',
        [`CUS-${String(nextCode).padStart(6, '0')}`, customer.id]
      );
    }
    await pool.query(
      'ALTER TABLE loan_customers ADD UNIQUE KEY uq_loan_customers_creator_code (created_by, customer_code)'
    );
  }
}

async function listLoanCustomers(search = '', dateRange = {}, createdByUserId, {
  excludeLoanHistory = false,
  excludeActiveLoans = false,
  ownerShopId
} = {}) {
  const term = `%${search}%`;
  const conditions = ['canonical_customer_id IS NULL',
    `(? = '' OR CAST(id AS CHAR) LIKE ? OR customer_code LIKE ? OR full_name LIKE ? OR mobile LIKE ?
       OR alternate_mobile LIKE ? OR email LIKE ? OR city LIKE ? OR district LIKE ?)`];
  const values = [search, term, term, term, term, term, term, term, term];
  if (excludeLoanHistory) {
    conditions.push(`NOT EXISTS (
      SELECT 1
      FROM loans existing_loan
      JOIN loan_customers existing_customer ON existing_customer.id = existing_loan.customer_id
      WHERE COALESCE(existing_customer.canonical_customer_id, existing_customer.id)
        = COALESCE(loan_customers.canonical_customer_id, loan_customers.id)
    )`);
  }
  if (createdByUserId) {
    conditions.push(`(
      created_by = ?
      OR EXISTS (
        SELECT 1 FROM customer_shops shop_customer
        JOIN users shop_owner ON shop_owner.gold_shop_id = shop_customer.shop_id
        WHERE shop_customer.customer_id = loan_customers.id
          AND shop_owner.user_id = ? AND shop_customer.status = 'active'
      )
    )`);
    values.push(createdByUserId, createdByUserId);
  }
  if (excludeActiveLoans) {
    const loanOwnerCondition = ownerShopId ? ' AND active_loan.gold_shop_id = ?' : '';
    conditions.push(`NOT EXISTS (
      SELECT 1 FROM loans active_loan
      WHERE active_loan.customer_id = loan_customers.id
        AND active_loan.loan_status = 'Active'${loanOwnerCondition}
    )`);
    if (ownerShopId) values.push(ownerShopId);
  }
  addDateRangeCondition(conditions, values, 'created_at', dateRange);
  const [rows] = await pool.execute(
    `SELECT ${CUSTOMER_COLUMNS}
     FROM loan_customers
     WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC, id DESC`,
    values
  );
  return rows;
}

async function getLoanCustomerById(id, createdByUserId) {
  const ownerCondition = createdByUserId
    ? ` AND (
        created_by = ?
        OR EXISTS (
          SELECT 1 FROM customer_shops shop_customer
          JOIN users shop_owner ON shop_owner.gold_shop_id = shop_customer.shop_id
          WHERE shop_customer.customer_id = loan_customers.id
            AND shop_owner.user_id = ? AND shop_customer.status = 'active'
        )
      )`
    : '';
  const [rows] = await pool.execute(
    `SELECT ${CUSTOMER_COLUMNS}
     FROM loan_customers
     WHERE id = COALESCE(
       (SELECT canonical_customer_id FROM loan_customers WHERE id = ?),
       ?
     )${ownerCondition}`,
    createdByUserId ? [id, id, createdByUserId, createdByUserId] : [id, id]
  );
  return rows[0] || null;
}

function normalizeCustomerMobile(value) {
  return String(value || '').replace(/\D/g, '');
}

async function findBillingCustomerByMobile(mobile, ownerUserId, executor = pool) {
  const normalizedMobile = normalizeCustomerMobile(mobile);
  if (!normalizedMobile) return null;
  const [owners] = await executor.execute(
    'SELECT user_id, gold_shop_id FROM users WHERE user_id = ?',
    [ownerUserId]
  );
  const owner = owners[0];
  if (!owner?.gold_shop_id) {
    const error = new Error('This admin account is not linked to a gold shop');
    error.code = 'SHOP_NOT_LINKED';
    throw error;
  }
  const [customers] = await executor.execute(
    `SELECT ${CUSTOMER_COLUMNS}
     FROM loan_customers customer
     WHERE customer.canonical_customer_id IS NULL
       AND REGEXP_REPLACE(customer.mobile, '[^0-9]', '') = ?
       AND (
         customer.created_by = ?
         OR EXISTS (
           SELECT 1 FROM customer_shops shop_customer
           WHERE shop_customer.customer_id = customer.id
             AND shop_customer.shop_id = ? AND shop_customer.status = 'active'
         )
       )
     ORDER BY customer.id
     LIMIT 1`,
    [normalizedMobile, ownerUserId, owner.gold_shop_id]
  );
  if (customers[0]) return customers[0];

  const [accounts] = await executor.execute(
    `SELECT account.id, account.name AS full_name, account.phone AS mobile,
       account.email, account.address
     FROM users account
     WHERE account.role = 'user'
       AND REGEXP_REPLACE(account.phone, '[^0-9]', '') = ?
       AND (
         account.created_by = ? OR account.gold_shop_id = ?
         OR EXISTS (
           SELECT 1
           FROM loan_customers customer
           JOIN customer_shops shop_customer ON shop_customer.customer_id = customer.id
           WHERE customer.user_id = account.id
             AND shop_customer.shop_id = ? AND shop_customer.status = 'active'
         )
       )
     ORDER BY account.id
     LIMIT 1`,
    [normalizedMobile, ownerUserId, owner.gold_shop_id, owner.gold_shop_id]
  );
  if (!accounts[0]) return null;
  return { ...accounts[0], customer_account_id: accounts[0].id, id: null };
}

async function resolveBillingCustomerProfile(customer, ownerUserId) {
  const normalizedMobile = normalizeCustomerMobile(customer.mobile);
  const connection = await pool.getConnection();
  let savedCustomer;
  let created = false;
  try {
    await connection.beginTransaction();
    const [owners] = await connection.execute(
      'SELECT user_id, gold_shop_id FROM users WHERE user_id = ? FOR UPDATE',
      [ownerUserId]
    );
    const owner = owners[0];
    if (!owner?.gold_shop_id) {
      const error = new Error('This admin account is not linked to a gold shop');
      error.code = 'SHOP_NOT_LINKED';
      throw error;
    }

    const [existingCustomers] = await connection.execute(
      `SELECT ${CUSTOMER_COLUMNS}
       FROM loan_customers customer
       WHERE customer.canonical_customer_id IS NULL
         AND REGEXP_REPLACE(customer.mobile, '[^0-9]', '') = ?
         AND (
           customer.created_by = ?
           OR EXISTS (
             SELECT 1 FROM customer_shops shop_customer
             WHERE shop_customer.customer_id = customer.id
               AND shop_customer.shop_id = ? AND shop_customer.status = 'active'
           )
         )
       ORDER BY customer.id
       LIMIT 1 FOR UPDATE`,
      [normalizedMobile, ownerUserId, owner.gold_shop_id]
    );
    if (existingCustomers[0]) {
      savedCustomer = existingCustomers[0];
      await connection.execute(
        `INSERT INTO customer_shops (customer_id, shop_id, linked_by)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE status = 'active'`,
        [savedCustomer.id, owner.gold_shop_id, ownerUserId]
      );
    } else {
      const [accounts] = await connection.execute(
        `SELECT id, name, phone, email, address FROM users
         WHERE role = 'user'
           AND REGEXP_REPLACE(phone, '[^0-9]', '') = ?
           AND (
             created_by = ? OR gold_shop_id = ?
             OR EXISTS (
               SELECT 1
               FROM loan_customers customer
               JOIN customer_shops shop_customer ON shop_customer.customer_id = customer.id
               WHERE customer.user_id = users.id
                 AND shop_customer.shop_id = ? AND shop_customer.status = 'active'
             )
           )
         ORDER BY id
         LIMIT 1 FOR UPDATE`,
        [normalizedMobile, ownerUserId, owner.gold_shop_id, owner.gold_shop_id]
      );
      let linkedUserId = accounts[0]?.id || null;
      if (linkedUserId) {
        const [linkedProfiles] = await connection.execute(
          'SELECT id FROM loan_customers WHERE user_id = ? LIMIT 1 FOR UPDATE',
          [linkedUserId]
        );
        if (linkedProfiles.length) {
          const error = new Error('This mobile number is linked to a different customer profile');
          error.code = 'CUSTOMER_CONTACT_CONFLICT';
          throw error;
        }
      }

      const customerCode = await generateEntityCode('customer', ownerUserId, connection);
      const profile = accounts[0] ? {
        full_name: accounts[0].name || customer.full_name,
        mobile: accounts[0].phone || customer.mobile,
        alternate_mobile: customer.alternate_mobile || null,
        email: accounts[0].email || customer.email,
        address: accounts[0].address || customer.address
      } : customer;
      const [result] = await connection.execute(
        `INSERT INTO loan_customers
          (customer_code, user_id, created_by, updated_by, customer_type,
           full_name, mobile, alternate_mobile, email, address)
         VALUES (?, ?, ?, ?, 'Individual', ?, ?, ?, ?, ?)`,
        [
          customerCode,
          linkedUserId,
          ownerUserId,
          ownerUserId,
          profile.full_name,
          profile.mobile,
          profile.alternate_mobile || null,
          profile.email || null,
          profile.address || null
        ]
      );
      await connection.execute(
        `INSERT INTO customer_shops (customer_id, shop_id, linked_by)
         VALUES (?, ?, ?)`,
        [result.insertId, owner.gold_shop_id, ownerUserId]
      );
      savedCustomer = {
        id: result.insertId,
        customer_code: customerCode,
        user_id: linkedUserId,
        created_by: ownerUserId,
        updated_by: ownerUserId,
        customer_type: 'Individual',
        full_name: profile.full_name,
        mobile: profile.mobile,
        alternate_mobile: profile.alternate_mobile || null,
        email: profile.email || null,
        address: profile.address || null
      };
      created = true;
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { customer: savedCustomer, created };
}

function maskCustomerMatch(customer) {
  const mobile = String(customer.mobile || '');
  const email = String(customer.email || '');
  return {
    id: customer.id,
    full_name: customer.full_name,
    mobile: mobile.length > 4 ? `${'*'.repeat(Math.max(0, mobile.length - 4))}${mobile.slice(-4)}` : mobile,
    email: email.includes('@')
      ? `${email[0]}${'*'.repeat(Math.max(1, email.indexOf('@') - 1))}${email.slice(email.indexOf('@'))}`
      : ''
  };
}

async function findCustomerIdentityMatch(connection, customer) {
  const email = String(customer.email || '').trim().toLowerCase();
  const mobile = normalizeCustomerMobile(customer.mobile);
  const [candidates] = await connection.execute(
    `SELECT customer.id, customer.full_name, customer.mobile, customer.email,
       account.email AS account_email, account.phone AS account_phone
     FROM loan_customers customer
     LEFT JOIN users account ON account.id = customer.user_id
     WHERE customer.canonical_customer_id IS NULL
       AND (customer.mobile = ? OR (? <> '' AND LOWER(customer.email) = ?)
         OR (? <> '' AND LOWER(account.email) = ?))
     FOR UPDATE`,
    [customer.mobile, email, email, email, email]
  );
  const match = candidates.find((candidate) =>
    (email
      && String(candidate.account_email || '').trim().toLowerCase() === email
      && normalizeCustomerMobile(candidate.account_phone) === mobile)
    || (
      normalizeCustomerMobile(candidate.mobile) === mobile
      && String(candidate.full_name || '').trim().toLowerCase()
        === String(customer.full_name || '').trim().toLowerCase()
      && (!email || String(candidate.email || '').trim().toLowerCase() === email)
    )
  );
  if (match) return { match, conflict: false };
  return { match: null, conflict: candidates[0] || null };
}

async function searchExistingLoanCustomers({ mobile, email }) {
  const normalizedMobile = normalizeCustomerMobile(mobile);
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedMobile && !normalizedEmail) return [];
  const [rows] = await pool.execute(
    `SELECT id, full_name, mobile, email
     FROM loan_customers
    WHERE canonical_customer_id IS NULL
      AND ((? <> '' AND mobile = ?)
       OR (? <> '' AND LOWER(email) = ?))
     ORDER BY id
     LIMIT 10`,
    [String(mobile || '').trim(), String(mobile || '').trim(), normalizedEmail, normalizedEmail]
  );
  return rows
    .filter((customer) =>
      (normalizedMobile && normalizeCustomerMobile(customer.mobile) === normalizedMobile)
      || (normalizedEmail && String(customer.email || '').trim().toLowerCase() === normalizedEmail)
    )
    .map(maskCustomerMatch);
}

async function linkExistingLoanCustomer(customerId, identity, linkedByUserId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [[shopOwner]] = await connection.execute(
      'SELECT gold_shop_id FROM users WHERE user_id = ? FOR UPDATE',
      [linkedByUserId]
    );
    if (!shopOwner?.gold_shop_id) {
      const error = new Error('This admin account is not linked to a gold shop');
      error.code = 'SHOP_NOT_LINKED';
      throw error;
    }
    const [selectedCustomers] = await connection.execute(
      'SELECT id, full_name, mobile, email, canonical_customer_id FROM loan_customers WHERE id = ? FOR UPDATE',
      [customerId]
    );
    const existing = selectedCustomers[0];
    if (!existing
      || normalizeCustomerMobile(existing.mobile) !== normalizeCustomerMobile(identity.mobile)
      || (identity.email && String(existing.email || '').trim().toLowerCase()
        !== String(identity.email).trim().toLowerCase())
      || String(existing.full_name || '').trim().toLowerCase()
        !== String(identity.full_name || '').trim().toLowerCase()) {
      const error = new Error('Customer contact details do not match the existing profile');
      error.code = 'CUSTOMER_IDENTITY_MISMATCH';
      throw error;
    }
    const identityRows = await connection.execute(
      `SELECT id, full_name, mobile, email
       FROM loan_customers
       WHERE canonical_customer_id IS NULL
         AND (mobile = ? OR (? <> '' AND LOWER(email) = ?))
       ORDER BY id
       FOR UPDATE`,
      [String(identity.mobile).trim(), String(identity.email || '').trim().toLowerCase(),
        String(identity.email || '').trim().toLowerCase()]
    );
    const matchingCustomers = identityRows[0].filter((candidate) =>
      normalizeCustomerMobile(candidate.mobile) === normalizeCustomerMobile(identity.mobile)
      && String(candidate.full_name || '').trim().toLowerCase()
        === String(identity.full_name || '').trim().toLowerCase()
      && (!identity.email || String(candidate.email || '').trim().toLowerCase()
        === String(identity.email).trim().toLowerCase())
    );
    if (!matchingCustomers.length) {
      const error = new Error('No existing customer profile matches all verified details');
      error.code = 'CUSTOMER_IDENTITY_MISMATCH';
      throw error;
    }
    const canonicalCustomer = matchingCustomers[0];
    const duplicateIds = matchingCustomers.slice(1).map((customer) => customer.id);
    if (duplicateIds.length) {
      const placeholders = duplicateIds.map(() => '?').join(', ');
      await connection.execute(
        `INSERT IGNORE INTO customer_shops (customer_id, shop_id, linked_by)
         SELECT ?, shop_id, linked_by FROM customer_shops
         WHERE customer_id IN (${placeholders})`,
        [canonicalCustomer.id, ...duplicateIds]
      );
      await connection.execute(
        `UPDATE loans SET customer_id = ? WHERE customer_id IN (${placeholders})`,
        [canonicalCustomer.id, ...duplicateIds]
      );
      await connection.execute(
        `UPDATE loan_customer_documents SET customer_id = ? WHERE customer_id IN (${placeholders})`,
        [canonicalCustomer.id, ...duplicateIds]
      );
      await connection.execute(
        `UPDATE loan_customers SET canonical_customer_id = ?, updated_by = ?
         WHERE id IN (${placeholders})`,
        [canonicalCustomer.id, linkedByUserId, ...duplicateIds]
      );
    }
    const [result] = await connection.execute(
      `INSERT INTO customer_shops (customer_id, shop_id, linked_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE status = 'active'`,
      [canonicalCustomer.id, shopOwner.gold_shop_id, linkedByUserId]
    );
    await connection.commit();
    return {
      customer: await getLoanCustomerById(canonicalCustomer.id, linkedByUserId),
      already_linked: result.affectedRows === 0
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getCanonicalLoanCustomerId(customerId) {
  const [rows] = await pool.execute(
    'SELECT COALESCE(canonical_customer_id, id) AS id FROM loan_customers WHERE id = ?',
    [customerId]
  );
  return rows[0]?.id || null;
}

async function linkCustomerAfterDuplicateAccount(connection, customer, linkedByUserId) {
  let customerId;
  await connection.beginTransaction();
  try {
    const [owners] = await connection.execute(
      'SELECT gold_shop_id FROM users WHERE user_id = ? FOR UPDATE',
      [linkedByUserId]
    );
    if (!owners[0]?.gold_shop_id) {
      const error = new Error('This admin account is not linked to a gold shop');
      error.code = 'SHOP_NOT_LINKED';
      throw error;
    }

    const identity = await findCustomerIdentityMatch(connection, customer);
    if (!identity.match) {
      await connection.rollback();
      return null;
    }
    customerId = identity.match.id;
    await connection.execute(
      `INSERT INTO customer_shops (customer_id, shop_id, linked_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE status = 'active'`,
      [customerId, owners[0].gold_shop_id, linkedByUserId]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  const existingCustomer = await getLoanCustomerById(customerId, linkedByUserId);
  return { ...existingCustomer, linked_existing: true };
}

async function createLoanCustomer(customer, username, password = customer.mobile, createdByUserId) {
  const connection = await pool.getConnection();
  let id;
  try {
    await connection.beginTransaction();
    const [owners] = await connection.execute(
      'SELECT user_id, gold_shop_id FROM users WHERE user_id = ? FOR UPDATE',
      [createdByUserId]
    );
    if (!owners[0]?.gold_shop_id) {
      const error = new Error('This admin account is not linked to a gold shop');
      error.code = 'SHOP_NOT_LINKED';
      throw error;
    }
    const identity = await findCustomerIdentityMatch(connection, customer);
    if (identity.match) {
      id = identity.match.id;
      await connection.execute(
        `INSERT INTO customer_shops (customer_id, shop_id, linked_by)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE status = 'active'`,
        [id, owners[0].gold_shop_id, createdByUserId]
      );
      await connection.commit();
      const existingCustomer = await getLoanCustomerById(id, createdByUserId);
      return { ...existingCustomer, linked_existing: true };
    }
    if (identity.conflict) {
      const error = new Error('The mobile number or email belongs to a different customer profile');
      error.code = 'CUSTOMER_CONTACT_CONFLICT';
      throw error;
    }
    const [existingUsers] = await connection.execute(
      `SELECT id, username, email, phone FROM users
       WHERE username = ? OR email = ? OR phone = ?
       LIMIT 10 FOR UPDATE`,
      [
        username,
        customer.email?.trim().toLowerCase()
          || `loan-customer-${String(customer.mobile).replace(/\D/g, '')}@customers.invalid`,
        customer.mobile
      ]
    );
    const accountEmail = customer.email?.toLowerCase()
      || `loan-customer-${String(customer.mobile).replace(/\D/g, '')}@customers.invalid`;
    const matchingAccount = existingUsers.find((user) =>
      String(user.email || '').toLowerCase() === accountEmail
      && normalizeCustomerMobile(user.phone) === normalizeCustomerMobile(customer.mobile)
    );
    const emailOrPhoneConflict = existingUsers.find((user) =>
      String(user.email || '').toLowerCase() === accountEmail
      || normalizeCustomerMobile(user.phone) === normalizeCustomerMobile(customer.mobile)
    );
    if (emailOrPhoneConflict && !matchingAccount) {
      const error = new Error('An account already uses this email address or mobile number');
      error.code = String(emailOrPhoneConflict.email || '').toLowerCase() === accountEmail
        ? 'DUPLICATE_EMAIL'
        : 'DUPLICATE_PHONE';
      throw error;
    }
    const accountUsername = existingUsers.some((user) => user.username === username)
      ? `customer-${crypto.randomUUID()}`
      : username;
    if (!matchingAccount && (typeof password !== 'string' || password.length < 8)) {
      const error = new Error('Password must be at least 8 characters');
      error.code = 'INVALID_CUSTOMER_PASSWORD';
      throw error;
    }
    const userId = matchingAccount
      ? matchingAccount.id
      : await insertUser(connection, {
        username: accountUsername,
        name: customer.full_name,
        email: accountEmail,
        phone: customer.mobile,
        password,
        status: 'Active',
        role: 'user',
        createdBy: createdByUserId,
        updatedBy: createdByUserId
      });
    const customerCode = await generateEntityCode('customer', createdByUserId, connection);
    const fields = ['user_id', 'created_by', 'updated_by', ...Object.keys(customer)];
    const [result] = await connection.execute(
      `INSERT INTO loan_customers (${fields.map((field) => `\`${field}\``).join(', ')})
       VALUES (${fields.map(() => '?').join(', ')})`,
      fields.map((field) => {
        if (field === 'user_id') return userId;
        if (field === 'created_by' || field === 'updated_by') return createdByUserId;
        return customer[field];
      })
    );
    id = result.insertId;
    await connection.execute(
      'UPDATE loan_customers SET customer_code = ? WHERE id = ?',
      [customerCode, id]
    );
    await connection.execute(
      `INSERT INTO customer_shops (customer_id, shop_id, linked_by)
       VALUES (?, ?, ?)`,
      [id, owners[0].gold_shop_id, createdByUserId]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      const linkedCustomer = await linkCustomerAfterDuplicateAccount(
        connection,
        customer,
        createdByUserId
      );
      if (linkedCustomer) return linkedCustomer;
    }
    throw error;
  } finally {
    connection.release();
  }
  return getLoanCustomerById(id, createdByUserId);
}

async function updateLoanCustomer(id, customer, updatedByUserId, ownerUserId) {
  const fields = Object.keys(customer);
  const ownerCondition = ownerUserId ? ` AND (
    created_by = ?
    OR EXISTS (
      SELECT 1 FROM customer_shops shop_customer
      JOIN users shop_owner ON shop_owner.gold_shop_id = shop_customer.shop_id
      WHERE shop_customer.customer_id = loan_customers.id
        AND shop_owner.user_id = ? AND shop_customer.status = 'active'
    )
  )` : '';
  const canonicalId = await getCanonicalLoanCustomerId(id);
  if (!canonicalId) return null;
  await pool.execute(
    `UPDATE loan_customers
     SET ${fields.map((field) => `\`${field}\` = ?`).join(', ')}, updated_by = ?
     WHERE id = ?${ownerCondition}`,
    [
      ...fields.map((field) => customer[field]),
      updatedByUserId,
      canonicalId,
      ...(ownerUserId ? [ownerUserId, ownerUserId] : [])
    ]
  );
  return getLoanCustomerById(id, ownerUserId);
}

async function deleteLoanCustomer(id, ownerUserId) {
  const canonicalId = await getCanonicalLoanCustomerId(id);
  if (!canonicalId) return false;
  if (!ownerUserId) {
    const [result] = await pool.execute('DELETE FROM loan_customers WHERE id = ?', [canonicalId]);
    return result.affectedRows > 0;
  }
  const [[owner]] = await pool.execute(
    'SELECT gold_shop_id FROM users WHERE user_id = ?',
    [ownerUserId]
  );
  if (!owner?.gold_shop_id) return false;
  const [[loanCount]] = await pool.execute(
    'SELECT COUNT(*) AS count FROM loans WHERE customer_id = ? AND gold_shop_id = ?',
    [canonicalId, owner.gold_shop_id]
  );
  if (Number(loanCount.count) > 0) {
    const error = new Error('This customer has loan records in this shop and cannot be removed');
    error.code = 'CUSTOMER_HAS_LOANS';
    throw error;
  }
  const [result] = await pool.execute(
    'DELETE FROM customer_shops WHERE customer_id = ? AND shop_id = ?',
    [canonicalId, owner.gold_shop_id]
  );
  if (legacyShopCustomerTableExists) {
    await pool.execute(
      'DELETE FROM shop_customers WHERE customer_id = ? AND gold_shop_id = ?',
      [canonicalId, owner.gold_shop_id]
    );
  }
  if (result.affectedRows > 0) {
    const [[remainingLinks]] = await pool.execute(
      'SELECT COUNT(*) AS count FROM customer_shops WHERE customer_id = ? AND status = \'active\'',
      [canonicalId]
    );
    const [[remainingLoans]] = await pool.execute(
      'SELECT COUNT(*) AS count FROM loans WHERE customer_id = ?',
      [canonicalId]
    );
    if (Number(remainingLinks.count) === 0 && Number(remainingLoans.count) === 0) {
      await pool.execute('DELETE FROM loan_customers WHERE id = ?', [canonicalId]);
    }
  }
  return result.affectedRows > 0;
}

async function listLoanCustomerDocuments(customerId, shopId) {
  const shopCondition = shopId ? ' AND shop_id = ?' : '';
  const [rows] = await pool.execute(
    `SELECT id, customer_id, document_type, document_side, document_number, file_ref, original_name, mime_type, file_size, created_at
     FROM loan_customer_documents WHERE customer_id = ?${shopCondition} ORDER BY created_at DESC, id DESC`,
    shopId ? [customerId, shopId] : [customerId]
  );
  return rows;
}

function getLoanCustomerDocumentShopScope(shopId) {
  if (shopId === undefined || shopId === null) {
    return { shopId: null, condition: '', values: [] };
  }
  const normalizedShopId = Number(shopId);
  if (Number.isInteger(normalizedShopId) && normalizedShopId > 0) {
    return {
      shopId: normalizedShopId,
      condition: ' AND shop_id = ?',
      values: [normalizedShopId]
    };
  }
  return { shopId: null, condition: ' AND shop_id IS NULL', values: [] };
}

async function listLoanCustomerDocumentNumbers(customerId, shopId) {
  const shopScope = getLoanCustomerDocumentShopScope(shopId);
  const [rows] = await pool.execute(
    `SELECT document_type, document_number
     FROM loan_customer_kyc_numbers
     WHERE customer_id = ?${shopScope.condition}
     ORDER BY updated_at DESC, id DESC`,
    [customerId, ...shopScope.values]
  );
  return rows;
}

async function getLoanCustomerDocumentById(id, shopId) {
  const shopCondition = shopId ? ' AND shop_id = ?' : '';
  const [rows] = await pool.execute(
    `SELECT id, customer_id, document_type, document_side, document_number, file_ref, original_name, mime_type, file_size, created_at
     FROM loan_customer_documents WHERE id = ?${shopCondition}`,
    shopId ? [id, shopId] : [id]
  );
  return rows[0] || null;
}

async function getLoanCustomerDocumentByRef(fileRef, ownerUserId) {
  const ownerCondition = ownerUserId ? ` AND document.shop_id = (
    SELECT shop_owner.gold_shop_id FROM users shop_owner WHERE shop_owner.user_id = ?
  ) AND (
    customer.created_by = ?
    OR EXISTS (
      SELECT 1 FROM customer_shops shop_customer
      WHERE shop_customer.customer_id = customer.id
        AND shop_customer.shop_id = document.shop_id
        AND shop_customer.status = 'active'
    )
  )` : '';
  const [rows] = await pool.execute(
    `SELECT document.id, document.customer_id, document.document_type, document.document_side,
       document.document_number,
       document.file_ref, document.original_name, document.mime_type, document.file_size, document.created_at
     FROM loan_customer_documents document
     JOIN loan_customers customer ON customer.id = document.customer_id
     WHERE document.file_ref = ?${ownerCondition}`,
    ownerUserId ? [fileRef, ownerUserId, ownerUserId] : [fileRef]
  );
  return rows[0] || null;
}

async function canAccessLoanCustomerPhoto(reference, ownerUserId) {
  const ownerCondition = ownerUserId ? ` AND (
    customer.created_by = ?
    OR EXISTS (
      SELECT 1 FROM customer_shops shop_customer
      JOIN users shop_owner ON shop_owner.gold_shop_id = shop_customer.shop_id
      WHERE shop_customer.customer_id = customer.id
        AND shop_owner.user_id = ? AND shop_customer.status = 'active'
    )
  )` : '';
  const [rows] = await pool.execute(
    `SELECT customer.id FROM loan_customers customer
     WHERE (customer.photo_url = ? OR customer.guarantor_photo_url = ?)${ownerCondition}
     LIMIT 1`,
    ownerUserId ? [reference, reference, ownerUserId, ownerUserId] : [reference, reference]
  );
  return rows.length > 0;
}

async function addLoanCustomerDocuments(customerId, documents, shopId) {
  const connection = await pool.getConnection();
  const replacedDocuments = [];
  try {
    await connection.beginTransaction();
    for (const document of documents) {
      const [existing] = await connection.execute(
        `SELECT file_ref FROM loan_customer_documents
         WHERE customer_id = ? AND shop_id = ? AND document_type = ? AND document_side = ?`,
        [customerId, shopId, document.document_type, document.document_side]
      );
      replacedDocuments.push(...existing);
      await connection.execute(
        `DELETE FROM loan_customer_documents
         WHERE customer_id = ? AND shop_id = ? AND document_type = ? AND document_side = ?`,
        [customerId, shopId, document.document_type, document.document_side]
      );
      await connection.execute(
        `INSERT INTO loan_customer_documents
          (customer_id, shop_id, document_type, document_side, document_number, file_ref, original_name, mime_type, file_size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          customerId,
          shopId,
          document.document_type,
          document.document_side,
          document.document_number,
          document.file_ref,
          document.original_name, document.mime_type, document.file_size
        ]
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return {
    documents: await listLoanCustomerDocuments(customerId, shopId),
    replacedDocuments
  };
}

async function updateLoanCustomerDocumentNumber(customerId, documentType, documentNumber, shopId) {
  const shopScope = getLoanCustomerDocumentShopScope(shopId);
  await pool.execute(
    `INSERT INTO loan_customer_kyc_numbers (customer_id, shop_id, document_type, document_number)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE document_number = VALUES(document_number)`,
    [customerId, shopScope.shopId, documentType, documentNumber]
  );
  await pool.execute(
    `UPDATE loan_customer_documents
     SET document_number = ?
     WHERE customer_id = ? AND document_type = ?${shopScope.condition}`,
    [documentNumber, customerId, documentType, ...shopScope.values]
  );
  return true;
}

async function deleteLoanCustomerDocument(id, shopId) {
  const shopCondition = shopId ? ' AND shop_id = ?' : '';
  const [result] = await pool.execute(
    `DELETE FROM loan_customer_documents WHERE id = ?${shopCondition}`,
    shopId ? [id, shopId] : [id]
  );
  return result.affectedRows > 0;
}

module.exports = {
  addLoanCustomerDocuments,
  canAccessLoanCustomerPhoto,
  createLoanCustomer,
  deleteLoanCustomer,
  deleteLoanCustomerDocument,
  getLoanCustomerDocumentById,
  getLoanCustomerDocumentByRef,
  getLoanCustomerById,
  findBillingCustomerByMobile,
  initializeLoanCustomerModule,
  linkExistingLoanCustomer,
  listLoanCustomerDocumentNumbers,
  listLoanCustomerDocuments,
  listLoanCustomers,
  searchExistingLoanCustomers,
  resolveBillingCustomerProfile,
  updateLoanCustomer,
  updateLoanCustomerDocumentNumber
};
