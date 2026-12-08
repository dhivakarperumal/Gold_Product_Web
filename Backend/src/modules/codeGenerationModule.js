const { pool } = require('../config/db');

const CODE_TYPES = Object.freeze({
  product: { label: 'Product', prefix: 'PR', table: 'products', ownerColumn: 'created_by', codeColumn: 'product_code' },
  tackOrder: { label: 'Take Order', prefix: 'TO', table: 'tack_orders', ownerColumn: 'user_id', codeColumn: 'order_no' },
  billing: { label: 'Billing', prefix: 'BILL', table: 'billings', ownerColumn: 'user_id', codeColumn: 'invoice_no' },
  loan: { label: 'Loan', prefix: 'LOAN', table: 'loans', ownerColumn: 'created_by', codeColumn: 'loan_number' },
  customer: { label: 'Customer', prefix: 'CUST', table: 'loan_customers', ownerColumn: 'created_by', codeColumn: 'customer_code' },
  category: { label: 'Category', prefix: 'CAT', table: 'categories', ownerColumn: 'user_id', codeColumn: 'catId' },
  metal: { label: 'Metal', prefix: 'MET', table: 'metals', ownerColumn: 'created_by', codeColumn: 'metal_code' }
});

const ALLOWED_SEPARATORS = new Set(['-', '_', '/']);

function getShopCodePrefix(shopName) {
  const letters = String(shopName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '');
  return letters.slice(0, 2).toUpperCase() || 'GS';
}

function formatInvoiceNumber(shopName, date, sequence) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('A valid invoice date is required');
  }
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new TypeError('A positive invoice sequence is required');
  }
  const dateStamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('');
  return `${getShopCodePrefix(shopName)}-${dateStamp}-${String(sequence).padStart(3, '0')}`;
}

function getDefaultCodeSettings(shopName) {
  return {
    shopPrefix: getShopCodePrefix(shopName),
    separator: '-',
    codes: Object.fromEntries(
      Object.entries(CODE_TYPES).map(([key, type]) => [key, { prefix: type.prefix, digits: 3 }])
    )
  };
}

async function initializeCodeGenerationModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_code_settings (
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
      settings_json LONGTEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_code_sequences (
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      code_type VARCHAR(32) NOT NULL,
      next_number BIGINT UNSIGNED NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, code_type)
    )
  `);
}

function requireUserId(userId) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new TypeError('An authenticated user ID is required for code generation');
  }
  return userId.trim();
}

async function readCodeSettings(userId, executor = pool) {
  const ownerUserId = requireUserId(userId);
  const [[shop]] = await executor.execute(
    `SELECT gold_shop.shop_name
     FROM users
     JOIN gold_shops gold_shop
       ON gold_shop.id = users.gold_shop_id AND gold_shop.deleted_at IS NULL
     WHERE users.user_id = ?`,
    [ownerUserId]
  );
  if (!shop) throw new Error('A linked gold shop is required to generate codes');

  const defaults = getDefaultCodeSettings(shop.shop_name);
  const [rows] = await executor.execute(
    'SELECT settings_json FROM admin_code_settings WHERE user_id = ?',
    [ownerUserId]
  );
  if (!rows[0]) return defaults;

  const saved = JSON.parse(rows[0].settings_json);
  return {
    ...defaults,
    ...saved,
    codes: { ...defaults.codes, ...saved.codes }
  };
}

function normalizeCodeSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Code settings are invalid' };
  }
  const { shopPrefix, separator, codes } = body;
  if (typeof shopPrefix !== 'string' || !/^[a-zA-Z0-9]{1,10}$/.test(shopPrefix.trim())) {
    return { error: 'Shop prefix must contain 1 to 10 letters or numbers' };
  }
  if (typeof separator !== 'string' || !ALLOWED_SEPARATORS.has(separator)) {
    return { error: 'Choose a supported code separator' };
  }
  if (!codes || typeof codes !== 'object' || Array.isArray(codes)) {
    return { error: 'Code type settings are invalid' };
  }

  const normalizedCodes = {};
  for (const key of Object.keys(CODE_TYPES)) {
    const config = codes[key];
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return { error: `${CODE_TYPES[key].label} code settings are required` };
    }
    if (typeof config.prefix !== 'string' || !/^[a-zA-Z0-9]{1,12}$/.test(config.prefix.trim())) {
      return { error: `${CODE_TYPES[key].label} prefix must contain 1 to 12 letters or numbers` };
    }
    const digits = Number(config.digits);
    if (!Number.isInteger(digits) || digits < 1 || digits > 8) {
      return { error: `${CODE_TYPES[key].label} number length must be between 1 and 8` };
    }
    normalizedCodes[key] = { prefix: config.prefix.trim().toUpperCase(), digits };
  }
  return {
    settings: {
      shopPrefix: shopPrefix.trim().toUpperCase(),
      separator,
      codes: normalizedCodes
    }
  };
}

async function saveCodeSettings(settings, userId) {
  const ownerUserId = requireUserId(userId);
  await pool.execute(
    `INSERT INTO admin_code_settings (user_id, settings_json)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE settings_json = VALUES(settings_json)`,
    [ownerUserId, JSON.stringify(settings)]
  );
  return settings;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getMaximumCodeNumber(executor, codeType, ownerUserId, settings) {
  const type = CODE_TYPES[codeType];
  const config = settings.codes[codeType];
  const codePattern = `^${escapeRegex(settings.shopPrefix)}${escapeRegex(settings.separator)}${escapeRegex(config.prefix)}${escapeRegex(settings.separator)}[0-9]+$`;
  const [[row]] = await executor.execute(
    `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(\`${type.codeColumn}\`, ?, -1) AS UNSIGNED)), 0) AS max_number
     FROM \`${type.table}\`
     WHERE \`${type.ownerColumn}\` = ? AND \`${type.codeColumn}\` REGEXP ?`,
    [settings.separator, ownerUserId, codePattern]
  );
  return Number(row?.max_number || 0);
}

function formatCode(codeType, settings, sequence) {
  const config = settings.codes[codeType];
  return [
    settings.shopPrefix,
    config.prefix,
    String(sequence).padStart(config.digits, '0')
  ].join(settings.separator);
}

async function getNextEntityCode(codeType, userId) {
  if (!CODE_TYPES[codeType]) throw new Error(`Unknown code type: ${codeType}`);
  const ownerUserId = requireUserId(userId);
  const settings = await readCodeSettings(ownerUserId);
  const [rows] = await pool.execute(
    'SELECT next_number FROM admin_code_sequences WHERE user_id = ? AND code_type = ?',
    [ownerUserId, codeType]
  );
  const nextNumber = rows[0] && Number(rows[0].next_number) > 0
    ? Number(rows[0].next_number) + 1
    : await getMaximumCodeNumber(pool, codeType, ownerUserId, settings) + 1;
  return formatCode(codeType, settings, nextNumber);
}

async function generateEntityCode(codeType, userId, existingConnection = null) {
  if (!CODE_TYPES[codeType]) throw new Error(`Unknown code type: ${codeType}`);
  const ownerUserId = requireUserId(userId);
  const connection = existingConnection || await pool.getConnection();
  const ownsTransaction = !existingConnection;
  try {
    if (ownsTransaction) await connection.beginTransaction();
    const settings = await readCodeSettings(ownerUserId, connection);
    await connection.execute(
      `INSERT IGNORE INTO admin_code_sequences (user_id, code_type, next_number)
       VALUES (?, ?, 0)`,
      [ownerUserId, codeType]
    );
    const [[sequence]] = await connection.execute(
      `SELECT next_number FROM admin_code_sequences
       WHERE user_id = ? AND code_type = ? FOR UPDATE`,
      [ownerUserId, codeType]
    );
    const nextNumber = Number(sequence.next_number) > 0
      ? Number(sequence.next_number) + 1
      : await getMaximumCodeNumber(connection, codeType, ownerUserId, settings) + 1;
    await connection.execute(
      `UPDATE admin_code_sequences SET next_number = ?
       WHERE user_id = ? AND code_type = ?`,
      [nextNumber, ownerUserId, codeType]
    );
    if (ownsTransaction) await connection.commit();
    return formatCode(codeType, settings, nextNumber);
  } catch (error) {
    if (ownsTransaction) await connection.rollback();
    throw error;
  } finally {
    if (ownsTransaction) connection.release();
  }
}

async function generateInvoiceNumber(userId, date = new Date()) {
  const ownerUserId = requireUserId(userId);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('A valid invoice date is required');
  }
  const connection = await pool.getConnection();
  const sequenceType = 'billingInvoice';
  try {
    await connection.beginTransaction();
    const [[shop]] = await connection.execute(
      `SELECT gold_shop.shop_name
       FROM users
       JOIN gold_shops gold_shop
         ON gold_shop.id = users.gold_shop_id AND gold_shop.deleted_at IS NULL
       WHERE users.user_id = ?`,
      [ownerUserId]
    );
    if (!shop) throw new Error('A linked gold shop is required to generate invoice numbers');

    const prefix = getShopCodePrefix(shop.shop_name);
    await connection.execute(
      `INSERT IGNORE INTO admin_code_sequences (user_id, code_type, next_number)
       VALUES (?, ?, 0)`,
      [ownerUserId, sequenceType]
    );
    const [[sequence]] = await connection.execute(
      `SELECT next_number FROM admin_code_sequences
       WHERE user_id = ? AND code_type = ? FOR UPDATE`,
      [ownerUserId, sequenceType]
    );
    const [[existing]] = await connection.execute(
      `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(invoice_no, '-', -1) AS UNSIGNED)), 0) AS max_number
       FROM billings
       WHERE user_id = ? AND invoice_no REGEXP ?`,
      [ownerUserId, `^${prefix}-[0-9]{8}-[0-9]+$`]
    );
    const nextNumber = Math.max(Number(sequence.next_number) || 0, Number(existing.max_number) || 0) + 1;
    await connection.execute(
      `UPDATE admin_code_sequences SET next_number = ?
       WHERE user_id = ? AND code_type = ?`,
      [nextNumber, ownerUserId, sequenceType]
    );
    await connection.commit();
    return formatInvoiceNumber(shop.shop_name, date, nextNumber);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  CODE_TYPES,
  formatCode,
  formatInvoiceNumber,
  generateEntityCode,
  generateInvoiceNumber,
  getDefaultCodeSettings,
  getNextEntityCode,
  initializeCodeGenerationModule,
  normalizeCodeSettings,
  readCodeSettings,
  saveCodeSettings
};
