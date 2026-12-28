const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { generateEntityCode } = require('./codeGenerationModule');
const { getFundBalance, insertFundRecord } = require('./fundsModule');
const { addDateRangeCondition } = require('../utils/dateRange');

const INTEREST_TYPES = [
  ['simple', 'Simple Interest'],
  ['compound', 'Compound Interest'],
  ['flat', 'Flat Rate Interest'],
  ['reducing_balance', 'Reducing Balance Interest'],
  ['daily', 'Daily Interest'],
  ['monthly', 'Monthly Interest'],
  ['annual', 'Annual Interest'],
  ['fixed', 'Fixed Interest Amount'],
  ['slab_based', 'Slab-Based Interest'],
  ['custom', 'Custom Interest']
];

function isIntegerColumn(type) {
  return /^(?:tinyint|smallint|mediumint|int|bigint)\b/i.test(type || '');
}

async function initializeLoanModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loans (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_number VARCHAR(40) NOT NULL UNIQUE,
      manual_bill_no VARCHAR(100) NULL,
      loan_creation_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
      customer_id BIGINT UNSIGNED NOT NULL,
      gold_shop_id INT UNSIGNED NULL,
      gold_pledge_number VARCHAR(60) NOT NULL,
      jewellery_type VARCHAR(100) NOT NULL,
      metal_type ENUM('Gold', 'Silver', 'Platinum', 'Diamond') NOT NULL DEFAULT 'Gold',
      gold_purity VARCHAR(30) NOT NULL,
      gross_weight DECIMAL(12,3) NOT NULL,
      stone_weight DECIMAL(12,3) NOT NULL DEFAULT 0,
      net_gold_weight DECIMAL(12,3) NOT NULL,
      gold_valuation DECIMAL(14,2) NOT NULL,
      gold_rate_per_gram DECIMAL(14,2) NULL,
      rate_unit ENUM('gram', 'carat') NOT NULL DEFAULT 'gram',
      gold_rate_date DATE NULL,
      principal_amount DECIMAL(14,2) NOT NULL,
      outstanding_principal DECIMAL(14,2) NULL,
      interest_type VARCHAR(30) NOT NULL,
      interest_rate DECIMAL(9,4) NOT NULL DEFAULT 0,
      fixed_interest_amount DECIMAL(14,2) NULL,
      interest_frequency VARCHAR(20) NOT NULL,
      custom_period_days SMALLINT UNSIGNED NULL,
      interest_calculation_start_date DATE NOT NULL,
      compounding_frequency VARCHAR(20) NULL,
      day_count_convention VARCHAR(20) NOT NULL DEFAULT 'actual_365',
      grace_period_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
      waive_first_month_interest TINYINT(1) NOT NULL DEFAULT 0,
      first_month_interest_waiver_applied TINYINT(1) NOT NULL DEFAULT 0,
      late_payment_interest_rate DECIMAL(9,4) NULL,
      interest_free_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
      minimum_interest_amount DECIMAL(14,2) NULL,
      maximum_interest_amount DECIMAL(14,2) NULL,
      processing_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      other_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      loan_date DATE NOT NULL,
      maturity_date DATE NOT NULL,
      payment_frequency VARCHAR(20) NOT NULL,
      loan_status VARCHAR(20) NOT NULL DEFAULT 'Active',
      release_status VARCHAR(30) NOT NULL DEFAULT 'Not Ready',
      gold_released_at DATETIME NULL,
      gold_released_to VARCHAR(150) NULL,
      notes TEXT NULL,
      gold_image_url VARCHAR(255) NULL,
      pledged_products JSON NULL,
      created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_loans_customer FOREIGN KEY (customer_id)
        REFERENCES loan_customers(id) ON DELETE RESTRICT,
      INDEX idx_loans_customer_status (customer_id, loan_status),
      INDEX idx_loans_maturity_status (maturity_date, loan_status),
      UNIQUE KEY uq_loans_creator_request_key (created_by, loan_creation_key),
      UNIQUE KEY uq_loans_gold_pledge_number (gold_pledge_number)
    )
  `);
  const [loanColumns] = await pool.query('SHOW COLUMNS FROM loans');
  const existingColumns = new Set(loanColumns.map((column) => column.Field));
  const auditColumns = [
    ['created_by', 'created_by_legacy_id'],
    ['updated_by', 'updated_by_legacy_id']
  ];
  for (const [column, legacyColumn] of auditColumns) {
    const columnDefinition = loanColumns.find((item) => item.Field === column);
    if (columnDefinition && isIntegerColumn(columnDefinition.Type)) {
      if (existingColumns.has(legacyColumn)) {
        throw new Error(`Cannot migrate loans.${column}: both numeric and legacy audit columns exist`);
      }
      await pool.query(
        `ALTER TABLE loans CHANGE COLUMN \`${column}\` \`${legacyColumn}\` BIGINT UNSIGNED NULL`
      );
      existingColumns.delete(column);
      existingColumns.add(legacyColumn);
    }
    if (!existingColumns.has(column)) {
      await pool.query(
        `ALTER TABLE loans ADD COLUMN \`${column}\` VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL`
      );
      existingColumns.add(column);
    }
    if (existingColumns.has(legacyColumn)) {
      await pool.query(`
        UPDATE loans l
        JOIN users u ON u.id = l.\`${legacyColumn}\`
        SET l.\`${column}\` = u.user_id
        WHERE l.\`${column}\` IS NULL
      `);
    }
  }
  await pool.query(
    'UPDATE loans SET updated_by = created_by WHERE updated_by IS NULL AND created_by IS NOT NULL'
  );
  const loanColumnMigrations = {
    manual_bill_no: 'VARCHAR(100) NULL AFTER loan_number',
    loan_creation_key: 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER manual_bill_no',
    outstanding_principal: 'DECIMAL(14,2) NULL AFTER principal_amount',
    release_status: "VARCHAR(30) NOT NULL DEFAULT 'Not Ready' AFTER loan_status",
    gold_released_at: 'DATETIME NULL AFTER release_status',
    gold_released_to: 'VARCHAR(150) NULL AFTER gold_released_at',
    fixed_interest_amount: 'DECIMAL(14,2) NULL AFTER interest_rate',
    custom_period_days: 'SMALLINT UNSIGNED NULL AFTER interest_frequency',
    waive_first_month_interest: 'TINYINT(1) NOT NULL DEFAULT 0 AFTER grace_period_days',
    first_month_interest_waiver_applied: 'TINYINT(1) NOT NULL DEFAULT 0 AFTER waive_first_month_interest',
    gold_rate_per_gram: 'DECIMAL(14,2) NULL AFTER gold_valuation',
    metal_type: "ENUM('Gold', 'Silver', 'Platinum', 'Diamond') NOT NULL DEFAULT 'Gold' AFTER jewellery_type",
    rate_unit: "ENUM('gram', 'carat') NOT NULL DEFAULT 'gram' AFTER gold_rate_per_gram",
    gold_rate_date: 'DATE NULL AFTER gold_rate_per_gram',
    gold_image_url: 'VARCHAR(255) NULL AFTER notes',
    pledged_products: 'JSON NULL AFTER gold_image_url'
  };
  for (const [column, definition] of Object.entries(loanColumnMigrations)) {
    if (!existingColumns.has(column)) {
      await pool.query(`ALTER TABLE loans ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  if (!existingColumns.has('gold_shop_id')) {
    await pool.query('ALTER TABLE loans ADD COLUMN gold_shop_id INT UNSIGNED NULL AFTER customer_id');
  }
  await pool.query(`
    UPDATE loans loan
    JOIN loan_customers customer ON customer.id = loan.customer_id
    JOIN users shop_owner ON shop_owner.user_id = COALESCE(loan.created_by, customer.created_by)
    SET loan.gold_shop_id = shop_owner.gold_shop_id
    WHERE loan.gold_shop_id IS NULL AND shop_owner.gold_shop_id IS NOT NULL
  `);
  const [orphanedLoanShops] = await pool.query(`
    SELECT loan.id FROM loans loan
    LEFT JOIN gold_shops shop ON shop.id = loan.gold_shop_id
    WHERE loan.gold_shop_id IS NOT NULL AND shop.id IS NULL
    LIMIT 1
  `);
  if (orphanedLoanShops.length) {
    throw new Error(`Cannot link loan ${orphanedLoanShops[0].id}: its gold shop does not exist`);
  }
  const [loanShopForeignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loans'
       AND COLUMN_NAME = 'gold_shop_id' AND REFERENCED_TABLE_NAME = 'gold_shops'
       AND REFERENCED_COLUMN_NAME = 'id'`
  );
  if (!loanShopForeignKeys.length) {
    await pool.query(`
      ALTER TABLE loans ADD CONSTRAINT fk_loans_gold_shop
      FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE RESTRICT
    `);
  }
  const [loanShopIndexes] = await pool.execute(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loans'
       AND INDEX_NAME = 'idx_loans_shop_customer'`
  );
  if (!loanShopIndexes.length) {
    await pool.query('CREATE INDEX idx_loans_shop_customer ON loans (gold_shop_id, customer_id)');
  }
  await pool.query(`
    INSERT IGNORE INTO customer_shops (customer_id, shop_id, linked_by)
    SELECT loan.customer_id, COALESCE(loan.gold_shop_id, shop_owner.gold_shop_id), loan.created_by
    FROM loans loan
    LEFT JOIN users shop_owner ON shop_owner.user_id = loan.created_by
    WHERE COALESCE(loan.gold_shop_id, shop_owner.gold_shop_id) IS NOT NULL
  `);
  await pool.query('UPDATE loans SET outstanding_principal = principal_amount WHERE outstanding_principal IS NULL');
  await ensureLoanNumberUniquePerCreator();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_renewals (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_id BIGINT UNSIGNED NOT NULL,
      renewal_date DATE NOT NULL,
      period_start_date DATE NOT NULL,
      previous_maturity_date DATE NOT NULL,
      new_maturity_date DATE NULL,
      payment_amount DECIMAL(14,2) NOT NULL,
      interest_paid DECIMAL(14,2) NOT NULL,
      late_payment_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      principal_paid DECIMAL(14,2) NOT NULL,
      principal_before DECIMAL(14,2) NOT NULL,
      principal_after DECIMAL(14,2) NOT NULL,
      accrued_interest DECIMAL(14,2) NOT NULL,
      interest_discount DECIMAL(14,2) NOT NULL DEFAULT 0,
      payment_method VARCHAR(40) NULL,
      reference_number VARCHAR(100) NULL,
      idempotency_key VARCHAR(150) NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_renewals_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id) ON DELETE RESTRICT,
      INDEX idx_loan_renewals_loan_date (loan_id, renewal_date, id)
    )
  `);
  const [renewalColumns] = await pool.query('SHOW COLUMNS FROM loan_renewals');
  const existingRenewalColumns = new Set(renewalColumns.map((column) => column.Field));
  const renewalColumnMigrations = {
    late_payment_fee: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER interest_paid',
    interest_discount: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER accrued_interest',
    payment_method: 'VARCHAR(40) NULL AFTER accrued_interest',
    reference_number: 'VARCHAR(100) NULL AFTER payment_method',
    idempotency_key: 'VARCHAR(150) NULL AFTER reference_number'
  };
  for (const [column, definition] of Object.entries(renewalColumnMigrations)) {
    if (!existingRenewalColumns.has(column)) {
      await pool.query(`ALTER TABLE loan_renewals ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_review_actions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_id BIGINT UNSIGNED NOT NULL,
      action_type ENUM('notice_sent', 'suspended', 'reinstated') NOT NULL,
      notice_method VARCHAR(20) NULL,
      customer_message TEXT NULL,
      notes TEXT NOT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_review_actions_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id) ON DELETE RESTRICT,
      INDEX idx_loan_review_actions_loan_date (loan_id, created_at, id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_gold_releases (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_id BIGINT UNSIGNED NOT NULL UNIQUE,
      released_at DATETIME NOT NULL,
      released_to VARCHAR(150) NOT NULL,
      confirmed_customer_signature BOOLEAN NOT NULL,
      signed_document_url VARCHAR(255) NOT NULL,
      notes TEXT NULL,
      released_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_gold_releases_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id) ON DELETE RESTRICT
    )
  `);
  const [releaseColumns] = await pool.query('SHOW COLUMNS FROM loan_gold_releases');
  if (!releaseColumns.some((column) => column.Field === 'signed_document_url')) {
    await pool.query('ALTER TABLE loan_gold_releases ADD COLUMN signed_document_url VARCHAR(255) NULL AFTER confirmed_customer_signature');
  }
  await pool.query(`
    UPDATE loans l
    LEFT JOIN loan_gold_releases r ON r.loan_id = l.id
    SET l.release_status = IF(r.id IS NULL, 'Pending Release', 'Released'),
      l.loan_status = IF(r.id IS NULL, 'Active', 'Completed'),
      l.gold_released_at = r.released_at,
      l.gold_released_to = r.released_to
    WHERE l.outstanding_principal = 0
  `);
  const [pledgeIndex] = await pool.query("SHOW INDEX FROM loans WHERE Key_name = 'uq_loans_gold_pledge_number'");
  if (pledgeIndex.length === 0) {
    const [[{ duplicateCount }]] = await pool.query(`
      SELECT COUNT(*) AS duplicateCount FROM (
        SELECT gold_pledge_number FROM loans
        GROUP BY gold_pledge_number HAVING COUNT(*) > 1
      ) duplicates
    `);
    if (duplicateCount === 0) {
      await pool.query('ALTER TABLE loans ADD UNIQUE KEY uq_loans_gold_pledge_number (gold_pledge_number)');
    } else {
      console.warn('Skipped unique gold pledge number index migration because duplicate existing values need manual review.');
    }
  }
  const [shopManualBillIndex] = await pool.query(
    "SHOW INDEX FROM loans WHERE Key_name = 'uq_loans_shop_manual_bill'"
  );
  if (shopManualBillIndex.length === 0) {
    const [[{ duplicateCount }]] = await pool.query(`
      SELECT COUNT(*) AS duplicateCount FROM (
        SELECT gold_shop_id, manual_bill_no FROM loans
        WHERE gold_shop_id IS NOT NULL AND manual_bill_no IS NOT NULL
        GROUP BY gold_shop_id, manual_bill_no HAVING COUNT(*) > 1
      ) duplicates
    `);
    if (duplicateCount === 0) {
      await pool.query(
        'ALTER TABLE loans ADD UNIQUE KEY uq_loans_shop_manual_bill (gold_shop_id, manual_bill_no)'
      );
    } else {
      console.warn('Skipped unique shop manual bill number index migration because duplicate existing values need manual review.');
    }
  }
  const [creatorManualBillIndex] = await pool.query(
    "SHOW INDEX FROM loans WHERE Key_name = 'uq_loans_creator_manual_bill'"
  );
  if (creatorManualBillIndex.length) {
    await pool.query('ALTER TABLE loans DROP INDEX uq_loans_creator_manual_bill');
  }
  const [creatorRequestKeyIndex] = await pool.query(
    "SHOW INDEX FROM loans WHERE Key_name = 'uq_loans_creator_request_key'"
  );
  if (!creatorRequestKeyIndex.length) {
    await pool.query(
      'ALTER TABLE loans ADD UNIQUE KEY uq_loans_creator_request_key (created_by, loan_creation_key)'
    );
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS interest_types (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      type_key VARCHAR(30) NOT NULL UNIQUE,
      label VARCHAR(80) NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  for (const [typeKey, label] of INTEREST_TYPES) {
    await pool.execute(
      `INSERT INTO interest_types (type_key, label) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE label = VALUES(label)`,
      [typeKey, label]
    );
  }
}

async function ensureLoanNumberUniquePerCreator() {
  const [indexRows] = await pool.execute(
    `SELECT INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, NON_UNIQUE
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loans'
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
    if (index.nonUnique === 0 && index.columns.length === 1 && index.columns[0] === 'loan_number') {
      const escapedName = String(name).replace(/`/g, '``');
      await pool.query(`ALTER TABLE loans DROP INDEX \`${escapedName}\``);
    }
  }

  const hasCreatorNumberUniqueKey = Array.from(indexes.values()).some((index) =>
    index.nonUnique === 0
      && index.columns.length === 2
      && index.columns[0] === 'created_by'
      && index.columns[1] === 'loan_number'
  );
  if (!hasCreatorNumberUniqueKey) {
    const [loans] = await pool.execute(
      `SELECT id, created_by, DATE_FORMAT(loan_date, '%Y%m%d') AS loan_date_key, loan_number
       FROM loans ORDER BY created_by, created_at, id`
    );
    const nextNumberByCreator = new Map();
    for (const loan of loans) {
      const creator = loan.created_by === null ? null : String(loan.created_by);
      const nextNumber = (nextNumberByCreator.get(creator) || 0) + 1;
      nextNumberByCreator.set(creator, nextNumber);
      const loanNumber = `GL-${loan.loan_date_key}-${String(nextNumber).padStart(6, '0')}`;
      await pool.execute(
        'UPDATE funds SET related_reference = ? WHERE related_reference = ?',
        [loanNumber, loan.loan_number]
      );
      await pool.execute(
        'UPDATE loans SET loan_number = ? WHERE id = ?',
        [loanNumber, loan.id]
      );
    }
    await pool.query(
      'ALTER TABLE loans ADD UNIQUE KEY uq_loans_creator_number (created_by, loan_number)'
    );
  }
}

async function listGoldReleaseEligible(ownerShopId) {
  const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
  const values = ownerShopId ? [ownerShopId] : [];
  const [rows] = await pool.execute(`
    SELECT l.*, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
      c.address AS customer_address, c.city AS customer_city, c.district AS customer_district,
      c.state AS customer_state, c.pincode AS customer_pincode
    FROM loans l JOIN loan_customers c ON c.id = l.customer_id
    WHERE l.outstanding_principal = 0 AND l.release_status <> 'Released'${ownerCondition}
    ORDER BY l.updated_at DESC, l.id DESC
  `, values);
  return rows;
}

async function getGoldReleaseDetails(id, ownerShopId) {
  const loan = await getLoanById(id, ownerShopId);
  if (!loan) return null;
  const [releases] = await pool.execute(
    `SELECT id, released_at, released_to, confirmed_customer_signature, signed_document_url, notes, released_by
     FROM loan_gold_releases WHERE loan_id = ?`,
    [id]
  );
  return { loan, release: releases[0] || null };
}

async function releaseGold(
  id, releasedTo, notes, signedDocumentUrl, releasedBy, ownerShopId, updatedByUserId
) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
    const [loans] = await connection.execute(
      `SELECT l.* FROM loans l
       JOIN loan_customers c ON c.id = l.customer_id
       WHERE l.id = ?${ownerCondition} FOR UPDATE`,
      ownerShopId ? [id, ownerShopId] : [id]
    );
    if (!loans.length) {
      const error = new Error('Loan not found');
      error.code = 'LOAN_NOT_FOUND';
      throw error;
    }
    const loan = loans[0];
    if (loan.release_status === 'Released') {
      const error = new Error('Gold has already been released for this loan');
      error.code = 'GOLD_ALREADY_RELEASED';
      throw error;
    }
    if (Number(loan.outstanding_principal ?? loan.principal_amount) !== 0) {
      const error = new Error('The loan must be fully paid before gold can be released');
      error.code = 'LOAN_BALANCE_REMAINING';
      throw error;
    }
    const recipient = String(releasedTo || '').trim();
    if (!recipient || recipient.length > 150) {
      const error = new Error('Enter the name of the person receiving the gold');
      error.code = 'INVALID_RELEASE_RECIPIENT';
      throw error;
    }
    if (!signedDocumentUrl) {
      const error = new Error('Upload the signed gold release document before completing the release');
      error.code = 'SIGNED_RELEASE_DOCUMENT_REQUIRED';
      throw error;
    }
    const [[timeRow]] = await connection.query(
      'SELECT CURRENT_TIMESTAMP() AS released_at'
    );
    await connection.execute(
      `INSERT INTO loan_gold_releases
        (loan_id, released_at, released_to, confirmed_customer_signature, signed_document_url, notes, released_by)
       VALUES (?, ?, ?, TRUE, ?, ?, ?)`,
      [id, timeRow.released_at, recipient, signedDocumentUrl, notes ? String(notes).trim().slice(0, 2000) : null, releasedBy || null]
    );
    await connection.execute(
      `UPDATE loans SET loan_status = 'Completed', release_status = 'Released',
        gold_released_at = ?, gold_released_to = ?, updated_by = ? WHERE id = ?`,
      [timeRow.released_at, recipient, updatedByUserId || null, id]
    );
    const details = await getGoldReleaseDetailsFrom(connection, id, ownerShopId);
    await connection.commit();
    return details;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getGoldReleaseDetailsFrom(connection, id, ownerShopId) {
  const loan = await getLoanByIdFrom(connection, id, ownerShopId);
  if (!loan) return null;
  const [releases] = await connection.execute(
    `SELECT id, released_at, released_to, confirmed_customer_signature, signed_document_url, notes, released_by
     FROM loan_gold_releases WHERE loan_id = ?`,
    [id]
  );
  return { loan, release: releases[0] || null };
}

async function listInterestTypes() {
  const [rows] = await pool.query(
    'SELECT type_key, label, enabled FROM interest_types ORDER BY id'
  );
  return rows;
}

async function setInterestTypeEnabled(typeKey, enabled) {
  const [result] = await pool.execute(
    'UPDATE interest_types SET enabled = ? WHERE type_key = ?',
    [enabled, typeKey]
  );
  return result.affectedRows > 0;
}

async function listLoans(dateRange = {}, ownerShopId) {
  const conditions = [];
  const values = [];
  const shopIdExpression = 'COALESCE(l.gold_shop_id, loan_creator.gold_shop_id, customer_creator.gold_shop_id)';
  addDateRangeCondition(conditions, values, 'l.loan_date', dateRange);
  if (ownerShopId) {
    conditions.push(`${shopIdExpression} = ?`);
    values.push(ownerShopId);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.execute(`
    SELECT l.*, gs.shop_name, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
      c.address AS customer_address, c.city AS customer_city, c.district AS customer_district,
      c.state AS customer_state, c.pincode AS customer_pincode, c.email AS customer_email,
      c.alternate_mobile AS customer_alternate_mobile, c.date_of_birth AS customer_date_of_birth,
      c.gender AS customer_gender, c.occupation AS customer_occupation,
      c.kyc_status AS customer_kyc_status, c.guarantor_name, c.guarantor_mobile,
      c.guarantor_email, c.guarantor_relationship, c.guarantor_address
    FROM loans l JOIN loan_customers c ON c.id = l.customer_id
    LEFT JOIN users loan_creator ON loan_creator.user_id = l.created_by
    LEFT JOIN users customer_creator ON customer_creator.user_id = c.created_by
    LEFT JOIN gold_shops gs ON gs.id = ${shopIdExpression}
    ${where}
    ORDER BY l.created_at DESC, l.id DESC
  `, values);
  return rows;
}

async function canAccessLoanGoldImage(reference, ownerShopId) {
  const conditions = ['l.gold_image_url = ?'];
  const values = [reference];
  if (ownerShopId) {
    conditions.push('l.gold_shop_id = ?');
    values.push(ownerShopId);
  }
  const [rows] = await pool.execute(
    `SELECT l.id FROM loans l
     JOIN loan_customers c ON c.id = l.customer_id
     WHERE ${conditions.join(' AND ')} LIMIT 1`,
    values
  );
  return rows.length > 0;
}

function asDateString(value) {
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value || '').slice(0, 10);
}

function isValidDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function renewalPeriodStartDate(loan, lastRenewalDate) {
  return asDateString(lastRenewalDate)
    || asDateString(loan.loan_date)
    || asDateString(loan.interest_calculation_start_date);
}

function validateLoanPaymentDate(loan, value, periodStartDateOverride) {
  const paymentDate = asDateString(value);
  const loanDate = asDateString(loan.loan_date);
  const periodStartDate = asDateString(periodStartDateOverride)
    || asDateString(loan.interest_calculation_start_date)
    || loanDate;
  const earliestDate = [loanDate, periodStartDate].filter(Boolean).sort().pop();
  if (!isValidDateString(paymentDate) || (earliestDate && paymentDate < earliestDate)) {
    const error = new Error('Payment date cannot be before the loan date or most recent payment date');
    error.code = 'INVALID_LOAN_PAYMENT_DATE';
    throw error;
  }
  return paymentDate;
}

function dateAtUtc(value) {
  const text = asDateString(value);
  const [year, month, day] = text.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function daysBetween(start, end) {
  return Math.max(0, Math.round((dateAtUtc(end) - dateAtUtc(start)) / 86400000));
}

function addDays(value, days) {
  const date = dateAtUtc(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(value, months) {
  const date = dateAtUtc(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

function addLoanTerm(paymentDate, periodStartDate, maturityDate) {
  if (!periodStartDate || !maturityDate || maturityDate <= periodStartDate) return null;
  const start = dateAtUtc(periodStartDate);
  const end = dateAtUtc(maturityDate);
  let fullMonths = (end.getUTCFullYear() - start.getUTCFullYear()) * 12
    + end.getUTCMonth() - start.getUTCMonth();
  while (fullMonths > 0 && addMonths(periodStartDate, fullMonths) > maturityDate) fullMonths -= 1;
  const wholeMonthDate = addMonths(periodStartDate, fullMonths);
  const remainingDays = daysBetween(wholeMonthDate, maturityDate);
  return addDays(addMonths(paymentDate, fullMonths), remainingDays);
}

function isLoanReviewDue(loan, today) {
  const loanDate = asDateString(loan.loan_date);
  const maturityDate = asDateString(loan.maturity_date);
  const todayDate = asDateString(today);
  return Boolean(loanDate && maturityDate)
    && ['Active', 'Suspended'].includes(loan.loan_status)
    && loan.release_status !== 'Released'
    && Number(loan.outstanding_principal ?? loan.principal_amount) > 0
    && maturityDate < todayDate
    && addMonths(loanDate, 15) <= todayDate;
}

function monthPeriodsBetween(start, end) {
  const startDate = dateAtUtc(start);
  const endDate = dateAtUtc(end);
  let fullMonths = (endDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12
    + endDate.getUTCMonth() - startDate.getUTCMonth();
  while (fullMonths > 0 && addMonths(start, fullMonths) > asDateString(end)) fullMonths -= 1;
  const periodStart = addMonths(start, fullMonths);
  const nextPeriod = addMonths(periodStart, 1);
  const partial = daysBetween(periodStart, end) / Math.max(1, daysBetween(periodStart, nextPeriod));
  return fullMonths + partial;
}

function periodsBetween(start, end, frequency, customDays) {
  const days = daysBetween(start, end);
  switch (frequency) {
    case 'daily': return days;
    case 'weekly': return days / 7;
    case 'quarterly': return monthPeriodsBetween(start, end) / 3;
    case 'half_yearly': return monthPeriodsBetween(start, end) / 6;
    case 'yearly':
    case 'annual': return monthPeriodsBetween(start, end) / 12;
    case 'custom_period': return days / Math.max(1, Number(customDays) || 30);
    case 'monthly':
    default: return monthPeriodsBetween(start, end);
  }
}

function calculateRenewalInterest(loan, periodStart, renewalDate, principal, waiveFirstMonth = false) {
  const eligibleStart = addDays(
    periodStart,
    Number(loan.interest_free_days || 0) + Number(loan.grace_period_days || 0)
  );
  const firstChargedDate = waiveFirstMonth ? addMonths(eligibleStart, 1) : eligibleStart;
  const start = firstChargedDate > renewalDate ? renewalDate : firstChargedDate;
  const periods = periodsBetween(start, renewalDate, loan.interest_frequency, loan.custom_period_days);
  const rate = Number(loan.interest_rate || 0) / 100;
  let interest;
  if (loan.interest_type === 'fixed') {
    interest = Number(loan.fixed_interest_amount || 0) * periods;
  } else if (loan.interest_type === 'compound') {
    const compoundPeriods = periodsBetween(
      start,
      renewalDate,
      loan.compounding_frequency || 'monthly',
      loan.custom_period_days
    );
    interest = compoundPeriods > 0
      ? principal * ((1 + (rate * periods / compoundPeriods)) ** compoundPeriods - 1)
      : 0;
  } else {
    interest = principal * rate * periods;
  }
  if (periods > 0 && Number(loan.minimum_interest_amount) > 0) {
    interest = Math.max(interest, Number(loan.minimum_interest_amount));
  }
  if (Number(loan.maximum_interest_amount) > 0) {
    interest = Math.min(interest, Number(loan.maximum_interest_amount));
  }
  return Math.round(interest * 100) / 100;
}

function maturityInterestSnapshot(loan) {
  if (loan.interest_type === 'fixed') return loan.fixed_interest_amount ?? null;
  const periodStart = loan.interest_calculation_start_date || loan.loan_date;
  if (!periodStart || !loan.maturity_date) return null;
  return calculateRenewalInterest(
    loan,
    asDateString(periodStart),
    asDateString(loan.maturity_date),
    Number(loan.principal_amount),
    Boolean(Number(loan.waive_first_month_interest)
      && !Number(loan.first_month_interest_waiver_applied))
  ).toFixed(2);
}

function makeRenewalPreview(loan, renewalDate, periodStartDateOverride) {
  const periodStartDate = renewalPeriodStartDate(loan, periodStartDateOverride);
  renewalDate = validateLoanPaymentDate(loan, renewalDate, periodStartDate);
  const principal = Number(loan.outstanding_principal ?? loan.principal_amount);
  const maturityDate = asDateString(loan.maturity_date);
  const regularInterestEnd = maturityDate && maturityDate < renewalDate ? maturityDate : renewalDate;
  const regularInterest = calculateRenewalInterest(
    loan,
    periodStartDate,
    regularInterestEnd,
    principal,
    Boolean(Number(loan.waive_first_month_interest)
      && !Number(loan.first_month_interest_waiver_applied))
  );
  const lateRate = Number(loan.late_payment_interest_rate || 0);
  const latePaymentFee = maturityDate && renewalDate > maturityDate && lateRate > 0
    ? Math.round(principal * lateRate / 100
      * periodsBetween(maturityDate, renewalDate, loan.interest_frequency, loan.custom_period_days) * 100) / 100
    : 0;
  const accruedInterest = Math.round((regularInterest + latePaymentFee) * 100) / 100;
  return {
    renewal_date: renewalDate,
    period_start_date: periodStartDate,
    current_principal: principal,
    regular_interest: regularInterest,
    late_payment_fee: latePaymentFee,
    accrued_interest: accruedInterest,
    interest_discount: 0,
    interest_due_after_discount: accruedInterest,
    total_due: Math.round((principal + accruedInterest) * 100) / 100,
    minimum_payment: accruedInterest,
    next_maturity_date: addLoanTerm(renewalDate, periodStartDate, maturityDate)
  };
}

function applyRenewalInterestDiscount(preview, interestDiscount = 0) {
  const discountCents = Math.round(Number(interestDiscount) * 100);
  const regularInterestCents = Math.round(Number(preview.regular_interest) * 100);
  if (!Number.isSafeInteger(discountCents) || discountCents < 0
    || !Number.isSafeInteger(regularInterestCents) || discountCents > regularInterestCents) {
    const error = new Error('Interest discount cannot exceed regular interest accrued');
    error.code = 'INVALID_INTEREST_DISCOUNT';
    throw error;
  }
  const accruedInterestCents = Math.round(Number(preview.accrued_interest) * 100);
  const interestDueCents = accruedInterestCents - discountCents;
  const principalCents = Math.round(Number(preview.current_principal) * 100);
  return {
    ...preview,
    interest_discount: discountCents / 100,
    interest_due_after_discount: interestDueCents / 100,
    total_due: (principalCents + interestDueCents) / 100,
    minimum_payment: interestDueCents / 100
  };
}

function buildLoanInstallmentSchedule(loan, renewals, today) {
  const startDate = asDateString(loan.loan_date);
  const endDate = asDateString(loan.maturity_date);
  const todayDate = asDateString(today);
  const principalCents = Math.round(Number(loan.principal_amount) * 100);
  if (!isValidDateString(startDate) || !isValidDateString(endDate) || endDate < startDate
    || !isValidDateString(todayDate) || !Number.isSafeInteger(principalCents) || principalCents <= 0) {
    const error = new Error('Loan dates or principal are invalid for an installment schedule');
    error.code = 'INVALID_LOAN_SCHEDULE';
    throw error;
  }

  const periods = [];
  for (let index = 0; ; index += 1) {
    const periodStart = addMonths(startDate, index);
    if (periodStart > endDate) break;
    const nextPeriodStart = addMonths(startDate, index + 1);
    const reachesMaturity = nextPeriodStart >= endDate;
    periods.push({
      start_date: periodStart,
      end_date: reachesMaturity ? endDate : addDays(nextPeriodStart, -1),
      interest_end_date: reachesMaturity ? endDate : nextPeriodStart
    });
    if (reachesMaturity) break;
  }

  const orderedRenewals = [...(renewals || [])].sort((left, right) =>
    asDateString(left.renewal_date).localeCompare(asDateString(right.renewal_date))
  );
  const paymentCentsTotal = orderedRenewals.reduce(
    (total, renewal) => total + Math.round(Number(renewal.payment_amount || 0) * 100),
    0
  );
  const currentPrincipalCents = Math.max(
    0,
    Math.round(Number(loan.outstanding_principal ?? loan.principal_amount) * 100)
  );
  const payoffEvent = orderedRenewals.find((renewal) => Number(renewal.principal_after) <= 0);
  const payoffDate = payoffEvent ? asDateString(payoffEvent.renewal_date) : "";
  let projectedBalanceCents = principalCents;
  let totalInterestCents = 0;

  const rows = periods.map((period, index) => {
    const closedBeforePeriod = Boolean(payoffDate && payoffDate < period.start_date);
    const rowRenewals = orderedRenewals.filter((renewal) =>
      asDateString(renewal.renewal_date) >= period.start_date
      && asDateString(renewal.renewal_date) <= period.end_date
    );
    const closesInPeriod = rowRenewals.some((renewal) => Number(renewal.principal_after) <= 0);
    const openingBalanceCents = closedBeforePeriod ? 0 : projectedBalanceCents;
    let interestCents = closedBeforePeriod ? 0 : Math.round(calculateRenewalInterest(
      loan,
      period.start_date,
      closesInPeriod
        ? rowRenewals.find((renewal) => Number(renewal.principal_after) <= 0).renewal_date
        : period.interest_end_date,
      openingBalanceCents / 100,
      index === 0 && Boolean(Number(loan.waive_first_month_interest))
    ) * 100);
    const actualPaymentCents = rowRenewals.reduce(
      (total, renewal) => total + Math.round(Number(renewal.payment_amount || 0) * 100),
      0
    );
    const discountedInterestCents = rowRenewals.reduce(
      (total, renewal) => total + Math.round(Number(renewal.interest_discount || 0) * 100),
      0
    );
    totalInterestCents += interestCents;

    const totalPayableCents = openingBalanceCents + interestCents;
    const lastRenewal = rowRenewals.at(-1);
    const remainingBalanceCents = closedBeforePeriod || closesInPeriod
      ? 0
      : lastRenewal
        ? Math.max(0, Math.round(Number(lastRenewal.principal_after) * 100))
        : Math.max(0, totalPayableCents - actualPaymentCents);
    projectedBalanceCents = remainingBalanceCents;

    let status;
    if (closedBeforePeriod || closesInPeriod || (totalPayableCents === 0 && payoffDate)) {
      status = 'Paid';
    } else if (actualPaymentCents + discountedInterestCents >= totalPayableCents && totalPayableCents > 0) {
      status = 'Paid';
    } else if (actualPaymentCents > 0) {
      status = 'Partially Paid';
    } else if (period.end_date < todayDate) {
      status = 'Overdue';
    } else {
      status = 'Pending';
    }

    return {
      month: index + 1,
      start_date: period.start_date,
      end_date: period.end_date,
      principal: (openingBalanceCents / 100).toFixed(2),
      interest: (interestCents / 100).toFixed(2),
      total_payable: (totalPayableCents / 100).toFixed(2),
      paid_amount: (actualPaymentCents / 100).toFixed(2),
      remaining_balance: (remainingBalanceCents / 100).toFixed(2),
      status
    };
  });

  const totalPayableCents = principalCents + totalInterestCents;
  let remainingBalanceCents = currentPrincipalCents;
  const interestPeriodStart = renewalPeriodStartDate(loan, orderedRenewals.at(-1)?.renewal_date);
  if (currentPrincipalCents > 0 && todayDate >= interestPeriodStart) {
    remainingBalanceCents = Math.round(makeRenewalPreview(loan, todayDate, interestPeriodStart).total_due * 100);
  }
  const paymentStatus = remainingBalanceCents <= 0
    ? 'Paid'
    : endDate < todayDate
      ? 'Overdue'
      : paymentCentsTotal > 0
        ? 'Partially Paid'
        : 'Pending';

  return {
    start_date: startDate,
    end_date: endDate,
    duration_months: periods.length,
    principal_amount: (principalCents / 100).toFixed(2),
    total_principal: (principalCents / 100).toFixed(2),
    interest_rate: Number(loan.interest_rate || 0),
    interest_frequency: loan.interest_frequency,
    total_interest: (totalInterestCents / 100).toFixed(2),
    total_payable: (totalPayableCents / 100).toFixed(2),
    total_paid: (paymentCentsTotal / 100).toFixed(2),
    remaining_balance: (remainingBalanceCents / 100).toFixed(2),
    payment_status: paymentStatus,
    schedule: rows
  };
}

function allocateRenewalPayment(preview, paymentAmount) {
  const amount = Math.round(Number(paymentAmount) * 100) / 100;
  const interestDue = Number(preview.interest_due_after_discount ?? preview.accrued_interest);
  const interestPaid = Math.min(amount, interestDue);
  const principalPaid = Math.min(
    preview.current_principal,
    Math.max(0, Math.round((amount - interestPaid) * 100) / 100)
  );
  return {
    paymentAmount: amount,
    interestPaid,
    principalPaid,
    principalAfter: Math.round((preview.current_principal - principalPaid) * 100) / 100
  };
}

async function getLoanRenewal(id, ownerShopId, paymentDate) {
  const connection = await pool.getConnection();
  try {
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS renewal_date"
    );
    const loan = await getLoanById(id, ownerShopId);
    if (!loan) return null;
    const [history] = await connection.execute(
      `SELECT id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
        payment_amount, interest_paid, late_payment_fee, principal_paid, principal_before, principal_after,
        accrued_interest, interest_discount, created_at
       FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date DESC, id DESC`,
      [id]
    );
    const periodStartDate = renewalPeriodStartDate(loan, history[0]?.renewal_date);
    const renewalDate = validateLoanPaymentDate(loan, paymentDate || dateRow.renewal_date, periodStartDate);
    const reviewActions = await getLoanReviewActionsFrom(connection, id);
    return {
      loan,
      preview: makeRenewalPreview(loan, renewalDate, periodStartDate),
      history,
      reviewActions
    };
  } finally {
    connection.release();
  }
}

async function getLoanReviewActionsFrom(connection, id) {
  const [rows] = await connection.execute(
    `SELECT id, action_type, notice_method, customer_message, notes, created_by, created_at
     FROM loan_review_actions WHERE loan_id = ? ORDER BY created_at DESC, id DESC`,
    [id]
  );
  return rows;
}

async function recordLoanReviewAction(
  id, action, details, adminUserId, ownerShopId, updatedByUserId
) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
    const [loans] = await connection.execute(
      `SELECT l.* FROM loans l
       JOIN loan_customers c ON c.id = l.customer_id
       WHERE l.id = ?${ownerCondition} FOR UPDATE`,
      ownerShopId ? [id, ownerShopId] : [id]
    );
    if (!loans.length) {
      const error = new Error('Loan not found');
      error.code = 'LOAN_NOT_FOUND';
      throw error;
    }

    const loan = loans[0];
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    );
    if (!isLoanReviewDue(loan, dateRow.today)) {
      const error = new Error('This loan has not reached the eligible 15-month review point');
      error.code = 'LOAN_REVIEW_NOT_DUE';
      throw error;
    }

    const notes = String(details?.notes || '').trim();
    if (!notes || notes.length > 2000) {
      const error = new Error('Review notes are required and must be 2,000 characters or fewer');
      error.code = 'INVALID_REVIEW_NOTES';
      throw error;
    }

    let method = null;
    let message = null;
    if (action === 'notice_sent') {
      const allowedMethods = new Set(['sms', 'whatsapp', 'call', 'letter', 'in_person', 'other']);
      method = String(details?.notice_method || '').trim().toLowerCase();
      message = String(details?.customer_message || '').trim();
      if (!allowedMethods.has(method) || !message || message.length > 4000) {
        const error = new Error('Choose a valid notice method and provide a customer message of at most 4,000 characters');
        error.code = 'INVALID_REVIEW_NOTICE';
        throw error;
      }
      if (!['Active', 'Suspended'].includes(loan.loan_status)) {
        const error = new Error('Notice can only be recorded for an active or suspended loan');
        error.code = 'LOAN_NOT_ACTIVE';
        throw error;
      }
    } else if (action === 'suspend') {
      if (loan.loan_status !== 'Active') {
        const error = new Error('Only active loans can be suspended');
        error.code = 'LOAN_NOT_ACTIVE';
        throw error;
      }
      const [[latestAction]] = await connection.execute(
        `SELECT action_type FROM loan_review_actions
         WHERE loan_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 1`,
        [id]
      );
      if (latestAction?.action_type !== 'notice_sent') {
        const error = new Error('Record a customer notice before suspending renewal');
        error.code = 'REVIEW_NOTICE_REQUIRED';
        throw error;
      }
      await connection.execute(
        "UPDATE loans SET loan_status = 'Suspended', updated_by = ? WHERE id = ?",
        [updatedByUserId || null, id]
      );
    } else if (action === 'reinstate') {
      if (loan.loan_status !== 'Suspended') {
        const error = new Error('Only suspended loans can be reinstated');
        error.code = 'LOAN_NOT_SUSPENDED';
        throw error;
      }
      await connection.execute(
        "UPDATE loans SET loan_status = 'Active', updated_by = ? WHERE id = ?",
        [updatedByUserId || null, id]
      );
    } else {
      const error = new Error('Unsupported loan review action');
      error.code = 'INVALID_REVIEW_ACTION';
      throw error;
    }

    await connection.execute(
      `INSERT INTO loan_review_actions
        (loan_id, action_type, notice_method, customer_message, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        id,
        action === 'suspend' ? 'suspended' : action === 'reinstate' ? 'reinstated' : action,
        method,
        message,
        notes,
        adminUserId || null
      ]
    );
    const updatedLoan = await getLoanByIdFrom(connection, id, ownerShopId);
    const reviewActions = await getLoanReviewActionsFrom(connection, id);
    await connection.commit();
    return { loan: updatedLoan, reviewActions };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function renewLoan(id, paymentAmount, adminUserId, paymentDetails, ownerShopId) {
  const renewalDetails = {
    payment_method: paymentDetails?.payment_method || 'Cash',
    reference_number: paymentDetails?.reference_number || null,
    payment_date: paymentDetails?.payment_date || null,
    interest_discount: paymentDetails?.interest_discount ?? 0,
    idempotency_key: paymentDetails?.idempotency_key || crypto.randomUUID(),
    created_by_user_id: paymentDetails?.created_by_user_id || null,
    admin_name: paymentDetails?.admin_name || null
  };
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
    const [loans] = await connection.execute(
      `SELECT l.* FROM loans l
       JOIN loan_customers c ON c.id = l.customer_id
       WHERE l.id = ?${ownerCondition} FOR UPDATE`,
      ownerShopId ? [id, ownerShopId] : [id]
    );
    if (!loans.length) {
      const error = new Error('Loan not found');
      error.code = 'LOAN_NOT_FOUND';
      throw error;
    }
    const loan = loans[0];
    const [previousRenewals] = await connection.execute(
      'SELECT id FROM loan_renewals WHERE idempotency_key = ? LIMIT 1',
      [renewalDetails.idempotency_key]
    );
    if (previousRenewals.length) {
      const error = new Error('This renewal payment was already submitted. Reload the loan before trying again.');
      error.code = 'DUPLICATE_RENEWAL';
      throw error;
    }
    const [latestRenewals] = await connection.execute(
      'SELECT renewal_date FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date DESC, id DESC LIMIT 1',
      [id]
    );
    const periodStartDate = renewalPeriodStartDate(loan, latestRenewals[0]?.renewal_date);
    await getFundBalance(connection, renewalDetails.created_by_user_id, true);
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS renewal_date"
    );
    const renewalDate = validateLoanPaymentDate(
      loan,
      renewalDetails.payment_date || dateRow.renewal_date,
      periodStartDate
    );
    const preview = applyRenewalInterestDiscount(
      makeRenewalPreview(loan, renewalDate, periodStartDate),
      renewalDetails.interest_discount
    );
    const amount = Math.round(Number(paymentAmount) * 100) / 100;
    if (loan.release_status === 'Released') {
      const error = new Error('Gold has already been released and this loan is completed');
      error.code = 'LOAN_NOT_ACTIVE';
      throw error;
    }
    if (preview.current_principal <= 0) {
      const error = new Error('This loan is fully paid. Complete gold release instead of renewing it.');
      error.code = 'LOAN_READY_FOR_GOLD_RELEASE';
      throw error;
    }
    if (loan.loan_status !== 'Active') {
      const error = new Error('Only active loans can be renewed');
      error.code = 'LOAN_NOT_ACTIVE';
      throw error;
    }
    if (!(amount > 0)) {
      const error = new Error('Enter a payment amount greater than zero');
      error.code = 'INVALID_RENEWAL_PAYMENT';
      throw error;
    }
    if (amount + 0.001 < preview.minimum_payment) {
      const error = new Error(`The minimum payment is the accrued interest of ${preview.minimum_payment.toFixed(2)}`);
      error.code = 'RENEWAL_PAYMENT_BELOW_INTEREST';
      throw error;
    }
    if (amount - 0.001 > preview.total_due) {
      const error = new Error(`Payment cannot exceed the total due of ${preview.total_due.toFixed(2)}`);
      error.code = 'RENEWAL_PAYMENT_EXCEEDS_DUE';
      throw error;
    }
    const { interestPaid, principalPaid, principalAfter } = allocateRenewalPayment(preview, amount);
    const latePaymentFee = preview.late_payment_fee;
    const fullyRepaid = principalAfter === 0;
    const newMaturityDate = fullyRepaid ? null : preview.next_maturity_date;
    const previousMaturityDate = asDateString(loan.maturity_date);
    await connection.execute(
      `INSERT INTO loan_renewals (
        loan_id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
        payment_amount, interest_paid, late_payment_fee, principal_paid, principal_before,
        principal_after, accrued_interest, interest_discount, payment_method, reference_number,
        idempotency_key, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? )`,
      [
        id, preview.renewal_date, preview.period_start_date, previousMaturityDate, newMaturityDate,
        amount.toFixed(2), interestPaid.toFixed(2), latePaymentFee.toFixed(2), principalPaid.toFixed(2),
        preview.current_principal.toFixed(2), principalAfter.toFixed(2),
        preview.accrued_interest.toFixed(2), preview.interest_discount.toFixed(2), renewalDetails.payment_method,
        renewalDetails.reference_number || null, renewalDetails.idempotency_key, adminUserId || null
      ]
    );
    if (principalPaid > 0) {
      await insertFundRecord(connection, {
        transaction_type: 'CREDIT',
        transaction_date: preview.renewal_date,
        amount: principalPaid.toFixed(2),
        related_reference: loan.loan_number,
        payment_method: renewalDetails.payment_method,
        description: 'Principal portion of loan repayment',
        idempotency_key: `${renewalDetails.idempotency_key}:principal`,
        created_by: renewalDetails.created_by_user_id,
        updated_by: renewalDetails.created_by_user_id,
        admin_name: renewalDetails.admin_name
      });
    }
    if (interestPaid > 0) {
      await insertFundRecord(connection, {
        transaction_type: 'CREDIT',
        transaction_date: preview.renewal_date,
        amount: interestPaid.toFixed(2),
        related_reference: loan.loan_number,
        payment_method: renewalDetails.payment_method,
        description: 'Interest portion of loan repayment',
        idempotency_key: `${renewalDetails.idempotency_key}:interest`,
        created_by: renewalDetails.created_by_user_id,
        updated_by: renewalDetails.created_by_user_id,
        admin_name: renewalDetails.admin_name
      });
    }
    await connection.execute(
      `UPDATE loans SET outstanding_principal = ?, interest_calculation_start_date = ?,
        maturity_date = ?, loan_status = ?, release_status = ?,
        first_month_interest_waiver_applied = CASE
          WHEN waive_first_month_interest = 1 THEN 1
          ELSE first_month_interest_waiver_applied
        END,
        updated_by = ? WHERE id = ?`,
      [
        principalAfter.toFixed(2), preview.renewal_date,
        newMaturityDate || previousMaturityDate, 'Active',
        fullyRepaid ? 'Pending Release' : 'Not Ready',
        renewalDetails.created_by_user_id,
        id
      ]
    );
    const [[renewal]] = await connection.query('SELECT LAST_INSERT_ID() AS id');
    const updatedLoan = await getLoanByIdFrom(connection, id, ownerShopId);
    const [history] = await connection.execute(
      `SELECT id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
        payment_amount, interest_paid, late_payment_fee, principal_paid, principal_before, principal_after,
        accrued_interest, interest_discount, created_at
       FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date DESC, id DESC`,
      [id]
    );
    await connection.commit();
    return {
      renewal_id: renewal.id,
      payment_amount: amount,
      interest_paid: interestPaid,
      interest_discount: preview.interest_discount,
      principal_paid: principalPaid,
      principal_after: principalAfter,
      renewal_date: preview.renewal_date,
      new_maturity_date: newMaturityDate,
      loan_status: 'Active',
      release_status: fullyRepaid ? 'Pending Release' : 'Not Ready',
      loan: updatedLoan,
      preview: makeRenewalPreview(updatedLoan, preview.renewal_date, preview.renewal_date),
      history
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getLoanRenewalHistory(id, ownerShopId) {
  const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
  const [rows] = await pool.execute(
    `SELECT r.id, r.renewal_date, r.period_start_date, r.previous_maturity_date, r.new_maturity_date,
      r.payment_amount, r.interest_paid, r.late_payment_fee, r.principal_paid, r.principal_before, r.principal_after,
      r.accrued_interest, r.interest_discount, r.created_at
     FROM loan_renewals r
     JOIN loans l ON l.id = r.loan_id
     JOIN loan_customers c ON c.id = l.customer_id
     WHERE r.loan_id = ?${ownerCondition}
     ORDER BY r.renewal_date DESC, r.id DESC`,
    ownerShopId ? [id, ownerShopId] : [id]
  );
  return rows;
}

async function getLoanInstallmentSchedule(id, ownerShopId) {
  const connection = await pool.getConnection();
  try {
    const loan = await getLoanByIdFrom(connection, id, ownerShopId);
    if (!loan) return null;
    const [renewals] = await connection.execute(
      `SELECT id, renewal_date, previous_maturity_date, new_maturity_date,
        payment_amount, principal_paid, principal_before, principal_after, accrued_interest, interest_discount
       FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date, id`,
      [id]
    );
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    );
    return {
      loan,
      ...buildLoanInstallmentSchedule(loan, renewals, dateRow.today)
    };
  } finally {
    connection.release();
  }
}

async function getLoanById(id, ownerShopId) {
  return getLoanByIdFrom(pool, id, ownerShopId);
}

async function getLoanByIdFrom(connection, id, ownerShopId) {
  const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
  const [rows] = await connection.execute(
    `SELECT l.*, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
      c.address AS customer_address, c.city AS customer_city, c.district AS customer_district,
      c.state AS customer_state, c.pincode AS customer_pincode, c.email AS customer_email,
      c.alternate_mobile AS customer_alternate_mobile, c.date_of_birth AS customer_date_of_birth,
      c.gender AS customer_gender, c.occupation AS customer_occupation,
      c.guarantor_name, c.guarantor_mobile, c.guarantor_email,
      c.guarantor_relationship, c.guarantor_address, c.kyc_status AS customer_kyc_status
     FROM loans l JOIN loan_customers c ON c.id = l.customer_id
     WHERE l.id = ?${ownerCondition}`,
    ownerShopId ? [id, ownerShopId] : [id]
  );
  return rows[0] || null;
}

function validateLoanDisbursement(amount, availableBalance) {
  const amountNumber = Number(amount);
  const balanceNumber = Number(availableBalance);
  if (!Number.isFinite(amountNumber) || amountNumber <= 0) {
    const error = new Error('Enter a valid loan amount greater than zero');
    error.code = 'INVALID_LOAN_AMOUNT';
    throw error;
  }
  if (!Number.isFinite(balanceNumber)) {
    const error = new Error('The available fund balance could not be verified');
    error.code = 'FUND_BALANCE_UNAVAILABLE';
    throw error;
  }
  const amountCents = Math.round((amountNumber + Number.EPSILON) * 100);
  const availableCents = Math.round((balanceNumber + Number.EPSILON) * 100);
  if (amountCents > availableCents) {
    const error = new Error(`Insufficient available funds. Available balance: ${(availableCents / 100).toFixed(2)}.`);
    error.code = 'INSUFFICIENT_FUNDS';
    error.available_balance = (availableCents / 100).toFixed(2);
    throw error;
  }
  return (amountCents / 100).toFixed(2);
}

async function listLoansForCustomer(customerId, ownerShopId) {
  const ownerCondition = ownerShopId ? ' AND l.gold_shop_id = ?' : '';
  const [rows] = await pool.execute(
    `SELECT l.*, COALESCE(payments.paid_amount, 0) AS paid_amount
     FROM loans l JOIN loan_customers c ON c.id = l.customer_id
     LEFT JOIN (
       SELECT loan_id, SUM(payment_amount) AS paid_amount
       FROM loan_renewals
       GROUP BY loan_id
     ) payments ON payments.loan_id = l.id
     WHERE l.customer_id = ?${ownerCondition}
     ORDER BY l.created_at DESC, l.id DESC`,
    ownerShopId ? [customerId, ownerShopId] : [customerId]
  );
  return rows;
}

async function listLoansForUser(userId) {
  const [rows] = await pool.execute(
    `SELECT l.id, l.loan_number, l.customer_id, l.gold_pledge_number, l.jewellery_type,
      l.metal_type, l.gold_purity, l.net_gold_weight, l.principal_amount,
      l.outstanding_principal, l.interest_type, l.interest_rate, l.loan_date,
      l.maturity_date, l.loan_status, l.release_status, l.processing_fee,
      l.other_charges, l.created_at,
      c.full_name AS customer_name, c.customer_code
     FROM loans l
     JOIN loan_customers c ON c.id = l.customer_id
     WHERE c.user_id = ?
     ORDER BY l.created_at DESC, l.id DESC`,
    [userId]
  );
  return rows;
}


async function createLoan(loan, {
  idempotencyKey = crypto.randomUUID(),
  allowExistingUnfinishedLoan = false,
  fundAdminName = null
} = {}) {
  const connection = await pool.getConnection();
  let loanId;
  try {
    await connection.beginTransaction();
    const [shopOwners] = await connection.execute(
      'SELECT gold_shop_id FROM users WHERE user_id = ? FOR UPDATE',
      [loan.created_by]
    );
    const goldShopId = shopOwners[0]?.gold_shop_id;
    if (!goldShopId) {
      const error = new Error('This admin account is not linked to a gold shop');
      error.code = 'SHOP_NOT_LINKED';
      throw error;
    }
    const [existingRequests] = await connection.execute(
      'SELECT id FROM loans WHERE created_by = ? AND loan_creation_key = ? LIMIT 1 FOR UPDATE',
      [loan.created_by, idempotencyKey]
    );
    if (existingRequests.length) {
      const existingLoan = await getLoanByIdFrom(connection, existingRequests[0].id);
      if (existingLoan) {
        await connection.commit();
        return existingLoan;
      }
    }
    const [existingDisbursements] = await connection.execute(
      `SELECT related_reference FROM funds
       WHERE created_by = ? AND idempotency_key = ? AND transaction_type = 'DEBIT'
       LIMIT 1 FOR UPDATE`,
      [loan.created_by, `loan-disbursement:${idempotencyKey}`]
    );
    if (existingDisbursements.length) {
      const existingLoan = await getLoanByIdFrom(
        connection,
        existingDisbursements[0].related_reference,
        goldShopId
      );
      if (!existingLoan) {
        const error = new Error('The previous loan disbursement exists but its loan record could not be found.');
        error.code = 'LOAN_DISBURSEMENT_NOT_FOUND';
        throw error;
      }
      await connection.commit();
      return existingLoan;
    }
    if (!fundAdminName || typeof fundAdminName !== 'string') {
      const error = new Error('A valid admin identity is required to disburse this loan');
      error.code = 'FUND_ADMIN_NOT_FOUND';
      throw error;
    }
    if (loan.manual_bill_no) {
      await connection.execute('SELECT id FROM gold_shops WHERE id = ? FOR UPDATE', [goldShopId]);
    }
    const [customers] = await connection.execute(
      `SELECT id, full_name, COALESCE(canonical_customer_id, id) AS canonical_id
       FROM loan_customers WHERE id = ? FOR UPDATE`,
      [loan.customer_id]
    );
    if (!customers.length) {
      const error = new Error('Selected customer does not exist');
      error.code = 'CUSTOMER_NOT_FOUND';
      throw error;
    }
    const canonicalCustomerId = customers[0].canonical_id;
    const [shopLinks] = await connection.execute(
      "SELECT customer_id FROM customer_shops WHERE customer_id = ? AND shop_id = ? AND status = 'active' FOR UPDATE",
      [canonicalCustomerId, goldShopId]
    );
    if (!shopLinks.length) {
      const error = new Error('Selected customer is not linked to this gold shop');
      error.code = 'CUSTOMER_NOT_FOUND';
      throw error;
    }
    await connection.execute(
      'SELECT id FROM loan_customers WHERE id = ? FOR UPDATE',
      [canonicalCustomerId]
    );
    const [types] = await connection.execute(
      'SELECT enabled FROM interest_types WHERE type_key = ? FOR UPDATE',
      [loan.interest_type]
    );
    if (!types.length || !types[0].enabled) {
      const error = new Error('Selected interest type is unavailable');
      error.code = 'INTEREST_TYPE_UNAVAILABLE';
      throw error;
    }
    const [existingCustomerLoans] = await connection.execute(
      `SELECT existing_loan.id, existing_loan.loan_number, existing_loan.loan_status
       FROM loans existing_loan
       JOIN loan_customers existing_customer ON existing_customer.id = existing_loan.customer_id
       WHERE COALESCE(existing_customer.canonical_customer_id, existing_customer.id) = ?
       ORDER BY CASE WHEN COALESCE(existing_loan.loan_status, '') = 'Completed' THEN 1 ELSE 0 END
       LIMIT 1 FOR UPDATE`,
      [canonicalCustomerId]
    );
    if (existingCustomerLoans.length
      && existingCustomerLoans[0].loan_status !== 'Completed'
      && !allowExistingUnfinishedLoan) {
      const error = new Error(
        `Customer already has an unfinished loan (${existingCustomerLoans[0].loan_number}). Complete and release it before creating another loan.`
      );
      error.code = 'CUSTOMER_HAS_UNFINISHED_LOAN';
      throw error;
    }
    if (loan.manual_bill_no) {
      const [existingManualBills] = await connection.execute(
        `SELECT id FROM loans
         WHERE gold_shop_id = ? AND manual_bill_no = ?
         LIMIT 1 FOR UPDATE`,
        [goldShopId, loan.manual_bill_no]
      );
      if (existingManualBills.length) {
        const error = new Error('This manual bill number is already used for another loan in this shop.');
        error.code = 'DUPLICATE_MANUAL_BILL_NO';
        throw error;
      }
    }
    const fundBalance = await getFundBalance(connection, loan.created_by, true);
    const disbursementAmount = validateLoanDisbursement(loan.principal_amount, fundBalance);
    const loanNumber = await generateEntityCode('loan', loan.created_by, connection);
    const loanToInsert = {
      ...loan,
      loan_creation_key: idempotencyKey,
      customer_id: canonicalCustomerId,
      gold_shop_id: goldShopId,
      outstanding_principal: loan.principal_amount
    };
    loanToInsert.fixed_interest_amount = maturityInterestSnapshot(loan);
    const fields = Object.keys(loanToInsert).filter((field) => field !== 'customer_id');
    const columns = ['loan_number', 'gold_pledge_number', 'customer_id', ...fields];
    const temporaryNumber = `TEMP-${crypto.randomUUID()}`;
    const temporaryPledgeNumber = `TEMP-PLEDGE-${crypto.randomUUID()}`;
    const [result] = await connection.execute(
      `INSERT INTO loans (${columns.map((field) => `\`${field}\``).join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
      [temporaryNumber, temporaryPledgeNumber, canonicalCustomerId, ...fields.map((field) => loanToInsert[field])]
    );
    loanId = result.insertId;
    const pledgeNumber = `GP-${loan.loan_date.replaceAll('-', '')}-${String(loanId).padStart(6, '0')}`;
    await connection.execute(
      'UPDATE loans SET loan_number = ?, gold_pledge_number = ? WHERE id = ?',
      [loanNumber, pledgeNumber, loanId]
    );
    const [[timestamp]] = await connection.query('SELECT CURRENT_TIMESTAMP() AS transaction_date');
    await insertFundRecord(connection, {
      transaction_type: 'DEBIT',
      transaction_date: timestamp.transaction_date,
      amount: disbursementAmount,
      related_reference: String(loanId),
      payment_method: 'Other',
      description: 'Loan amount disbursed to customer',
      idempotency_key: `loan-disbursement:${idempotencyKey}`,
      created_by: loan.created_by,
      updated_by: loan.created_by,
      admin_name: fundAdminName
    });
    const createdLoan = await getLoanByIdFrom(connection, loanId);
    await connection.commit();
    return createdLoan;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updateLoan(id, loan, ownerShopId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const existingLoan = await getLoanByIdFrom(connection, id, ownerShopId);
    if (!existingLoan) {
      await connection.rollback();
      return null;
    }
    const shopId = existingLoan.gold_shop_id;
    const manualBillChanged = Object.prototype.hasOwnProperty.call(loan, 'manual_bill_no')
      && (loan.manual_bill_no || null) !== (existingLoan.manual_bill_no || null);
    if (manualBillChanged && shopId) {
      await connection.execute('SELECT id FROM gold_shops WHERE id = ? FOR UPDATE', [shopId]);
      if (loan.manual_bill_no) {
        const [existingManualBills] = await connection.execute(
          `SELECT id FROM loans
           WHERE gold_shop_id = ? AND manual_bill_no = ? AND id <> ?
           LIMIT 1 FOR UPDATE`,
          [shopId, loan.manual_bill_no, id]
        );
        if (existingManualBills.length) {
          const error = new Error('This manual bill number is already used for another loan in this shop.');
          error.code = 'DUPLICATE_MANUAL_BILL_NO';
          throw error;
        }
      }
    }
    const originalPrincipal = Number(existingLoan.principal_amount);
    const revisedPrincipal = Number(loan.principal_amount);
    const currentBalance = Number(existingLoan.outstanding_principal ?? existingLoan.principal_amount);
    const revisedLoan = {
      ...loan,
      fixed_interest_amount: maturityInterestSnapshot(loan),
      outstanding_principal: Math.max(0, currentBalance + revisedPrincipal - originalPrincipal).toFixed(2)
    };
    const fields = Object.keys(revisedLoan);
    if (ownerShopId) {
      await connection.execute(
        `UPDATE loans l
         JOIN loan_customers c ON c.id = l.customer_id
         SET ${fields.map((field) => `l.\`${field}\` = ?`).join(', ')}
         WHERE l.id = ? AND l.gold_shop_id = ?`,
        [...fields.map((field) => revisedLoan[field]), id, ownerShopId]
      );
    } else {
      await connection.execute(
        `UPDATE loans SET ${fields.map((field) => `\`${field}\` = ?`).join(', ')} WHERE id = ?`,
        [...fields.map((field) => revisedLoan[field]), id]
      );
    }
    const updatedLoan = await getLoanByIdFrom(connection, id, ownerShopId);
    await connection.commit();
    return updatedLoan;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function deleteLoan(id, ownerShopId) {
  const [result] = ownerShopId
    ? await pool.execute(
      `DELETE l FROM loans l
       JOIN loan_customers c ON c.id = l.customer_id
       WHERE l.id = ? AND l.gold_shop_id = ?`,
      [id, ownerShopId]
    )
    : await pool.execute('DELETE FROM loans WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

async function setInterestType(typeKey, enabled) {
  if (!INTEREST_TYPES.some(([key]) => key === typeKey)) return false;
  return setInterestTypeEnabled(typeKey, enabled);
}

module.exports = {
  createLoan,
  allocateRenewalPayment,
  applyRenewalInterestDiscount,
  calculateRenewalInterest,
  buildLoanInstallmentSchedule,
  canAccessLoanGoldImage,
  deleteLoan,
  getGoldReleaseDetails,
  getLoanById,
  getLoanInstallmentSchedule,
  getLoanRenewal,
  getLoanRenewalHistory,
  isLoanReviewDue,
  initializeLoanModule,
  listInterestTypes,
  listLoans,
  listGoldReleaseEligible,
  listLoansForCustomer,
  listLoansForUser,
  makeRenewalPreview,
  recordLoanReviewAction,
  releaseGold,
  renewLoan,
  setInterestType,
  updateLoan
};
