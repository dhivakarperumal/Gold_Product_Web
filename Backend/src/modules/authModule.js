const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { addDateRangeCondition } = require('../utils/dateRange');

const USER_COLUMNS = `
  id,
  user_id,
  username,
  name,
  email,
  phone,
  gold_shop_id,
  role,
  CASE WHEN status = 'active' THEN 'Active' ELSE 'Inactive' END AS status,
  created_by,
  updated_by,
  created_at,
  updated_at
`;

async function initializeAuthModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      username VARCHAR(150) NOT NULL,
      name VARCHAR(150) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      phone VARCHAR(20) NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      address TEXT NULL,
      profile_image VARCHAR(255) NULL,
      notification_preferences TEXT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'user',
      status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
      created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_users_created_by (created_by),
      CONSTRAINT fk_users_created_by_user_id FOREIGN KEY (created_by)
        REFERENCES users(user_id) ON DELETE SET NULL,
      CONSTRAINT fk_users_updated_by_user_id FOREIGN KEY (updated_by)
        REFERENCES users(user_id) ON DELETE SET NULL,
      UNIQUE KEY uq_users_user_id (user_id)
    )
  `);
  const [idColumns] = await pool.query("SHOW COLUMNS FROM users LIKE 'id'");
  const [userIdColumns] = await pool.query("SHOW COLUMNS FROM users LIKE 'user_id'");
  if (!idColumns.length || !/^varchar\(255\)$/i.test(userIdColumns[0]?.Type || '')) {
    throw new Error('The users table needs the UUID migration. Run the users UUID migration before starting the backend.');
  }
  const [nameColumns] = await pool.query("SHOW COLUMNS FROM users LIKE 'name'");
  const nameLength = Number(String(nameColumns[0]?.Type || '').match(/^varchar\((\d+)\)$/i)?.[1] || 0);
  if (nameLength < 150) {
    await pool.query('ALTER TABLE users MODIFY COLUMN name VARCHAR(150) NOT NULL');
  }
  const [usernameColumns] = await pool.query("SHOW COLUMNS FROM users LIKE 'username'");
  const usernameLength = Number(String(usernameColumns[0]?.Type || '').match(/^varchar\((\d+)\)$/i)?.[1] || 0);
  if (usernameLength < 150) {
    await pool.query('ALTER TABLE users MODIFY COLUMN username VARCHAR(150) NOT NULL');
  }
  for (const column of ['address', 'profile_image', 'notification_preferences']) {
    const [columns] = await pool.query(`SHOW COLUMNS FROM users LIKE '${column}'`);
    if (!columns.length) {
      await pool.query(`ALTER TABLE users ADD COLUMN ${column} TEXT NULL`);
    }
  }
  const [createdByColumns] = await pool.query("SHOW COLUMNS FROM users LIKE 'created_by'");
  if (!createdByColumns.length) {
    await pool.query(
      'ALTER TABLE users ADD COLUMN created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER status'
    );
  }
  const [updatedByColumns] = await pool.query("SHOW COLUMNS FROM users LIKE 'updated_by'");
  if (!updatedByColumns.length) {
    await pool.query(
      'ALTER TABLE users ADD COLUMN updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER created_by'
    );
  }
  await ensureUserAuditIndex('created_by', 'idx_users_created_by');
  await ensureUserAuditForeignKey('created_by', 'fk_users_created_by_user_id');
  await ensureUserAuditForeignKey('updated_by', 'fk_users_updated_by_user_id');
  const [uuidTriggers] = await pool.execute(
    `SELECT TRIGGER_NAME FROM information_schema.TRIGGERS
     WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = 'users'
       AND TRIGGER_NAME = 'bi_users_uuid'`
  );
  if (!uuidTriggers.length) {
    await pool.query(`
      CREATE TRIGGER bi_users_uuid
      BEFORE INSERT ON users
      FOR EACH ROW
      SET NEW.user_id = IF(NEW.user_id IS NULL OR NEW.user_id = '', UUID(), NEW.user_id)
    `);
  }
}

async function ensureUserAuditIndex(column, indexName) {
  const [indexes] = await pool.execute(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = ?`,
    [column]
  );
  if (!indexes.length) {
    await pool.query(`CREATE INDEX \`${indexName}\` ON users (\`${column}\`)`);
  }
}

async function ensureUserAuditForeignKey(column, constraintName) {
  const [orphanedUsers] = await pool.execute(
    `SELECT account.id FROM users account
     LEFT JOIN users audit_user ON audit_user.user_id = account.\`${column}\`
     WHERE account.\`${column}\` IS NOT NULL AND audit_user.user_id IS NULL
     LIMIT 1`
  );
  if (orphanedUsers.length) {
    throw new Error(`Cannot link users.${column} for user ${orphanedUsers[0].id}: the user_id does not exist`);
  }
  const [foreignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
       AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'
       AND REFERENCED_COLUMN_NAME = 'user_id'`,
    [column]
  );
  if (!foreignKeys.length) {
    await pool.query(
      `ALTER TABLE users ADD CONSTRAINT \`${constraintName}\`
       FOREIGN KEY (\`${column}\`) REFERENCES users(user_id) ON DELETE SET NULL`
    );
  }
}

async function insertUser(connection, {
  username,
  name = username,
  email,
  phone,
  password,
  status,
  role = 'user',
  createdBy = null,
  updatedBy = createdBy
}) {
  const passwordHash = await bcrypt.hash(password, 12);
  const [result] = await connection.execute(
    `INSERT INTO users
      (user_id, username, name, email, phone, password_hash, role, status, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(), username, name, email, phone || null, passwordHash,
      role, String(status).toLowerCase(), createdBy || null, updatedBy || createdBy || null
    ]
  );
  return result.insertId;
}

async function createUser({
  username, email, phone, password, status, role = 'user', createdBy = null, updatedBy = createdBy
}) {
  const userId = await insertUser(pool, {
    username, email, phone, password, status, role, createdBy, updatedBy
  });
  return getUserById(userId);
}

async function getUserById(id, ownerUserId = null) {
  const ownerFilter = ownerUserId ? ' AND created_by = ?' : '';
  const [users] = await pool.execute(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = ?${ownerFilter}`,
    ownerUserId ? [id, ownerUserId] : [id]
  );
  return users[0] || null;
}

async function getManagedUserDetails(id, ownerUserId = null) {
  const ownerFilter = ownerUserId ? ' AND created_by = ?' : '';
  const [users] = await pool.execute(
    `SELECT id, user_id, username, name, email, phone, gold_shop_id, address,
            profile_image, notification_preferences, role,
            CASE WHEN status = 'active' THEN 'Active' ELSE 'Inactive' END AS status,
            created_by, updated_by, created_at, updated_at
     FROM users WHERE id = ?${ownerFilter}`,
    ownerUserId ? [id, ownerUserId] : [id]
  );
  const user = users[0];
  if (!user) return null;
  const [[counts]] = await pool.execute(`
    SELECT
      (SELECT COUNT(*) FROM loans WHERE created_by = ?) AS loans,
      (SELECT COUNT(*) FROM billings WHERE user_id = ?) AS billings,
      (SELECT COUNT(*) FROM tack_orders WHERE user_id = ?) AS tack_orders,
      (SELECT COUNT(*)
       FROM loan_customers customer
       WHERE customer.canonical_customer_id IS NULL
         AND (
           customer.created_by = ?
           OR EXISTS (
             SELECT 1
             FROM customer_shops shop_customer
             JOIN users shop_owner ON shop_owner.gold_shop_id = shop_customer.shop_id
             WHERE shop_customer.customer_id = customer.id
               AND shop_owner.user_id = ?
               AND shop_customer.status = 'active'
           )
         )) AS customers,
      (SELECT COUNT(*) FROM products WHERE created_by = ?) AS products
  `, [user.user_id, user.user_id, user.user_id, user.user_id, user.user_id, user.user_id]);
  let notificationPreferences = { email: true, orders: true };
  if (user.notification_preferences) {
    try {
      notificationPreferences = {
        ...notificationPreferences,
        ...JSON.parse(user.notification_preferences)
      };
    } catch (error) {
      console.error(`Invalid notification preferences for user ${id}:`, error);
    }
  }
  const { notification_preferences: storedPreferences, ...details } = user;
  return {
    ...details,
    notification_preferences: notificationPreferences,
    usage_counts: {
      loans: Number(counts.loans) || 0,
      billings: Number(counts.billings) || 0,
      tack_orders: Number(counts.tack_orders) || 0,
      customers: Number(counts.customers) || 0,
      products: Number(counts.products) || 0
    }
  };
}

async function getUserByUserId(userId) {
  const [users] = await pool.execute(
    `SELECT ${USER_COLUMNS} FROM users WHERE user_id = ?`,
    [userId]
  );
  return users[0] || null;
}

async function getOwnProfile(userId) {
  const [users] = await pool.execute(
    `SELECT users.id, users.user_id, users.username, users.name, users.email, users.phone,
            users.address, users.profile_image, users.notification_preferences,
            users.role, CASE WHEN users.status = 'active' THEN 'Active' ELSE 'Inactive' END AS status,
            users.created_at, users.updated_at, gold_shop.shop_name AS gold_shop_name
     FROM users
     LEFT JOIN gold_shops gold_shop
       ON gold_shop.id = users.gold_shop_id AND gold_shop.deleted_at IS NULL
     WHERE users.user_id = ?`,
    [userId]
  );
  const user = users[0];
  if (!user) return null;
  let notificationPreferences = { email: true, orders: true };
  if (user.notification_preferences) {
    try {
      notificationPreferences = {
        ...notificationPreferences,
        ...JSON.parse(user.notification_preferences)
      };
    } catch (error) {
      console.error(`Invalid notification preferences for user ${userId}:`, error);
    }
  }
  const { notification_preferences: storedPreferences, ...profile } = user;
  return { ...profile, notification_preferences: notificationPreferences };
}

async function updateOwnProfile(userId, { username, name, email, phone, address }) {
  await pool.execute(
    `UPDATE users SET username = ?, name = ?, email = ?, phone = ?, address = ?, updated_by = ?
     WHERE user_id = ?`,
    [username, name, email, phone || null, address || null, userId, userId]
  );
  return getOwnProfile(userId);
}

async function deactivateOwnAccount(userId) {
  const [result] = await pool.execute(
    "UPDATE users SET status = 'inactive', updated_by = ? WHERE user_id = ? AND status = 'active'",
    [userId, userId]
  );
  return result.affectedRows > 0;
}

async function updateOwnProfileImage(userId, imageUrl) {
  await pool.execute(
    'UPDATE users SET profile_image = ?, updated_by = ? WHERE user_id = ?',
    [imageUrl, userId, userId]
  );
  return getOwnProfile(userId);
}

async function getPasswordHash(userId) {
  const [users] = await pool.execute(
    'SELECT password_hash FROM users WHERE user_id = ?',
    [userId]
  );
  return users[0]?.password_hash || null;
}

async function updatePasswordHash(userId, passwordHash) {
  await pool.execute(
    'UPDATE users SET password_hash = ?, updated_by = ? WHERE user_id = ?',
    [passwordHash, userId, userId]
  );
}

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function updateNotificationPreferences(userId, preferences) {
  await pool.execute(
    'UPDATE users SET notification_preferences = ?, updated_by = ? WHERE user_id = ?',
    [JSON.stringify(preferences), userId, userId]
  );
  return getOwnProfile(userId);
}

async function listUsers(
  dateRange = {},
  ownerUserId = null,
  excludeLoanCustomerAccounts = false,
  includeOwnerAccount = false
) {
  const conditions = [];
  const values = [];
  if (ownerUserId) {
    conditions.push(includeOwnerAccount
      ? '(created_by = ? OR user_id = ?)'
      : 'created_by = ?');
    values.push(ownerUserId);
    if (includeOwnerAccount) values.push(ownerUserId);
  }
  if (excludeLoanCustomerAccounts) {
    conditions.push(`NOT EXISTS (
      SELECT 1 FROM loan_customers loan_customer
      WHERE loan_customer.user_id = users.id
    )`);
  }
  addDateRangeCondition(conditions, values, 'created_at', dateRange);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [users] = await pool.execute(
    `SELECT ${USER_COLUMNS} FROM users ${where} ORDER BY created_at DESC, id DESC`,
    values
  );
  return users;
}

async function backfillUserOwnersFromShops() {
  await pool.query(`
    UPDATE users account
    JOIN gold_shops shop ON shop.id = account.gold_shop_id
    SET account.created_by = shop.owner_user_id,
        account.updated_by = COALESCE(account.updated_by, shop.owner_user_id)
    WHERE account.created_by IS NULL
      AND shop.owner_user_id IS NOT NULL
      AND account.user_id <> shop.owner_user_id
  `);
  await pool.query(`
    UPDATE users account
    JOIN (
      SELECT candidates.account_id, MIN(candidates.owner_user_id) AS owner_user_id
      FROM (
        SELECT customer.user_id AS account_id, customer.created_by AS owner_user_id
        FROM loan_customers customer
        WHERE customer.user_id IS NOT NULL AND customer.created_by IS NOT NULL
        UNION
        SELECT customer.user_id AS account_id, shop.owner_user_id
        FROM loan_customers customer
        JOIN customer_shops shop_customer
          ON shop_customer.customer_id = customer.id AND shop_customer.status = 'active'
        JOIN gold_shops shop ON shop.id = shop_customer.shop_id
        WHERE customer.user_id IS NOT NULL AND shop.owner_user_id IS NOT NULL
      ) candidates
      GROUP BY candidates.account_id
      HAVING COUNT(DISTINCT candidates.owner_user_id) = 1
    ) ownership ON ownership.account_id = account.id
    SET account.created_by = ownership.owner_user_id,
        account.updated_by = COALESCE(account.updated_by, ownership.owner_user_id)
    WHERE account.created_by IS NULL
      AND account.user_id <> ownership.owner_user_id
  `);
}

async function updateUser(userId, {
  username, name, email, phone, role, status, updatedBy = null, ownerUserId = null
}) {
  const ownerFilter = ownerUserId ? ' AND created_by = ?' : '';
  const values = [
    username, name, email, phone || null, role, status || null, updatedBy || null, userId
  ];
  if (ownerUserId) values.push(ownerUserId);
  await pool.execute(
    `UPDATE users
     SET username = ?, name = ?, email = ?, phone = ?, role = ?, status = COALESCE(?, status),
         updated_by = ?
     WHERE id = ?${ownerFilter}`,
    values
  );
  return getUserById(userId, ownerUserId);
}

async function deleteUser(userId, ownerUserId = null) {
  const ownerFilter = ownerUserId ? ' AND created_by = ?' : '';
  const [result] = await pool.execute(
    `DELETE FROM users WHERE id = ?${ownerFilter}`,
    ownerUserId ? [userId, ownerUserId] : [userId]
  );
  return result.affectedRows > 0;
}

async function findUserForLogin(identifier) {
  const [users] = await pool.execute(
    `SELECT ${USER_COLUMNS}, password_hash
     FROM users
     WHERE email = ? OR phone = ? OR username = ?
     LIMIT 1`,
    [identifier, identifier, identifier]
  );
  return users[0] || null;
}

async function findUserForGoogleLogin(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const [users] = await pool.execute(
    `SELECT ${USER_COLUMNS}
     FROM users
     WHERE LOWER(TRIM(email)) = ?
     LIMIT 1`,
    [normalizedEmail]
  );
  return users[0] || null;
}

async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

function createAccessToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is required to issue login tokens');

  return jwt.sign(
    { user_id: user.user_id, role: user.role },
    secret,
    { expiresIn: process.env.JWT_EXPIRES_IN || '9d' }
  );
}

function createSubscriptionAccessToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is required to issue subscription checkout access');
  return jwt.sign(
    { user_id: user.user_id, purpose: 'subscription_checkout' },
    secret,
    { expiresIn: '10m' }
  );
}

module.exports = {
  createAccessToken,
  createSubscriptionAccessToken,
  createUser,
  deactivateOwnAccount,
  deleteUser,
  findUserForLogin,
  findUserForGoogleLogin,
  getOwnProfile,
  getManagedUserDetails,
  getPasswordHash,
  getUserById,
  getUserByUserId,
  hashPassword,
  backfillUserOwnersFromShops,
  initializeAuthModule,
  insertUser,
  listUsers,
  updateUser,
  updateOwnProfile,
  updateOwnProfileImage,
  updatePasswordHash,
  updateNotificationPreferences,
  verifyPassword
};
