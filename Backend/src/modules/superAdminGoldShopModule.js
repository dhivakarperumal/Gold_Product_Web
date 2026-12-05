const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { getSubscriptionAccountPlan } = require('../utils/subscriptionPlanType');

const DEFAULT_PLANS = [
  { name: 'Basic', monthly: 500, features: ['Shop profile', 'Core inventory'] },
  { name: 'Standard', monthly: 700, features: ['Shop profile', 'Inventory', 'Reports'] },
  { name: 'Premium', monthly: 999, features: ['Shop profile', 'Inventory', 'Reports', 'Priority support'] },
  { name: 'Growth', monthly: 1299, features: ['Shop profile', 'Inventory', 'Reports', 'Priority support', 'Multi-branch support'] },
  { name: 'Gold', monthly: 1599, features: ['Shop profile', 'Inventory', 'Reports', 'Priority support', 'Multi-branch support', 'Staff management'] },
  { name: 'Platinum', monthly: 1999, features: ['Shop profile', 'Inventory', 'Reports', 'Priority support', 'Multi-branch support', 'Staff management', 'Advanced analytics'] },
  { name: 'Enterprise', monthly: 2999, features: ['Shop profile', 'Inventory', 'Reports', 'Priority support', 'Multi-branch support', 'Staff management', 'Advanced analytics', 'Dedicated support'] }
];

const DURATION_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };
const PRICE_COLUMNS = {
  monthly: 'monthly_price',
  quarterly: 'quarterly_price',
  half_yearly: 'half_yearly_price',
  yearly: 'yearly_price',
  days: 'days_price',
  lifetime: 'lifetime_price'
};
let expiryCheckPromise = null;
let subscriptionExpiryTimer = null;

function dateParts(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000 || year > 9999) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10) === value ? [year, month, day] : null;
}

function isValidDate(value) {
  return dateParts(value) !== null;
}

class GoldShopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getAadhaarLockName(aadhaarNumber) {
  const hash = crypto.createHash('sha256').update(aadhaarNumber).digest('hex').slice(0, 48);
  return `gold_aadhaar_${hash}`;
}

async function acquireAadhaarLock(connection, aadhaarNumber) {
  const lockName = getAadhaarLockName(aadhaarNumber);
  const [rows] = await connection.execute('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
  if (Number(rows[0]?.acquired) !== 1) {
    throw new GoldShopError(503, 'Could not verify Aadhaar uniqueness right now. Please try again');
  }
  return lockName;
}

async function assertAadhaarAvailable(connection, aadhaarNumber, excludeShopId = null) {
  const query = excludeShopId == null
    ? 'SELECT id FROM gold_shops WHERE aadhaar_number = ? LIMIT 1 FOR UPDATE'
    : 'SELECT id FROM gold_shops WHERE aadhaar_number = ? AND id <> ? LIMIT 1 FOR UPDATE';
  const values = excludeShopId == null ? [aadhaarNumber] : [aadhaarNumber, excludeShopId];
  const [shops] = await connection.execute(query, values);
  if (shops.length) {
    throw new GoldShopError(409, 'This Aadhaar number is already registered for another gold shop');
  }
}

async function releaseAadhaarLock(connection, lockName) {
  if (lockName) {
    await connection.execute('SELECT RELEASE_LOCK(?) AS released', [lockName]);
  }
}

function calculateEndDate(startDate, duration, durationDays = null) {
  const parts = dateParts(startDate);
  if (!parts) throw new GoldShopError(400, 'Subscription start date is invalid');
  if (duration === 'lifetime') return null;
  const [year, month, day] = parts;
  const start = new Date(Date.UTC(year, month - 1, day));
  if (duration === 'days') {
    if (!Number.isSafeInteger(Number(durationDays)) || Number(durationDays) < 1) {
      throw new GoldShopError(400, 'Subscription duration in days is invalid');
    }
    start.setUTCDate(start.getUTCDate() + Number(durationDays));
    if (!Number.isFinite(start.getTime()) || start.getUTCFullYear() > 9999) {
      throw new GoldShopError(409, 'The subscription period is too long');
    }
    return start.toISOString().slice(0, 10);
  }
  const months = DURATION_MONTHS[duration];
  if (!months) throw new GoldShopError(400, 'Subscription duration is invalid');
  const targetMonth = start.getUTCMonth() + months;
  const target = new Date(Date.UTC(start.getUTCFullYear(), targetMonth, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

function getPlanPrice(plan, duration) {
  if (plan.plan_type === 'trial') {
    if (duration !== 'days') {
      throw new GoldShopError(400, 'Trial plans must use their configured trial duration');
    }
    if (!Number.isSafeInteger(Number(plan.trial_days)) || Number(plan.trial_days) < 1) {
      throw new GoldShopError(409, `The ${plan.plan_name} trial duration is not configured`);
    }
    const trialAmount = Number(plan.trial_amount);
    if (!Number.isFinite(trialAmount) || trialAmount < 0) {
      throw new GoldShopError(409, `The ${plan.plan_name} trial amount is not configured`);
    }
    return trialAmount;
  }

  if (plan.plan_type === 'lifetime' && duration !== 'lifetime') {
    throw new GoldShopError(400, 'Lifetime plans must use the lifetime duration');
  }
  if (duration === 'lifetime' && plan.plan_type !== 'lifetime') {
    throw new GoldShopError(400, 'Only Lifetime plans can use the lifetime duration');
  }

  const column = PRICE_COLUMNS[duration];
  if (!column) throw new GoldShopError(400, 'Subscription duration is invalid');
  if (duration === 'days'
    && (!Number.isSafeInteger(Number(plan.duration_days)) || Number(plan.duration_days) < 1)) {
    throw new GoldShopError(409, `The ${plan.plan_name} day duration is not configured`);
  }
  const amount = Number(plan[column]);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new GoldShopError(409, `The ${plan.plan_name} ${duration} price is not configured`);
  }
  return amount;
}

async function initializeSuperAdminGoldShopModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS subscription_plans (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      plan_name VARCHAR(80) NOT NULL,
      monthly_price DECIMAL(10, 2) NOT NULL,
      quarterly_price DECIMAL(10, 2) NOT NULL,
      half_yearly_price DECIMAL(10, 2) NULL,
      yearly_price DECIMAL(10, 2) NOT NULL,
      max_branches INT UNSIGNED NULL,
      max_staff INT UNSIGNED NULL,
      features JSON NULL,
      status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by INT UNSIGNED NULL,
      updated_by INT UNSIGNED NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_subscription_plans_name (plan_name),
      CONSTRAINT fk_subscription_plans_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_subscription_plans_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gold_shops (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      shop_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      shop_code VARCHAR(50) NOT NULL,
      shop_name VARCHAR(150) NOT NULL,
      owner_name VARCHAR(150) NOT NULL,
      mobile VARCHAR(20) NOT NULL,
      email VARCHAR(255) NULL,
      aadhaar_number VARCHAR(12) NULL,
      gst_number VARCHAR(20) NULL,
      address TEXT NULL,
      city VARCHAR(100) NULL,
      district VARCHAR(100) NULL,
      state VARCHAR(100) NULL,
      pincode VARCHAR(20) NULL,
      status ENUM('active', 'inactive', 'pending', 'suspended') NOT NULL DEFAULT 'pending',
      notes TEXT NULL,
      max_branches INT UNSIGNED NOT NULL,
      max_staff INT UNSIGNED NOT NULL,
      deleted_at TIMESTAMP NULL DEFAULT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_gold_shops_uuid (shop_uuid),
      UNIQUE KEY uq_gold_shops_code (shop_code),
      UNIQUE KEY uq_gold_shops_email (email),
      UNIQUE KEY uq_gold_shops_gst_number (gst_number),
      UNIQUE KEY uq_gold_shops_name_mobile (shop_name, mobile),
      KEY idx_gold_shops_status (status),
      KEY idx_gold_shops_city (city),
      CONSTRAINT fk_gold_shops_created_by_user_id FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE SET NULL,
      CONSTRAINT fk_gold_shops_updated_by_user_id FOREIGN KEY (updated_by) REFERENCES users(user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  const [shopColumns] = await pool.execute(
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'"
  );
  const existingShopColumns = new Set(shopColumns.map((column) => column.COLUMN_NAME));
  if (!existingShopColumns.has('aadhaar_number')) {
    await pool.query('ALTER TABLE gold_shops ADD COLUMN aadhaar_number VARCHAR(12) NULL AFTER email');
  }
  const [aadhaarIndexes] = await pool.execute(
    `SELECT INDEX_NAME, NON_UNIQUE FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'
       AND INDEX_NAME = 'uq_gold_shops_aadhaar_number'`
  );
  if (aadhaarIndexes.length && Number(aadhaarIndexes[0].NON_UNIQUE) !== 0) {
    throw new Error('The gold-shop Aadhaar index exists but is not unique');
  }
  if (!aadhaarIndexes.length) {
    const [duplicateAadhaarShops] = await pool.execute(
      `SELECT GROUP_CONCAT(id ORDER BY id) AS shop_ids
       FROM gold_shops
       WHERE aadhaar_number IS NOT NULL AND aadhaar_number <> ''
       GROUP BY aadhaar_number
       HAVING COUNT(*) > 1
       LIMIT 1`
    );
    if (duplicateAadhaarShops.length) {
      console.warn(
        `Skipping unique Aadhaar index: duplicate values exist for gold shop IDs ${duplicateAadhaarShops[0].shop_ids}. New registrations and updates will still be checked.`
      );
    } else {
      await pool.query(
        'ALTER TABLE gold_shops ADD UNIQUE KEY uq_gold_shops_aadhaar_number (aadhaar_number)'
      );
    }
  }
  if (!existingShopColumns.has('district')) {
    await pool.query('ALTER TABLE gold_shops ADD COLUMN district VARCHAR(100) NULL AFTER city');
  }
  if (!existingShopColumns.has('owner_user_id')) {
    await pool.query(
      'ALTER TABLE gold_shops ADD COLUMN owner_user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER shop_uuid'
    );
  }
  const [ownerUserColumns] = await pool.execute(
    `SELECT DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops' AND COLUMN_NAME = 'owner_user_id'`
  );
  const [ownerUserForeignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'
       AND COLUMN_NAME = 'owner_user_id' AND REFERENCED_TABLE_NAME = 'users'`
  );
  for (const foreignKey of ownerUserForeignKeys) {
    if (foreignKey.REFERENCED_COLUMN_NAME === 'user_id') continue;
    const constraintName = String(foreignKey.CONSTRAINT_NAME).replace(/`/g, '``');
    await pool.query(`ALTER TABLE gold_shops DROP FOREIGN KEY \`${constraintName}\``);
  }
  if (ownerUserColumns[0]?.DATA_TYPE !== 'varchar') {
    await pool.query(
      'ALTER TABLE gold_shops MODIFY COLUMN owner_user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL'
    );
  }
  const [orphanedLegacyOwners] = await pool.execute(
    `SELECT gs.id FROM gold_shops gs
     WHERE gs.owner_user_id REGEXP '^[0-9]+$'
       AND NOT EXISTS (
         SELECT 1 FROM users legacy_owner WHERE legacy_owner.id = CAST(gs.owner_user_id AS UNSIGNED)
       )
     LIMIT 1`
  );
  if (orphanedLegacyOwners.length) {
    throw new Error(`Cannot migrate gold shop ${orphanedLegacyOwners[0].id}: its legacy owner account is missing`);
  }
  await pool.query(
    `UPDATE gold_shops gs
     JOIN users legacy_owner ON legacy_owner.id = CAST(gs.owner_user_id AS UNSIGNED)
     SET gs.owner_user_id = legacy_owner.user_id
     WHERE gs.owner_user_id REGEXP '^[0-9]+$'`
  );
  const [orphanedOwners] = await pool.execute(
    `SELECT gs.id FROM gold_shops gs
     LEFT JOIN users owner ON owner.user_id = gs.owner_user_id
     WHERE gs.owner_user_id IS NOT NULL AND owner.user_id IS NULL
     LIMIT 1`
  );
  if (orphanedOwners.length) {
    throw new Error(`Cannot link gold shop ${orphanedOwners[0].id}: its owner user_id does not exist`);
  }
  const [ownerUserUuidForeignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'
       AND COLUMN_NAME = 'owner_user_id' AND REFERENCED_TABLE_NAME = 'users'
       AND REFERENCED_COLUMN_NAME = 'user_id'`
  );
  if (!ownerUserUuidForeignKeys.length) {
    await pool.query(
      `ALTER TABLE gold_shops ADD CONSTRAINT fk_gold_shops_owner_user
       FOREIGN KEY (owner_user_id) REFERENCES users(user_id) ON DELETE SET NULL`
    );
  }
  if (!existingShopColumns.has('approved_at')) {
    await pool.query('ALTER TABLE gold_shops ADD COLUMN approved_at TIMESTAMP NULL DEFAULT NULL');
  }
  if (!existingShopColumns.has('approval_status')) {
    await pool.query(
      "ALTER TABLE gold_shops ADD COLUMN approval_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending'"
    );
    await pool.query(
      "UPDATE gold_shops SET approval_status = 'approved' WHERE approved_at IS NOT NULL OR owner_user_id IS NOT NULL"
    );
  }
  const [shopAuditColumns] = await pool.execute(
    `SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'
       AND COLUMN_NAME IN ('created_by', 'updated_by')`
  );
  const auditColumnTypes = new Map(shopAuditColumns.map((column) => [column.COLUMN_NAME, column.DATA_TYPE]));
  for (const column of ['created_by', 'updated_by']) {
    const [foreignKeys] = await pool.execute(
      `SELECT CONSTRAINT_NAME, REFERENCED_COLUMN_NAME
       FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'
         AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'`,
      [column]
    );
    for (const foreignKey of foreignKeys) {
      if (foreignKey.REFERENCED_COLUMN_NAME === 'id') {
        const constraintName = String(foreignKey.CONSTRAINT_NAME).replace(/`/g, '``');
        await pool.query(`ALTER TABLE gold_shops DROP FOREIGN KEY \`${constraintName}\``);
      }
    }

    if (auditColumnTypes.get(column) !== 'varchar') {
      await pool.query(
        `ALTER TABLE gold_shops
         MODIFY COLUMN ${column} VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL`
      );
      if (['tinyint', 'smallint', 'mediumint', 'int', 'bigint'].includes(auditColumnTypes.get(column))) {
        await pool.query(
          `UPDATE gold_shops gs
           LEFT JOIN users audit_user ON audit_user.id = CAST(gs.${column} AS UNSIGNED)
           SET gs.${column} = audit_user.user_id
           WHERE gs.${column} IS NOT NULL`
        );
      }
    }

    const targetConstraint = `fk_gold_shops_${column}_user_id`;
    const [targetForeignKeys] = await pool.execute(
      `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shops'
         AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'
         AND REFERENCED_COLUMN_NAME = 'user_id'`,
      [column]
    );
    if (!targetForeignKeys.length) {
      await pool.query(
        `ALTER TABLE gold_shops
         ADD CONSTRAINT ${targetConstraint} FOREIGN KEY (${column})
         REFERENCES users(user_id) ON DELETE SET NULL`
      );
    }
  }
  const [userShopColumn] = await pool.execute(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'gold_shop_id'"
  );
  if (!userShopColumn.length) {
    await pool.query(
      `ALTER TABLE users
       ADD COLUMN gold_shop_id INT UNSIGNED NULL,
       ADD UNIQUE KEY uq_users_gold_shop_id (gold_shop_id),
       ADD CONSTRAINT fk_users_gold_shop
         FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE SET NULL`
    );
  }
  const [ownerShopMismatch] = await pool.execute(
    `SELECT gs.id FROM gold_shops gs
     JOIN users owner ON owner.user_id = gs.owner_user_id
     WHERE owner.gold_shop_id IS NOT NULL AND owner.gold_shop_id <> gs.id
     LIMIT 1`
  );
  if (ownerShopMismatch.length) {
    throw new Error(`Cannot link gold shop ${ownerShopMismatch[0].id}: its owner is linked to a different shop`);
  }
  const [shopOwnerMismatch] = await pool.execute(
    `SELECT gs.id FROM gold_shops gs
     JOIN users linked_owner ON linked_owner.gold_shop_id = gs.id
     WHERE gs.owner_user_id IS NOT NULL AND gs.owner_user_id <> linked_owner.user_id
     LIMIT 1`
  );
  if (shopOwnerMismatch.length) {
    throw new Error(`Cannot link gold shop ${shopOwnerMismatch[0].id}: its linked account differs from its owner`);
  }
  await pool.query(
    `UPDATE gold_shops gs
     JOIN users owner ON owner.gold_shop_id = gs.id
     SET gs.owner_user_id = owner.user_id
     WHERE gs.owner_user_id IS NULL`
  );
  await pool.query(
    `UPDATE users owner
     JOIN gold_shops gs ON gs.owner_user_id = owner.user_id
     SET owner.gold_shop_id = gs.id
     WHERE owner.gold_shop_id IS NULL`
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gold_shop_pending_credentials (
      gold_shop_id INT UNSIGNED NOT NULL,
      username VARCHAR(150) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (gold_shop_id),
      UNIQUE KEY uq_gold_shop_pending_credentials_username (username),
      CONSTRAINT fk_gold_shop_pending_credentials_shop
        FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      gold_shop_id INT UNSIGNED NOT NULL,
      plan_id INT UNSIGNED NOT NULL,
      duration ENUM('monthly', 'quarterly', 'half_yearly', 'yearly', 'days', 'lifetime') NOT NULL,
      duration_days INT UNSIGNED NULL,
      amount DECIMAL(10, 2) NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NULL,
      is_lifetime TINYINT(1) NOT NULL DEFAULT 0,
      auto_renewal TINYINT(1) NOT NULL DEFAULT 0,
      trial_days INT UNSIGNED NOT NULL DEFAULT 0,
      trial_start_date DATE NULL,
      trial_end_date DATE NULL,
      payment_status ENUM('paid', 'pending', 'unpaid') NOT NULL DEFAULT 'pending',
      subscription_status ENUM('active', 'pending', 'expired', 'suspended', 'inactive') NOT NULL DEFAULT 'pending',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by INT UNSIGNED NULL,
      updated_by INT UNSIGNED NULL,
      PRIMARY KEY (id),
      KEY idx_subscriptions_shop (gold_shop_id, id),
      KEY idx_subscriptions_plan (plan_id),
      KEY idx_subscriptions_expiry (subscription_status, end_date),
      CONSTRAINT fk_subscriptions_shop FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE RESTRICT,
      CONSTRAINT fk_subscriptions_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE RESTRICT,
      CONSTRAINT fk_subscriptions_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_subscriptions_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  const [subscriptionColumns] = await pool.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions'
       AND COLUMN_NAME IN ('trial_days', 'trial_start_date', 'trial_end_date', 'duration_days', 'is_lifetime', 'auto_renewal')`
  );
  const existingSubscriptionColumns = new Set(subscriptionColumns.map((column) => column.COLUMN_NAME));
  for (const [column, definition] of [
    ['trial_days', 'INT UNSIGNED NOT NULL DEFAULT 0'],
    ['trial_start_date', 'DATE NULL'],
    ['trial_end_date', 'DATE NULL'],
    ['duration_days', 'INT UNSIGNED NULL'],
    ['is_lifetime', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['auto_renewal', 'TINYINT(1) NOT NULL DEFAULT 0']
  ]) {
    if (!existingSubscriptionColumns.has(column)) {
      await pool.query(`ALTER TABLE subscriptions ADD COLUMN ${column} ${definition}`);
    }
  }
  const [subscriptionDurationColumns] = await pool.execute(
    "SHOW COLUMNS FROM subscriptions LIKE 'duration'"
  );
  if (subscriptionDurationColumns.length
    && !String(subscriptionDurationColumns[0].Type || '').includes('lifetime')) {
    await pool.query(
      "ALTER TABLE subscriptions MODIFY COLUMN duration ENUM('monthly','quarterly','half_yearly','yearly','days','lifetime') NOT NULL"
    );
  }
  const [subscriptionEndDateColumns] = await pool.execute(
    "SHOW COLUMNS FROM subscriptions LIKE 'end_date'"
  );
  if (subscriptionEndDateColumns.length && subscriptionEndDateColumns[0].Null !== 'YES') {
    await pool.query('ALTER TABLE subscriptions MODIFY COLUMN end_date DATE NULL');
  }
  const [subscriptionStatusColumns] = await pool.execute(
    "SHOW COLUMNS FROM subscriptions LIKE 'subscription_status'"
  );
  if (subscriptionStatusColumns.length
    && !String(subscriptionStatusColumns[0].Type || '').includes('inactive')) {
    await pool.query(
      "ALTER TABLE subscriptions MODIFY COLUMN subscription_status ENUM('active','pending','expired','suspended','inactive') NOT NULL DEFAULT 'pending'"
    );
  }
  await pool.execute(
    `UPDATE subscriptions
     SET is_lifetime = 1, auto_renewal = 0, end_date = NULL
     WHERE duration = 'lifetime'`
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      gold_shop_id INT UNSIGNED NOT NULL,
      subscription_id INT UNSIGNED NOT NULL,
      razorpay_order_id VARCHAR(64) NULL,
      transaction_id VARCHAR(120) NULL,
      amount DECIMAL(10, 2) NOT NULL,
      payment_method VARCHAR(50) NULL,
      payment_status ENUM('paid', 'pending', 'unpaid', 'failed', 'refunded', 'cancelled') NOT NULL DEFAULT 'pending',
      payment_date DATETIME NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by INT UNSIGNED NULL,
      updated_by INT UNSIGNED NULL,
      verified_by INT UNSIGNED NULL,
      verified_at DATETIME NULL,
      verification_remarks TEXT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_payments_transaction_id (transaction_id),
      UNIQUE KEY uq_payments_razorpay_order_id (razorpay_order_id),
      KEY idx_payments_shop (gold_shop_id, created_at),
      KEY idx_payments_subscription (subscription_id),
      KEY idx_payments_verified_by (verified_by),
      CONSTRAINT fk_payments_shop FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE RESTRICT,
      CONSTRAINT fk_payments_subscription FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE RESTRICT,
      CONSTRAINT fk_payments_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_payments_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_payments_verified_by FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  const [paymentColumns] = await pool.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
       AND COLUMN_NAME IN ('razorpay_order_id', 'verified_by', 'verified_at', 'verification_remarks')`
  );
  const existingPaymentColumns = new Set(paymentColumns.map((column) => column.COLUMN_NAME));
  for (const [column, definition] of [
    ['razorpay_order_id', 'VARCHAR(64) NULL'],
    ['verified_by', 'INT UNSIGNED NULL'],
    ['verified_at', 'DATETIME NULL'],
    ['verification_remarks', 'TEXT NULL']
  ]) {
    if (!existingPaymentColumns.has(column)) {
      await pool.query(`ALTER TABLE payments ADD COLUMN ${column} ${definition}`);
    }
  }
  const [paymentStatusColumns] = await pool.execute(
    `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
       AND COLUMN_NAME = 'payment_status'`
  );
  if (!String(paymentStatusColumns[0]?.COLUMN_TYPE || '').includes('cancelled')) {
    await pool.query(
      "ALTER TABLE payments MODIFY COLUMN payment_status ENUM('paid','pending','unpaid','failed','refunded','cancelled') NOT NULL DEFAULT 'pending'"
    );
  }
  const [verifiedByConstraints] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
       AND COLUMN_NAME = 'verified_by' AND REFERENCED_TABLE_NAME = 'users'`
  );
  if (!verifiedByConstraints.length) {
    await pool.query(
      'ALTER TABLE payments ADD CONSTRAINT fk_payments_verified_by FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL'
    );
  }
  const [razorpayOrderIndexes] = await pool.execute(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
       AND INDEX_NAME = 'uq_payments_razorpay_order_id'`
  );
  if (!razorpayOrderIndexes.length) {
    await pool.query('ALTER TABLE payments ADD UNIQUE KEY uq_payments_razorpay_order_id (razorpay_order_id)');
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gold_shop_subscription_orders (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      gold_shop_id INT UNSIGNED NOT NULL,
      plan_id INT UNSIGNED NOT NULL,
      duration ENUM('monthly', 'quarterly', 'half_yearly', 'yearly', 'days', 'lifetime') NOT NULL,
      duration_days INT UNSIGNED NULL,
      amount DECIMAL(10, 2) NOT NULL,
      razorpay_order_id VARCHAR(64) NOT NULL,
      razorpay_payment_id VARCHAR(64) NULL,
      order_status ENUM('created', 'paid') NOT NULL DEFAULT 'created',
      created_by INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      paid_at DATETIME NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_gold_shop_subscription_order (razorpay_order_id),
      UNIQUE KEY uq_gold_shop_subscription_payment (razorpay_payment_id),
      KEY idx_gold_shop_subscription_orders_shop (gold_shop_id, id),
      CONSTRAINT fk_gold_shop_subscription_orders_shop FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE RESTRICT,
      CONSTRAINT fk_gold_shop_subscription_orders_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE RESTRICT,
      CONSTRAINT fk_gold_shop_subscription_orders_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  const [orderDurationColumns] = await pool.execute(
    "SHOW COLUMNS FROM gold_shop_subscription_orders LIKE 'duration'"
  );
  if (orderDurationColumns.length && !String(orderDurationColumns[0].Type || '').includes('lifetime')) {
    await pool.query(
      "ALTER TABLE gold_shop_subscription_orders MODIFY COLUMN duration ENUM('monthly','quarterly','half_yearly','yearly','days','lifetime') NOT NULL"
    );
  }
  const [orderColumns] = await pool.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gold_shop_subscription_orders'
       AND COLUMN_NAME = 'duration_days'`
  );
  if (!orderColumns.length) {
    await pool.query('ALTER TABLE gold_shop_subscription_orders ADD COLUMN duration_days INT UNSIGNED NULL');
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS razorpay_subscription_plans (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      plan_id INT UNSIGNED NOT NULL,
      duration ENUM('monthly', 'quarterly', 'half_yearly', 'yearly') NOT NULL,
      amount_paise BIGINT UNSIGNED NOT NULL,
      razorpay_plan_id VARCHAR(64) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_razorpay_subscription_plan_price (plan_id, duration, amount_paise),
      UNIQUE KEY uq_razorpay_subscription_plan_id (razorpay_plan_id),
      CONSTRAINT fk_razorpay_subscription_plan_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gold_shop_recurring_subscriptions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      gold_shop_id INT UNSIGNED NOT NULL,
      plan_id INT UNSIGNED NOT NULL,
      duration ENUM('monthly', 'quarterly', 'half_yearly', 'yearly') NOT NULL,
      amount DECIMAL(10, 2) NOT NULL,
      razorpay_plan_id VARCHAR(64) NOT NULL,
      razorpay_subscription_id VARCHAR(64) NOT NULL,
      local_subscription_id INT UNSIGNED NULL,
      trial_days INT UNSIGNED NOT NULL DEFAULT 0,
      trial_start_date DATE NULL,
      trial_end_date DATE NULL,
      first_charge_date DATE NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'created',
      cancel_at_cycle_end TINYINT(1) NOT NULL DEFAULT 0,
      created_by INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_gold_shop_recurring_razorpay_subscription (razorpay_subscription_id),
      KEY idx_gold_shop_recurring_subscription_shop (gold_shop_id, id),
      KEY idx_gold_shop_recurring_subscription_local (local_subscription_id),
      CONSTRAINT fk_gold_shop_recurring_subscription_shop FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE RESTRICT,
      CONSTRAINT fk_gold_shop_recurring_subscription_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE RESTRICT,
      CONSTRAINT fk_gold_shop_recurring_subscription_local FOREIGN KEY (local_subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL,
      CONSTRAINT fk_gold_shop_recurring_subscription_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS razorpay_webhook_events (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      event_id VARCHAR(100) NOT NULL,
      event_type VARCHAR(80) NOT NULL,
      processed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_razorpay_webhook_event_id (event_id)
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gold_shop_activity_logs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      gold_shop_id INT UNSIGNED NULL,
      actor_id INT UNSIGNED NULL,
      action VARCHAR(100) NOT NULL,
      details JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_gold_shop_activity (gold_shop_id, created_at),
      CONSTRAINT fk_gold_shop_activity_shop FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE SET NULL,
      CONSTRAINT fk_gold_shop_activity_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gold_shop_documents (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      gold_shop_id INT UNSIGNED NOT NULL,
      document_type VARCHAR(40) NOT NULL,
      original_name VARCHAR(255) NOT NULL,
      storage_key VARCHAR(50) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size INT UNSIGNED NOT NULL,
      uploaded_by INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_gold_shop_documents_shop (gold_shop_id, id),
      CONSTRAINT fk_gold_shop_documents_shop FOREIGN KEY (gold_shop_id) REFERENCES gold_shops(id) ON DELETE RESTRICT,
      CONSTRAINT fk_gold_shop_documents_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);

  for (const plan of DEFAULT_PLANS) {
    const monthly = plan.monthly;
    await pool.execute(
      `INSERT INTO subscription_plans
         (plan_name, monthly_price, quarterly_price, yearly_price, max_branches, max_staff, features, status)
       VALUES (?, ?, ?, ?, NULL, NULL, ?, 'active')
       ON DUPLICATE KEY UPDATE plan_name = VALUES(plan_name)`,
      [plan.name, monthly, monthly * 3, monthly * 12, JSON.stringify(plan.features)]
    );
  }
}

async function logActivity(connection, shopId, actorId, action, details) {
  await connection.execute(
    `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
     VALUES (?, ?, ?, ?)`,
    [shopId || null, actorId || null, action, JSON.stringify(details || {})]
  );
}

async function expireSubscriptions() {
  if (expiryCheckPromise) return expiryCheckPromise;
  expiryCheckPromise = (async () => {
    await pool.execute(
      `UPDATE subscriptions sub
       JOIN subscription_plans sp ON sp.id = sub.plan_id
       SET sub.trial_days = sub.duration_days,
           sub.trial_start_date = COALESCE(sub.trial_start_date, sub.start_date),
           sub.trial_end_date = COALESCE(sub.trial_end_date, DATE_SUB(sub.end_date, INTERVAL 1 DAY)),
           sub.subscription_status = 'active'
       WHERE sp.plan_type = 'trial' AND sub.duration = 'days'
         AND sub.duration_days > 0 AND sub.trial_days = 0
         AND sub.is_lifetime = 0
         AND sub.subscription_status IN ('active', 'pending')
         AND sub.end_date > CURRENT_DATE()`
    );
    await pool.execute(
      `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
       SELECT gold_shop_id, NULL, 'subscription.expired', JSON_OBJECT('subscription_id', id)
       FROM subscriptions
        WHERE is_lifetime = 0
          AND subscription_status IN ('active', 'pending', 'suspended')
         AND end_date <= CURRENT_DATE()`
    );
    await pool.execute(
      `UPDATE subscriptions
       SET subscription_status = 'expired'
      WHERE is_lifetime = 0
        AND subscription_status IN ('active', 'pending', 'suspended')
         AND end_date <= CURRENT_DATE()`
    );
    await pool.execute(
      `INSERT INTO gold_shop_activity_logs (gold_shop_id, actor_id, action, details)
       SELECT s.id, NULL, 'shop.deactivated_after_expiry', JSON_OBJECT()
       FROM gold_shops s
       WHERE s.deleted_at IS NULL AND s.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM subscriptions sub
         WHERE sub.gold_shop_id = s.id AND sub.subscription_status = 'active'
           AND (
               (sub.is_lifetime = 1 AND sub.payment_status = 'paid')
               OR (sub.is_lifetime = 0 AND sub.payment_status = 'paid' AND sub.end_date > CURRENT_DATE())
               OR (sub.is_lifetime = 0 AND sub.trial_days > 0 AND sub.payment_status IN ('pending', 'unpaid')
               AND sub.trial_start_date <= CURRENT_DATE() AND sub.trial_end_date >= CURRENT_DATE())
           )
         )`
    );
    await pool.execute(
      `UPDATE gold_shops s
       SET s.status = 'inactive'
       WHERE s.deleted_at IS NULL AND s.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM subscriptions sub
         WHERE sub.gold_shop_id = s.id AND sub.subscription_status = 'active'
           AND (
               (sub.is_lifetime = 1 AND sub.payment_status = 'paid')
               OR (sub.is_lifetime = 0 AND sub.payment_status = 'paid' AND sub.end_date > CURRENT_DATE())
               OR (sub.is_lifetime = 0 AND sub.trial_days > 0 AND sub.payment_status IN ('pending', 'unpaid')
               AND sub.trial_start_date <= CURRENT_DATE() AND sub.trial_end_date >= CURRENT_DATE())
           )
         )`
    );
    await pool.execute(
      `UPDATE users u
       SET u.status = 'inactive'
       WHERE u.status = 'active'
         AND EXISTS (
           SELECT 1
           FROM gold_shops gs
           WHERE gs.owner_user_id = u.user_id AND gs.deleted_at IS NULL
             AND gs.status = 'inactive' AND gs.approved_at IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM subscriptions sub
               WHERE sub.gold_shop_id = gs.id AND sub.subscription_status = 'active'
                 AND (
                   (sub.is_lifetime = 1 AND sub.payment_status = 'paid')
                   OR (sub.is_lifetime = 0 AND sub.payment_status = 'paid' AND sub.end_date > CURRENT_DATE())
                   OR (sub.is_lifetime = 0 AND sub.trial_days > 0 AND sub.payment_status IN ('pending', 'unpaid')
                     AND sub.trial_start_date <= CURRENT_DATE() AND sub.trial_end_date >= CURRENT_DATE())
                 )
             )
         )
         AND NOT EXISTS (
           SELECT 1
           FROM gold_shops active_shop
           JOIN subscriptions active_sub ON active_sub.gold_shop_id = active_shop.id
           WHERE active_shop.owner_user_id = u.user_id AND active_shop.deleted_at IS NULL
             AND active_shop.status = 'active' AND active_sub.subscription_status = 'active'
             AND (
               (active_sub.is_lifetime = 1 AND active_sub.payment_status = 'paid')
               OR (active_sub.is_lifetime = 0 AND active_sub.payment_status = 'paid' AND active_sub.end_date > CURRENT_DATE())
               OR (active_sub.is_lifetime = 0 AND active_sub.trial_days > 0 AND active_sub.payment_status IN ('pending', 'unpaid')
                 AND active_sub.trial_start_date <= CURRENT_DATE() AND active_sub.trial_end_date >= CURRENT_DATE())
             )
         )`
    );
  })();
  try {
    await expiryCheckPromise;
  } finally {
    expiryCheckPromise = null;
  }
}

async function startSubscriptionExpiryJob() {
  await expireSubscriptions();
  if (subscriptionExpiryTimer) return;
  subscriptionExpiryTimer = setInterval(() => {
    expireSubscriptions().catch((error) => {
      console.error('Subscription expiry check failed:', error);
    });
  }, 60 * 60 * 1000);
  subscriptionExpiryTimer.unref();
}

async function startSubscriptionExpiryJob() {
  await expireSubscriptions();
  if (subscriptionExpiryTimer) return;
  subscriptionExpiryTimer = setInterval(() => {
    expireSubscriptions().catch((error) => {
      console.error('Subscription expiry check failed:', error);
    });
  }, 60 * 60 * 1000);
  subscriptionExpiryTimer.unref();
}

function latestSubscriptionJoin() {
  return `LEFT JOIN subscriptions sub
            ON sub.id = (SELECT MAX(s2.id) FROM subscriptions s2 WHERE s2.gold_shop_id = gs.id)
          LEFT JOIN subscription_plans sp ON sp.id = sub.plan_id`;
}

function shopWhere(filters, values) {
  const conditions = ['gs.deleted_at IS NULL'];
  const query = String(filters.search || '').trim();
  if (query) {
    const term = `%${query}%`;
    conditions.push('(gs.shop_name LIKE ? OR gs.shop_code LIKE ? OR gs.owner_name LIKE ? OR gs.mobile LIKE ?)');
    values.push(term, term, term, term);
  }
  if (filters.status && filters.status !== 'all') {
    conditions.push('gs.status = ?');
    values.push(filters.status);
  }
  if (filters.planId) {
    conditions.push('sub.plan_id = ?');
    values.push(filters.planId);
  }
  return conditions.join(' AND ');
}

async function listGoldShops({ search, status, planId, page, pageSize }) {
  await expireSubscriptions();
  const values = [];
  const where = shopWhere({ search, status, planId }, values);
  const offset = (page - 1) * pageSize;
  const [shops] = await pool.execute(
    `SELECT gs.id, gs.shop_uuid, gs.shop_code, gs.shop_name, gs.owner_name, gs.mobile,
            gs.email, gs.city, gs.district, gs.state, gs.status, gs.approval_status, gs.max_branches, gs.max_staff,
            gs.approved_at, gs.created_at, sub.id AS subscription_id, sub.duration, sub.duration_days, sub.amount,
            sub.start_date, sub.end_date, sub.end_date AS subscription_expiry, sub.is_lifetime, sub.auto_renewal,
            sub.trial_days, sub.trial_start_date, sub.trial_end_date,
            DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS database_date,
            sub.payment_status, sub.subscription_status, sub.plan_id, sp.plan_name, sp.plan_type,
            current_payment.id AS current_payment_id,
            current_payment.payment_status AS current_payment_status,
            (sub.start_date <= CURRENT_DATE() AND (sub.is_lifetime = 1 OR sub.end_date > CURRENT_DATE())) AS subscription_is_current
     FROM gold_shops gs
     ${latestSubscriptionJoin()}
     LEFT JOIN payments current_payment
       ON current_payment.id = (
         SELECT MAX(p2.id) FROM payments p2
         WHERE p2.gold_shop_id = gs.id AND p2.subscription_id = sub.id
       )
     WHERE ${where}
     ORDER BY gs.created_at DESC, gs.id DESC
     LIMIT ? OFFSET ?`,
    [...values, pageSize, offset]
  );
  const shopsWithPlanType = shops.map((shop) => ({
    ...shop,
    ...getSubscriptionAccountPlan(shop)
  }));
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) AS total FROM gold_shops gs ${latestSubscriptionJoin()} WHERE ${where}`,
    values
  );
  const [summaryRows] = await pool.execute(
    `SELECT COUNT(*) AS total_shops,
            SUM(status = 'active') AS active_shops,
            SUM(status = 'inactive') AS inactive_shops,
            SUM(status = 'pending') AS pending_shops,
            SUM(status = 'suspended') AS suspended_shops
     FROM gold_shops WHERE deleted_at IS NULL`
  );
  const [expiredRows] = await pool.execute(
    `SELECT COUNT(*) AS expired_subscriptions
     FROM subscriptions sub
     JOIN gold_shops gs ON gs.id = sub.gold_shop_id
     WHERE gs.deleted_at IS NULL AND sub.subscription_status = 'expired'`
  );
  const total = Number(countRows[0]?.total || 0);
  const summary = summaryRows[0] || {};
  return {
    shops: shopsWithPlanType,
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    summary: {
      total_shops: Number(summary.total_shops || 0),
      active_shops: Number(summary.active_shops || 0),
      inactive_shops: Number(summary.inactive_shops || 0),
      pending_shops: Number(summary.pending_shops || 0),
      suspended_shops: Number(summary.suspended_shops || 0),
      expired_subscriptions: Number(expiredRows[0]?.expired_subscriptions || 0)
    }
  };
}

async function getSubscriptionPlans() {
  const [plans] = await pool.execute(
    `SELECT id, plan_name, plan_type, trial_days, trial_amount,
            monthly_price, quarterly_price, half_yearly_price, yearly_price,
            duration_days, days_price, lifetime_price, free_trial_days,
            max_branches, max_staff, features, status
     FROM subscription_plans WHERE status = 'active' ORDER BY id`
  );
  return plans.map((plan) => ({
    ...plan,
    plan_type: plan.plan_type || 'live',
    trial_days: Number(plan.trial_days || 0),
    trial_amount: Number(plan.trial_amount || 0),
    monthly_price: Number(plan.monthly_price),
    quarterly_price: Number(plan.quarterly_price),
    half_yearly_price: Number(plan.half_yearly_price || plan.quarterly_price),
    yearly_price: Number(plan.yearly_price),
    duration_days: plan.duration_days == null ? null : Number(plan.duration_days),
    days_price: plan.days_price == null ? null : Number(plan.days_price),
    lifetime_price: plan.lifetime_price == null ? null : Number(plan.lifetime_price),
    features: typeof plan.features === 'string' ? JSON.parse(plan.features) : (plan.features || [])
  }));
}

async function getGoldShopDetails(id) {
  await expireSubscriptions();
  const [shops] = await pool.execute(
    `SELECT gs.*, owner.user_id AS owner_user_uuid,
            owner.username AS owner_username, owner.email AS owner_email,
            creator.username AS created_by_name, updater.username AS updated_by_name,
            sub.id AS current_subscription_id, sub.plan_id, sp.plan_name, sub.duration, sub.duration_days,
            sp.plan_type,
            sub.amount AS subscription_amount, sub.start_date, sub.end_date,
            sub.is_lifetime, sub.auto_renewal,
            sub.trial_days, sub.trial_start_date, sub.trial_end_date,
            DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS database_date,
            sub.payment_status, sub.subscription_status,
            (sub.start_date <= CURRENT_DATE() AND (sub.is_lifetime = 1 OR sub.end_date > CURRENT_DATE())) AS subscription_is_current
     FROM gold_shops gs
     ${latestSubscriptionJoin()}
     LEFT JOIN users owner ON owner.user_id = gs.owner_user_id
     LEFT JOIN users creator ON creator.user_id = gs.created_by
     LEFT JOIN users updater ON updater.user_id = gs.updated_by
     WHERE gs.id = ? AND gs.deleted_at IS NULL`,
    [id]
  );
  if (!shops[0]) return null;
  const [subscriptions] = await pool.execute(
    `SELECT sub.id, sub.plan_id, sp.plan_name, sp.plan_type, sub.duration, sub.duration_days, sub.amount,
            sub.is_lifetime, sub.auto_renewal,
            sub.start_date, sub.end_date, sub.payment_status, sub.subscription_status,
            sub.created_at, creator.username AS created_by_name
     FROM subscriptions sub
     JOIN subscription_plans sp ON sp.id = sub.plan_id
     LEFT JOIN users creator ON creator.id = sub.created_by
     WHERE sub.gold_shop_id = ? ORDER BY sub.id DESC`,
    [id]
  );
  const [payments] = await pool.execute(
    `SELECT p.id, p.subscription_id, p.transaction_id, p.razorpay_order_id,
            p.amount, p.payment_method, p.payment_status, p.payment_date, p.created_at,
            p.verified_by, p.verified_at, p.verification_remarks,
            creator.username AS created_by_name, verifier.username AS verified_by_name
     FROM payments p
     LEFT JOIN users creator ON creator.id = p.created_by
     LEFT JOIN users verifier ON verifier.id = p.verified_by
     WHERE p.gold_shop_id = ? ORDER BY p.id DESC`,
    [id]
  );
  const [activity] = await pool.execute(
    `SELECT l.id, l.action, l.details, l.created_at, actor.username AS actor_name
     FROM gold_shop_activity_logs l
     LEFT JOIN users actor ON actor.id = l.actor_id
     WHERE l.gold_shop_id = ? ORDER BY l.id DESC LIMIT 50`,
    [id]
  );
  const [documents] = await pool.execute(
    `SELECT id, document_type, original_name, mime_type, file_size, created_at
     FROM gold_shop_documents WHERE gold_shop_id = ? ORDER BY id`,
    [id]
  );
  return {
    ...shops[0],
    ...getSubscriptionAccountPlan(shops[0]),
    ...getSubscriptionAccountPlan(shops[0]),
    subscriptions,
    payments,
    activity,
    documents
  };
}

async function insertGoldShopDocuments(connection, shopId, documents, actorId) {
  for (const document of documents) {
    await connection.execute(
      `INSERT INTO gold_shop_documents
         (gold_shop_id, document_type, original_name, storage_key, mime_type, file_size, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [shopId, document.document_type, document.original_name, document.storage_key,
        document.mime_type, document.file_size, actorId]
    );
  }
}

function firstTwoLetters(value, fallback) {
  const letters = String(value || '').match(/[A-Za-z]/g) || [];
  const prefix = letters.join('').slice(0, 2).toUpperCase();
  return prefix ? prefix.padEnd(2, 'X') : fallback;
}

function generateShopCode(shopName, username, shopId) {
  return `${firstTwoLetters(shopName, 'SH')}${firstTwoLetters(username, 'OW')}${String(shopId).padStart(3, '0')}`;
}

async function createGoldShop(input, actorId, documents = [], actorUserId = actorId) {
  const connection = await pool.getConnection();
  let shopId;
  let committed = false;
  let aadhaarLockName = null;
  try {
    await connection.beginTransaction();
    let pendingPasswordHash = null;
    if (input.credentials) {
      const [existingUsers] = await connection.execute(
        'SELECT user_id FROM users WHERE email = ? OR phone = ? OR username = ? LIMIT 1 FOR UPDATE',
        [input.email, input.mobile, input.credentials.username]
      );
      if (existingUsers.length) {
        throw new GoldShopError(409, 'The login email, mobile number, or username is already registered');
      }
      const [pendingCredentials] = await connection.execute(
        'SELECT gold_shop_id FROM gold_shop_pending_credentials WHERE username = ? LIMIT 1 FOR UPDATE',
        [input.credentials.username]
      );
      if (pendingCredentials.length) {
        throw new GoldShopError(409, 'This login username is already registered for another pending shop');
      }
      pendingPasswordHash = await bcrypt.hash(input.credentials.password, 12);
    }
    aadhaarLockName = await acquireAadhaarLock(connection, input.aadhaar_number);
    await assertAadhaarAvailable(connection, input.aadhaar_number);
    const shopUuid = crypto.randomUUID();
    const temporaryCode = `TMP-${crypto.randomUUID()}`;
    const [shopResult] = await connection.execute(
      `INSERT INTO gold_shops
         (shop_uuid, shop_code, shop_name, owner_name, mobile, email, gst_number,
          address, city, district, state, pincode, status, notes, max_branches, max_staff, created_by, updated_by,
          aadhaar_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [shopUuid, temporaryCode, input.shop_name, input.owner_name, input.mobile, input.email,
        input.gst_number, input.address, input.city, input.district, input.state, input.pincode, input.status,
        input.notes, input.max_branches, input.max_staff, actorUserId, actorUserId, input.aadhaar_number]
    );
    shopId = shopResult.insertId;
    const shopCode = generateShopCode(input.shop_name, input.credentials?.username || input.owner_name, shopId);
    await connection.execute(
      'UPDATE gold_shops SET shop_code = ?, owner_user_id = ? WHERE id = ?',
      [shopCode, null, shopId]
    );
    if (pendingPasswordHash) {
      await connection.execute(
        `INSERT INTO gold_shop_pending_credentials (gold_shop_id, username, password_hash)
         VALUES (?, ?, ?)`,
        [shopId, input.credentials.username, pendingPasswordHash]
      );
    }

    await insertSubscription(connection, shopId, input.subscription, actorId, true);
    await insertGoldShopDocuments(connection, shopId, documents, actorId);
    await logActivity(connection, shopId, actorId, 'shop.created', {
      shop_code: shopCode,
      documents_uploaded: documents.length,
      document_consent: Boolean(input.document_consent)
    });
    await connection.commit();
    committed = true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    try {
      await releaseAadhaarLock(connection, aadhaarLockName);
    } finally {
      connection.release();
    }
  }
  try {
    return await getGoldShopDetails(shopId);
  } catch (error) {
    if (committed) error.uploadCommitted = true;
    throw error;
  }
}

function calculateTrialEndDate(startDate, trialDays) {
  if (!Number.isSafeInteger(trialDays) || trialDays < 1) return null;
  const parts = dateParts(startDate);
  if (!parts) throw new GoldShopError(400, 'Subscription trial start date is invalid');
  const [year, month, day] = parts;
  const end = new Date(Date.UTC(year, month - 1, day + trialDays - 1));
  if (!Number.isFinite(end.getTime()) || end.getUTCFullYear() > 9999) {
    throw new GoldShopError(409, 'The subscription trial period is too long');
  }
  const result = end.toISOString().slice(0, 10);
  return result;
}

function calculatePaidStartDate(startDate, trialDays) {
  if (!Number.isSafeInteger(trialDays) || trialDays < 0) {
    throw new GoldShopError(400, 'Subscription trial days are invalid');
  }
  if (!trialDays) return startDate;
  const parts = dateParts(startDate);
  if (!parts) throw new GoldShopError(400, 'Subscription trial start date is invalid');
  const [year, month, day] = parts;
  const paidStart = new Date(Date.UTC(year, month - 1, day + trialDays));
  if (!Number.isFinite(paidStart.getTime()) || paidStart.getUTCFullYear() > 9999) {
    throw new GoldShopError(409, 'The subscription trial period is too long');
  }
  return paidStart.toISOString().slice(0, 10);
}

async function insertSubscription(connection, shopId, input, actorId, applyPlanTrial = false) {
  const [plans] = await connection.execute(
    `SELECT id, plan_name, plan_type, trial_days, trial_amount,
            monthly_price, quarterly_price, half_yearly_price, yearly_price,
            duration_days, days_price, lifetime_price, free_trial_days
     FROM subscription_plans WHERE id = ? AND status = 'active' FOR UPDATE`,
    [input.plan_id]
  );
  const plan = plans[0];
  if (!plan) throw new GoldShopError(400, 'Select an active subscription plan');
  const amount = getPlanPrice(plan, input.duration);
  const isTrialPlan = plan.plan_type === 'trial';
  const isLifetime = plan.plan_type === 'lifetime';
  const durationDays = input.duration === 'days'
    ? Number(isTrialPlan ? plan.trial_days : plan.duration_days)
    : null;
  const trialDays = isTrialPlan
    ? Number(plan.trial_days)
    : applyPlanTrial && !isLifetime ? Number(plan.free_trial_days || 0) : 0;
  const trialEndDate = trialDays ? calculateTrialEndDate(input.start_date, trialDays) : null;
  const subscriptionStartDate = isTrialPlan
    ? input.start_date
    : isLifetime ? input.start_date : calculatePaidStartDate(input.start_date, trialDays);
  const endDate = isLifetime
    ? null
    : isTrialPlan
    ? calculateEndDate(subscriptionStartDate, input.duration, durationDays)
    : input.end_date || calculateEndDate(subscriptionStartDate, input.duration, durationDays);
  if (!isLifetime && (!dateParts(endDate) || endDate <= subscriptionStartDate)) {
    throw new GoldShopError(400, 'Subscription end date must be after its start date');
  }
  const [subscriptionResult] = await connection.execute(
    `INSERT INTO subscriptions
       (gold_shop_id, plan_id, duration, duration_days, amount, start_date, end_date,
        is_lifetime, auto_renewal, trial_days, trial_start_date, trial_end_date,
        payment_status, subscription_status, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [shopId, plan.id, input.duration, durationDays, amount, subscriptionStartDate, endDate,
      isLifetime ? 1 : 0, 0, trialDays, trialDays ? input.start_date : null, trialEndDate,
      trialDays ? 'active' : 'pending', actorId, actorId]
  );
  await connection.execute(
    `INSERT INTO payments
       (gold_shop_id, subscription_id, amount, payment_status, created_by, updated_by)
     VALUES (?, ?, ?, 'pending', ?, ?)`,
    [shopId, subscriptionResult.insertId, amount, actorId, actorId]
  );
  await logActivity(connection, shopId, actorId, 'subscription.created', {
    plan_id: plan.id,
    duration: input.duration,
    duration_days: durationDays,
    amount,
    start_date: subscriptionStartDate,
    end_date: endDate,
    trial_days: trialDays,
    trial_end_date: trialEndDate
  });
}

async function updateGoldShop(id, input, actorId, documents = [], actorUserId = actorId) {
  const connection = await pool.getConnection();
  let committed = false;
  let aadhaarLockName = null;
  try {
    await connection.beginTransaction();
    const [existingShops] = await connection.execute(
      'SELECT aadhaar_number FROM gold_shops WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [id]
    );
    if (!existingShops.length) {
      await connection.rollback();
      return null;
    }
    if (existingShops[0].aadhaar_number !== input.aadhaar_number) {
      aadhaarLockName = await acquireAadhaarLock(connection, input.aadhaar_number);
      await assertAadhaarAvailable(connection, input.aadhaar_number, id);
    }
    const [result] = await connection.execute(
      `UPDATE gold_shops
       SET shop_name = ?, owner_name = ?, mobile = ?, email = ?, gst_number = ?,
           address = ?, city = ?, district = ?, state = ?, pincode = ?, notes = ?,
           max_branches = ?, max_staff = ?, updated_by = ?, aadhaar_number = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [input.shop_name, input.owner_name, input.mobile, input.email, input.gst_number,
        input.address, input.city, input.district, input.state, input.pincode, input.notes,
        input.max_branches, input.max_staff, actorUserId, input.aadhaar_number, id]
    );
    if (!result.affectedRows) {
      await connection.rollback();
      return null;
    }
    await insertGoldShopDocuments(connection, id, documents, actorId);
    await logActivity(connection, id, actorId, 'shop.updated', {
      documents_uploaded: documents.length,
      document_consent: Boolean(input.document_consent)
    });
    await connection.commit();
    committed = true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    try {
      await releaseAadhaarLock(connection, aadhaarLockName);
    } finally {
      connection.release();
    }
  }
  try {
    return await getGoldShopDetails(id);
  } catch (error) {
    if (committed) error.uploadCommitted = true;
    throw error;
  }
}

async function getGoldShopDocument(shopId, documentId) {
  const [documents] = await pool.execute(
    `SELECT id, document_type, original_name, storage_key, mime_type, file_size
     FROM gold_shop_documents WHERE id = ? AND gold_shop_id = ?`,
    [documentId, shopId]
  );
  return documents[0] || null;
}

async function updateGoldShopStatus(id, status, actorId, actorUserId = actorId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [shops] = await connection.execute(
      'SELECT id, approved_at, owner_user_id FROM gold_shops WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [id]
    );
    const shop = shops[0];
    if (!shop) {
      await connection.rollback();
      return null;
    }
    const [subscriptions] = await connection.execute(
      `SELECT id, payment_status, subscription_status, is_lifetime,
              start_date <= CURRENT_DATE()
                AND (is_lifetime = 1 OR end_date > CURRENT_DATE()) AS is_current
       FROM subscriptions WHERE gold_shop_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [id]
    );
    const subscription = subscriptions[0];
    if (status === 'active') {
      if (!shop.approved_at || !shop.owner_user_id) {
        throw new GoldShopError(409, 'Use Approve after payment confirmation to activate a new shop');
      }
      if (!subscription || subscription.payment_status !== 'paid' || !subscription.is_current) {
        throw new GoldShopError(409, 'A shop can be activated only with a paid subscription in its current term');
      }
    }
    await connection.execute('UPDATE gold_shops SET status = ?, updated_by = ? WHERE id = ?', [status, actorUserId, id]);
    if (subscription && status === 'suspended') {
      await connection.execute(
        "UPDATE subscriptions SET subscription_status = 'suspended', updated_by = ? WHERE id = ?",
        [actorId, subscription.id]
      );
    } else if (subscription && status === 'inactive') {
      await connection.execute(
        "UPDATE subscriptions SET subscription_status = 'inactive', updated_by = ? WHERE id = ?",
        [actorId, subscription.id]
      );
    } else if (subscription && status === 'active') {
      await connection.execute(
        "UPDATE subscriptions SET subscription_status = 'active', updated_by = ? WHERE id = ?",
        [actorId, subscription.id]
      );
      await connection.execute(
        "UPDATE users SET status = 'active', updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
        [actorUserId, shop.owner_user_id]
      );
    }
    if (shop.owner_user_id && ['inactive', 'suspended'].includes(status)) {
      await connection.execute(
        "UPDATE users SET status = 'inactive', updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
        [actorUserId, shop.owner_user_id]
      );
    }
    await logActivity(connection, id, actorId, 'shop.status_changed', { status });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return getGoldShopDetails(id);
}

async function approveGoldShop(id, actorId, actorUserId = actorId) {
  const connection = await pool.getConnection();
  let credentials = null;
  try {
    await connection.beginTransaction();
    const [shops] = await connection.execute(
      'SELECT * FROM gold_shops WHERE id=? AND deleted_at IS NULL FOR UPDATE',
      [id]
    );
    const shop = shops[0];
    if (!shop) {
      await connection.rollback();
      return null;
    }
    if ((shop.approval_status || 'pending') !== 'pending') {
      throw new GoldShopError(409, `This shop has already been ${shop.approval_status}`);
    }

    if (!shop.email) {
      throw new GoldShopError(400, 'A shop email address is required to create login access');
    }

    let ownerUserId = shop.owner_user_id;
    if (!ownerUserId) {
      const normalizedEmail = shop.email.trim().toLowerCase();
      const [pendingRows] = await connection.execute(
        'SELECT username, password_hash FROM gold_shop_pending_credentials WHERE gold_shop_id = ? FOR UPDATE',
        [id]
      );
      const pending = pendingRows[0];
      if (pending) {
        const [existingUsers] = await connection.execute(
          'SELECT user_id FROM users WHERE email = ? OR phone = ? OR username = ? LIMIT 1 FOR UPDATE',
          [normalizedEmail, shop.mobile, pending.username]
        );
        if (existingUsers.length) {
          throw new GoldShopError(409, 'The login email, mobile number, or username is already registered');
        }
        const ownerUserUuid = crypto.randomUUID();
        await connection.execute(
          `INSERT INTO users
           (user_id, username, name, email, phone, gold_shop_id, password_hash, role, status, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', 'active', ?, ?)`,
          [
            ownerUserUuid, pending.username, shop.owner_name, normalizedEmail, shop.mobile,
            id, pending.password_hash, actorUserId, actorUserId
          ]
        );
        ownerUserId = ownerUserUuid;
        credentials = { identifier: normalizedEmail };
      } else {
        const [existingUsers] = await connection.execute(
          'SELECT user_id FROM users WHERE email = ? OR phone = ? LIMIT 1 FOR UPDATE',
          [normalizedEmail, shop.mobile]
        );
        if (existingUsers.length) {
          throw new GoldShopError(409, 'The shop login conflicts with an existing user account');
        }
        const temporaryPassword = `${crypto.randomBytes(5).toString('hex').replace(/[^A-Za-z0-9]/g, 'A')}@123`;
        const passwordHash = await bcrypt.hash(temporaryPassword, 12);
        const ownerUserUuid = crypto.randomUUID();
        await connection.execute(
          `INSERT INTO users
           (user_id, username, name, email, phone, gold_shop_id, password_hash, role, status, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', 'active', ?, ?)`,
          [
            ownerUserUuid, shop.owner_name, shop.owner_name, normalizedEmail, shop.mobile,
            id, passwordHash, actorUserId, actorUserId
          ]
        );
        ownerUserId = ownerUserUuid;
        credentials = { identifier: normalizedEmail, temporaryPassword };
      }
    } else {
      const [existingOwner] = await connection.execute(
        'SELECT user_id FROM users WHERE user_id = ? FOR UPDATE',
        [ownerUserId]
      );
      if (!existingOwner.length) {
        throw new GoldShopError(409, 'The linked shop admin account no longer exists');
      }
      await connection.execute(
        "UPDATE users SET role='admin', status='active', gold_shop_id=?, updated_by=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?",
        [id, actorUserId, ownerUserId]
      );
    }
    await connection.execute('DELETE FROM gold_shop_pending_credentials WHERE gold_shop_id = ?', [id]);

    await connection.execute(
      `UPDATE gold_shops
       SET approval_status='approved', owner_user_id=?, approved_at=CURRENT_TIMESTAMP, updated_by=?
       WHERE id=?`,
      [ownerUserId, actorUserId, id]
    );
    await logActivity(connection, id, actorId, 'shop.approved', {
      owner_user_id: ownerUserId,
      login_created: Boolean(credentials)
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { shop: await getGoldShopDetails(id), credentials };
}

async function rejectGoldShop(id, actorId, actorUserId = actorId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [shops] = await connection.execute(
      'SELECT id, approval_status FROM gold_shops WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [id]
    );
    const shop = shops[0];
    if (!shop) {
      await connection.rollback();
      return null;
    }
    if ((shop.approval_status || 'pending') !== 'pending') {
      throw new GoldShopError(409, `This shop has already been ${shop.approval_status}`);
    }
    await connection.execute(
      `UPDATE gold_shops
       SET approval_status = 'rejected', status = 'inactive', updated_by = ?
       WHERE id = ?`,
      [actorUserId, id]
    );
    await connection.execute('DELETE FROM gold_shop_pending_credentials WHERE gold_shop_id = ?', [id]);
    await logActivity(connection, id, actorId, 'shop.rejected', {});
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return getGoldShopDetails(id);
}

async function softDeleteGoldShop(id, actorId, actorUserId = actorId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `UPDATE gold_shops
       SET deleted_at = CURRENT_TIMESTAMP, status = 'inactive', updated_by = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [actorUserId, id]
    );
    if (!result.affectedRows) {
      await connection.rollback();
      return false;
    }
    await logActivity(connection, id, actorId, 'shop.deleted', {});
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function addSubscription(shopId, input, actorId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [shops] = await connection.execute(
      'SELECT id FROM gold_shops WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [shopId]
    );
    if (!shops[0]) {
      await connection.rollback();
      return null;
    }
    await insertSubscription(connection, shopId, input, actorId);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return getGoldShopDetails(shopId);
}

async function confirmGoldShopPayment(shopId, paymentId, input, actorId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [shops] = await connection.execute(
      'SELECT id FROM gold_shops WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
      [shopId]
    );
    if (!shops[0]) {
      await connection.rollback();
      return null;
    }

    const [subscriptions] = await connection.execute(
      `SELECT id, payment_status,
              (is_lifetime = 1 OR end_date > CURRENT_DATE()) AS is_unexpired
       FROM subscriptions WHERE gold_shop_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [shopId]
    );
    const subscription = subscriptions[0];
    if (!subscription) throw new GoldShopError(409, 'Record a subscription before confirming payment');
    if (!subscription.is_unexpired) {
      throw new GoldShopError(409, 'This subscription has expired; record a current subscription before confirming payment');
    }

    const [payments] = await connection.execute(
      `SELECT id, subscription_id, payment_status, amount FROM payments
       WHERE id = ? AND gold_shop_id = ? FOR UPDATE`,
      [paymentId, shopId]
    );
    const payment = payments[0];
    if (!payment || Number(payment.subscription_id) !== Number(subscription.id)) {
      throw new GoldShopError(409, 'Only the latest subscription payment can be confirmed');
    }
    if (!['pending', 'unpaid'].includes(payment.payment_status)
      || !['pending', 'unpaid'].includes(subscription.payment_status)) {
      throw new GoldShopError(409, 'Only a pending subscription payment can be verified');
    }

    await connection.execute(
      `UPDATE payments
       SET transaction_id = ?, payment_method = ?, payment_status = 'paid',
           payment_date = COALESCE(payment_date, CURRENT_TIMESTAMP), updated_by = ?,
           verified_by = ?, verified_at = CURRENT_TIMESTAMP, verification_remarks = ?
       WHERE id = ?`,
      [input.transactionId, input.paymentMethod, actorId, actorId,
        input.verificationRemarks || null, payment.id]
    );
    await connection.execute(
      `UPDATE subscriptions
       SET payment_status = 'paid',
           subscription_status = IF(is_lifetime = 1, 'active', subscription_status),
           auto_renewal = IF(is_lifetime = 1, 0, auto_renewal),
           updated_by = ?
       WHERE id = ?`,
      [actorId, subscription.id]
    );
    await logActivity(connection, shopId, actorId, 'subscription.payment_confirmed', {
      subscription_id: subscription.id,
      payment_id: payment.id,
      amount: payment.amount,
      transaction_id: input.transactionId,
      payment_method: input.paymentMethod,
      verification_remarks: input.verificationRemarks || null
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      throw new GoldShopError(409, 'This transaction/reference ID has already been recorded');
    }
    throw error;
  } finally {
    connection.release();
  }
  return getGoldShopDetails(shopId);
}

async function listShopPayments(shopId) {
  const [payments] = await pool.execute(
    `SELECT p.id, p.subscription_id, p.transaction_id, p.razorpay_order_id,
            p.amount, p.payment_method, p.payment_status, p.payment_date, p.created_at,
            p.verified_by, p.verified_at, p.verification_remarks,
            verifier.username AS verified_by_name
     FROM payments p
     LEFT JOIN users verifier ON verifier.id = p.verified_by
     WHERE p.gold_shop_id = ? ORDER BY p.id DESC`,
    [shopId]
  );
  return payments;
}

module.exports = {
  DEFAULT_PLANS,
  GoldShopError,
  approveGoldShop,
  rejectGoldShop,
  addSubscription,
  confirmGoldShopPayment,
  calculateEndDate,
  calculatePaidStartDate,
  calculateTrialEndDate,
  createGoldShop,
  expireSubscriptions,
  getGoldShopDocument,
  getGoldShopDetails,
  getPlanPrice,
  generateShopCode,
  getSubscriptionPlans,
  initializeSuperAdminGoldShopModule,
  isValidDate,
  listGoldShops,
  listShopPayments,
  softDeleteGoldShop,
  startSubscriptionExpiryJob,
  updateGoldShop,
  updateGoldShopStatus
};
