const { pool } = require('../config/db');
const { addDateRangeCondition } = require('../utils/dateRange');

const PRODUCT_COLUMNS = `
  id, product_code, name, brand, category, subcategory, metal_type, product_type,
  description, full_description, purity, gross_weight, net_gold_weight,
  gold_rate_per_gram, DATE_FORMAT(gold_rate_date, '%Y-%m-%d') AS gold_rate_date,
  gold_value, pre_discount_price, tax_amount, applied_discount,
  price_updated_at, making_charge_type, making_charge, wastage_type, wastage,
  stone_weight, stone_charges, other_charges, stone_type, huid, available_sizes, product_size, length, width,
  height, ring_size, bangle_size, chain_length, size_guide_chart, mrp, offer, offer_type,
  fixed_discount_amount, offer_price, discount, gst_rate, final_selling_price, price_includes_gst,
  highlights, specifications, care_instructions, warranty, images, video,
  certificate, rating, total_reviews, total_stock, stock_status, sku_barcode,
  warehouse, status, featured, new_arrival, best_seller, variants, material,
  wash_care, saree_length, blouse_length, top_length, bottom_length,
  dupatta_length, gown_length, sleeve_type, neck_type, fit_type, work_type,
  zari_color, age, created_by, updated_by, created_at, updated_at
`;

const JSON_COLUMNS = new Set(['available_sizes', 'highlights', 'images', 'variants']);

function parseProduct(product) {
  const parsed = { ...product };
  for (const column of JSON_COLUMNS) {
    if (typeof parsed[column] === 'string') {
      parsed[column] = JSON.parse(parsed[column]);
    }
  }
  parsed.price_includes_gst = Boolean(parsed.price_includes_gst);
  parsed.featured = Boolean(parsed.featured);
  parsed.new_arrival = Boolean(parsed.new_arrival);
  parsed.best_seller = Boolean(parsed.best_seller);
  return parsed;
}

const columnDefinitions = {
  brand: "VARCHAR(150) NULL",
  metal_type: "VARCHAR(150) NULL",
  product_type: "VARCHAR(100) NULL",
  full_description: "TEXT NULL",
  purity: "VARCHAR(50) NULL",
  gross_weight: "DECIMAL(12,3) NULL",
  net_gold_weight: "DECIMAL(12,3) NULL",
  gold_rate_per_gram: "DECIMAL(14,2) NULL",
  gold_rate_date: "DATE NULL",
  making_charge_type: "VARCHAR(32) NULL",
  making_charge: "DECIMAL(14,2) NULL",
  wastage_type: "VARCHAR(32) NULL",
  wastage: "DECIMAL(12,3) NULL",
  stone_weight: "DECIMAL(12,3) NULL",
  stone_charges: "DECIMAL(14,2) NULL",
  stone_type: "VARCHAR(100) NULL",
  huid: "VARCHAR(100) NULL",
  available_sizes: "JSON NULL",
  product_size: "VARCHAR(100) NULL",
  length: "VARCHAR(50) NULL",
  width: "VARCHAR(50) NULL",
  height: "VARCHAR(50) NULL",
  ring_size: "VARCHAR(50) NULL",
  bangle_size: "VARCHAR(50) NULL",
  chain_length: "VARCHAR(50) NULL",
  size_guide_chart: "VARCHAR(500) NULL",
  discount: "DECIMAL(7,2) NULL",
  gst_rate: "DECIMAL(7,2) NULL",
  final_selling_price: "DECIMAL(14,2) NULL",
  offer_type: "VARCHAR(32) NOT NULL DEFAULT 'None'",
  fixed_discount_amount: "DECIMAL(14,2) NOT NULL DEFAULT 0",
  gold_value: "DECIMAL(14,2) NULL",
  pre_discount_price: "DECIMAL(14,2) NULL",
  tax_amount: "DECIMAL(14,2) NULL",
  applied_discount: "DECIMAL(14,2) NULL",
  price_updated_at: "DATETIME NULL",
  other_charges: "DECIMAL(14,2) NOT NULL DEFAULT 0",
  price_includes_gst: "BOOLEAN NOT NULL DEFAULT FALSE",
  highlights: "JSON NULL",
  specifications: "TEXT NULL",
  care_instructions: "TEXT NULL",
  warranty: "TEXT NULL",
  images: "JSON NULL",
  video: "VARCHAR(500) NULL",
  certificate: "VARCHAR(500) NULL",
  total_reviews: "INT UNSIGNED NOT NULL DEFAULT 0",
  stock_status: "VARCHAR(32) NULL",
  sku_barcode: "VARCHAR(150) NULL",
  warehouse: "VARCHAR(150) NULL",
  featured: "BOOLEAN NOT NULL DEFAULT FALSE",
  new_arrival: "BOOLEAN NOT NULL DEFAULT FALSE",
  best_seller: "BOOLEAN NOT NULL DEFAULT FALSE",
  variants: "JSON NULL",
  material: "VARCHAR(150) NULL",
  wash_care: "VARCHAR(255) NULL",
  saree_length: "VARCHAR(100) NULL",
  blouse_length: "VARCHAR(100) NULL",
  top_length: "VARCHAR(100) NULL",
  bottom_length: "VARCHAR(100) NULL",
  dupatta_length: "VARCHAR(100) NULL",
  gown_length: "VARCHAR(100) NULL",
  sleeve_type: "VARCHAR(100) NULL",
  neck_type: "VARCHAR(100) NULL",
  fit_type: "VARCHAR(100) NULL",
  work_type: "VARCHAR(150) NULL",
  zari_color: "VARCHAR(100) NULL",
  age: "VARCHAR(50) NULL",
  created_by: "VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL",
  updated_by: "VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL"
};

async function migrateProductAuditColumn(column) {
  const [columnRows] = await pool.execute(
    `SELECT DATA_TYPE, COLUMN_TYPE, CHARACTER_SET_NAME, COLLATION_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = ?`,
    [column]
  );
  const currentColumn = columnRows[0];
  if (!currentColumn) throw new Error(`The products.${column} audit column was not created`);

  const needsUuidType = currentColumn.DATA_TYPE !== 'varchar'
    || currentColumn.COLUMN_TYPE.toLowerCase() !== 'varchar(255)'
    || currentColumn.CHARACTER_SET_NAME !== 'ascii'
    || currentColumn.COLLATION_NAME !== 'ascii_bin';
  const [foreignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME, REFERENCED_COLUMN_NAME
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products'
       AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'`,
    [column]
  );
  for (const foreignKey of foreignKeys) {
    if (needsUuidType || foreignKey.REFERENCED_COLUMN_NAME !== 'user_id') {
      const constraintName = String(foreignKey.CONSTRAINT_NAME).replace(/`/g, '``');
      await pool.query(`ALTER TABLE products DROP FOREIGN KEY \`${constraintName}\``);
    }
  }

  if (needsUuidType) {
    await pool.query(
      `ALTER TABLE products
       MODIFY COLUMN \`${column}\` VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL`
    );
  }
  await pool.query(
    `UPDATE products p
     JOIN users legacy_user ON legacy_user.id = CAST(p.\`${column}\` AS UNSIGNED)
     SET p.\`${column}\` = legacy_user.user_id
     WHERE p.\`${column}\` REGEXP '^[0-9]+$'`
  );

  await pool.execute(
    `UPDATE products p
     LEFT JOIN users audit_user ON audit_user.user_id = p.\`${column}\`
     SET p.\`${column}\` = NULL
     WHERE p.\`${column}\` IS NOT NULL AND audit_user.user_id IS NULL`
  );

  const [orphanedUserIds] = await pool.execute(
    `SELECT p.id
     FROM products p
     LEFT JOIN users audit_user ON audit_user.user_id = p.\`${column}\`
     WHERE p.\`${column}\` IS NOT NULL AND audit_user.user_id IS NULL
     LIMIT 1`
  );
  if (orphanedUserIds.length) {
    throw new Error(`Cannot link products.${column} for product ${orphanedUserIds[0].id}: the user_id does not exist`);
  }

  const [userIdForeignKeys] = await pool.execute(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products'
       AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'
       AND REFERENCED_COLUMN_NAME = 'user_id'`,
    [column]
  );
  if (!userIdForeignKeys.length) {
    await pool.query(
      `ALTER TABLE products
       ADD CONSTRAINT fk_products_${column}_user_id
       FOREIGN KEY (\`${column}\`) REFERENCES users(user_id) ON DELETE SET NULL`
    );
  }
}

async function initializeProductModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      product_code VARCHAR(100) NOT NULL,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(150) NOT NULL,
      subcategory VARCHAR(150) NULL,
      description TEXT NULL,
      mrp DECIMAL(14,2) NOT NULL DEFAULT 0,
      offer DECIMAL(7,2) NOT NULL DEFAULT 0,
      offer_price DECIMAL(14,2) NOT NULL DEFAULT 0,
      rating DECIMAL(3,2) NOT NULL DEFAULT 0,
      total_stock INT NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'Active',
      created_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      updated_by VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_products_creator_code (created_by, product_code)
    )
  `);

  const [columns] = await pool.query('SHOW COLUMNS FROM products');
  const existingColumns = new Set(columns.map((column) => column.Field));
  for (const [column, definition] of Object.entries(columnDefinitions)) {
    if (!existingColumns.has(column)) {
      await pool.query(`ALTER TABLE products ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  for (const column of ['created_by', 'updated_by']) {
    await migrateProductAuditColumn(column);
  }
  await ensureProductCodeUniquePerCreator();
  await pool.query("UPDATE products SET offer_type = 'Percentage' WHERE (offer_type IS NULL OR offer_type = 'None') AND offer > 0");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_price_history (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      product_id INT UNSIGNED NOT NULL,
      product_code VARCHAR(100) NULL,
      previous_price DECIMAL(14,2) NULL,
      new_price DECIMAL(14,2) NOT NULL,
      rate_per_gram DECIMAL(14,2) NOT NULL,
      reason VARCHAR(500) NOT NULL,
      changed_by BIGINT UNSIGNED NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_product_price_history_product (product_id, changed_at),
      INDEX idx_product_price_history_changed (changed_at)
    )
  `);
}

async function ensureProductCodeUniquePerCreator() {
  const [indexRows] = await pool.execute(
    `SELECT INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, NON_UNIQUE
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products'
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
    if (index.nonUnique === 0 && index.columns.length === 1 && index.columns[0] === 'product_code') {
      const escapedName = String(name).replace(/`/g, '``');
      await pool.query(`ALTER TABLE products DROP INDEX \`${escapedName}\``);
    }
  }

  const hasCreatorCodeUniqueKey = Array.from(indexes.values()).some((index) =>
    index.nonUnique === 0
      && index.columns.length === 2
      && index.columns[0] === 'created_by'
      && index.columns[1] === 'product_code'
  );
  if (!hasCreatorCodeUniqueKey) {
    await pool.query(
      'ALTER TABLE products ADD UNIQUE KEY uq_products_creator_code (created_by, product_code)'
    );
  }
}

async function listProducts({
  page, limit, search, status, category, purity, offerStatus, stockStatus,
  lastPriceUpdate, sortBy, sortOrder, dateRange = {}, createdByUserId
}) {
  const where = [];
  const params = [];
  addDateRangeCondition(where, params, 'created_at', dateRange);
  if (createdByUserId) {
    where.push('created_by = ?');
    params.push(createdByUserId);
  }
  if (search) {
    where.push('(name LIKE ? OR product_code LIKE ? OR category LIKE ? OR purity LIKE ?)');
    const term = `%${search}%`;
    params.push(term, term, term, term);
  }
  if (status === 'Low Stock') where.push('total_stock > 0 AND total_stock < 10');
  else if (status === 'Out of Stock') where.push('total_stock <= 0');
  else if (status === 'In Stock') where.push('total_stock >= 10');
  else if (status === 'Active' || status === 'Draft' || status === 'Inactive') {
    where.push('status = ?');
    params.push(status);
  }
  if (category) {
    where.push('category = ?');
    params.push(category);
  }
  if (purity) {
    where.push('purity = ?');
    params.push(purity);
  }
  if (offerStatus === 'offered') {
    where.push("(offer_type <> 'None' OR offer > 0)");
  } else if (offerStatus === 'no-offer') {
    where.push("(offer_type = 'None' OR offer_type IS NULL) AND offer <= 0");
  }
  if (stockStatus === 'in-stock') where.push('total_stock > 0');
  else if (stockStatus === 'out-of-stock') where.push('total_stock <= 0');
  else if (stockStatus === 'low-stock') where.push('total_stock > 0 AND total_stock < 10');
  else if (stockStatus === 'normal-stock') where.push('total_stock >= 10');
  if (lastPriceUpdate === 'updated') where.push('price_updated_at IS NOT NULL');
  else if (lastPriceUpdate === 'not-updated') where.push('price_updated_at IS NULL');
  const sortColumns = {
    name: 'name',
    product_code: 'product_code',
    category: 'category',
    purity: 'purity',
    final_selling_price: 'final_selling_price',
    total_stock: 'total_stock',
    updated_at: 'updated_at',
    price_updated_at: 'price_updated_at'
  };
  const orderBy = sortColumns[sortBy] || 'created_at';
  const direction = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM products ${whereSql}`, params);
  const dateConditions = [];
  const dateValues = [];
  addDateRangeCondition(dateConditions, dateValues, 'created_at', dateRange);
  if (createdByUserId) {
    dateConditions.push('created_by = ?');
    dateValues.push(createdByUserId);
  }
  const dateWhere = dateConditions.length ? `WHERE ${dateConditions.join(' AND ')}` : '';
  const [[{ total: allTotal }]] = await pool.execute(`SELECT COUNT(*) AS total FROM products ${dateWhere}`, dateValues);
  const [[{ active }]] = await pool.execute(`SELECT COUNT(*) AS active FROM products ${dateWhere ? `${dateWhere} AND` : 'WHERE'} status = 'Active'`, dateValues);
  const [[{ lowStock }]] = await pool.execute(`SELECT COUNT(*) AS lowStock FROM products ${dateWhere ? `${dateWhere} AND` : 'WHERE'} total_stock > 0 AND total_stock < 10`, dateValues);
  const [[{ outOfStock }]] = await pool.execute(`SELECT COUNT(*) AS outOfStock FROM products ${dateWhere ? `${dateWhere} AND` : 'WHERE'} total_stock <= 0`, dateValues);
  const creatorCondition = createdByUserId ? 'created_by = ? AND ' : '';
  const creatorParams = createdByUserId ? [createdByUserId] : [];
  const [categoryRows] = await pool.execute(
    `SELECT DISTINCT category FROM products WHERE ${creatorCondition}category IS NOT NULL ORDER BY category`,
    creatorParams
  );
  const [purityRows] = await pool.execute(
    `SELECT DISTINCT purity FROM products WHERE ${creatorCondition}purity IS NOT NULL ORDER BY purity`,
    creatorParams
  );
  const offset = (page - 1) * limit;
  const [rows] = await pool.execute(
    `SELECT ${PRODUCT_COLUMNS} FROM products ${whereSql}
     ORDER BY \`${orderBy}\` ${direction}, id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return {
    products: rows.map(parseProduct),
    pagination: { total, totalPages: Math.max(1, Math.ceil(total / limit)), page, limit },
    stats: { total: allTotal, active, lowStock, outOfStock },
    filters: {
      categories: categoryRows.map((row) => row.category),
      purities: purityRows.map((row) => row.purity)
    }
  };
}

async function getProductById(id) {
  const [rows] = await pool.execute(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`, [id]);
  return rows[0] ? parseProduct(rows[0]) : null;
}

function getShopCodePrefix(shopName) {
  const letters = String(shopName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '');
  return letters.slice(0, 2).toUpperCase() || 'GS';
}

async function getLatestProductCode(userId) {
  if (!userId) throw new Error('A user_id is required to generate a product code');
  const [[shop]] = await pool.execute(
    `SELECT gold_shop.id, gold_shop.shop_name
     FROM users
     JOIN gold_shops gold_shop
       ON gold_shop.id = users.gold_shop_id AND gold_shop.deleted_at IS NULL
     WHERE users.user_id = ?`,
    [userId]
  );
  if (!shop) throw new Error('A linked gold shop is required to generate a product code');

  const codePrefix = `${getShopCodePrefix(shop.shop_name)}-${shop.id}`;
  const [[row]] = await pool.execute(
    `SELECT MAX(CAST(SUBSTRING_INDEX(product_code, '-', -1) AS UNSIGNED)) AS latest_number
     FROM products
     WHERE created_by = ? AND product_code REGEXP ?`,
    [userId, `^${codePrefix}-[0-9]+$`]
  );
  return `${codePrefix}-${String(Number(row.latest_number || 0) + 1).padStart(3, '0')}`;
}

async function createProduct(product) {
  const columns = Object.keys(product);
  const values = columns.map((column) =>
    JSON_COLUMNS.has(column) && product[column] != null ? JSON.stringify(product[column]) : product[column]
  );
  const placeholders = columns.map(() => '?').join(', ');
  const [result] = await pool.execute(
    `INSERT INTO products (${columns.map((column) => `\`${column}\``).join(', ')})
     VALUES (${placeholders})`,
    values
  );
  return getProductById(result.insertId);
}

async function updateProduct(id, product, createdByUserId) {
  const columns = Object.keys(product);
  const values = columns.map((column) =>
    JSON_COLUMNS.has(column) && product[column] != null ? JSON.stringify(product[column]) : product[column]
  );
  await pool.execute(
    `UPDATE products SET ${columns.map((column) => `\`${column}\` = ?`).join(', ')}
     WHERE id = ? AND created_by = ?`,
    [...values, id, createdByUserId]
  );
  const [[{ matches }]] = await pool.execute(
    'SELECT COUNT(*) AS matches FROM products WHERE id = ? AND created_by = ?',
    [id, createdByUserId]
  );
  if (!matches) return null;
  return getProductById(id);
}

async function deleteProduct(id, createdByUserId) {
  const [result] = await pool.execute(
    'DELETE FROM products WHERE id = ? AND created_by = ?',
    [id, createdByUserId]
  );
  return result.affectedRows > 0;
}

module.exports = {
  createProduct,
  deleteProduct,
  getLatestProductCode,
  getProductById,
  initializeProductModule,
  listProducts,
  updateProduct
};
