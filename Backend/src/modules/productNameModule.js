const { pool } = require('../config/db');

async function initializeProductNameModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_names (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      name_english VARCHAR(150) NOT NULL,
      name_tamil VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_product_names_user_english (user_id, name_english)
    )
  `);
  const [columns] = await pool.query('SHOW FULL COLUMNS FROM product_names');
  const tamilNameColumn = columns.find((column) => column.Field === 'name_tamil');
  if (!tamilNameColumn) throw new Error('The Tamil product-name column is missing');
  if (!String(tamilNameColumn.Collation || '').toLowerCase().startsWith('utf8mb4_')) {
    await pool.query(
      'ALTER TABLE product_names MODIFY COLUMN name_tamil VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL'
    );
  }
}

async function listProductNames(userId) {
  if (!userId) throw new Error('Authenticated user ID is required to list product names');
  const [rows] = await pool.execute(
    `SELECT id, name_english, name_tamil, status, created_at, updated_at
     FROM product_names
     WHERE user_id = ?
     ORDER BY name_english ASC, id ASC`,
    [userId]
  );
  return rows;
}

async function createProductName({ nameEnglish, nameTamil, userId }) {
  if (!userId) throw new Error('Authenticated user ID is required to create a product name');
  const [result] = await pool.execute(
    `INSERT INTO product_names (user_id, name_english, name_tamil, status)
     VALUES (?, ?, ?, 'Active')`,
    [userId, nameEnglish, nameTamil]
  );
  const [rows] = await pool.execute(
    `SELECT id, name_english, name_tamil, status, created_at, updated_at
     FROM product_names WHERE id = ? AND user_id = ?`,
    [result.insertId, userId]
  );
  if (!rows[0]) throw new Error('The saved product name could not be loaded');
  return rows[0];
}

async function updateProductName(id, { nameEnglish, nameTamil, status, userId }) {
  if (!userId) throw new Error('Authenticated user ID is required to update a product name');
  const [result] = await pool.execute(
    `UPDATE product_names
     SET name_english = ?, name_tamil = ?, status = ?
     WHERE id = ? AND user_id = ?`,
    [nameEnglish, nameTamil, status, id, userId]
  );
  if (!result.affectedRows) return null;
  const [rows] = await pool.execute(
    `SELECT id, name_english, name_tamil, status, created_at, updated_at
     FROM product_names WHERE id = ? AND user_id = ?`,
    [id, userId]
  );
  return rows[0] || null;
}

module.exports = {
  createProductName,
  initializeProductNameModule,
  listProductNames,
  updateProductName
};
