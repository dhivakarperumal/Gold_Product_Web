const { pool } = require('../config/db');

let tamilNameColumnReady = false;
let tamilNameColumnMigration;

async function ensureTamilNameColumnCharset() {
  if (tamilNameColumnReady) return;
  if (!tamilNameColumnMigration) {
    tamilNameColumnMigration = (async () => {
      const [columns] = await pool.query('SHOW FULL COLUMNS FROM product_names');
      const tamilNameColumn = columns.find((column) => column.Field === 'name_tamil');
      if (!tamilNameColumn) throw new Error('The Tamil product-name column is missing');
      if (!String(tamilNameColumn.Collation || '').toLowerCase().startsWith('utf8mb4_')) {
        await pool.query(
          'ALTER TABLE product_names MODIFY COLUMN name_tamil VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL'
        );
      }
      const [updatedColumns] = await pool.query('SHOW FULL COLUMNS FROM product_names');
      const updatedTamilNameColumn = updatedColumns.find((column) => column.Field === 'name_tamil');
      if (!String(updatedTamilNameColumn?.Collation || '').toLowerCase().startsWith('utf8mb4_')) {
        throw new Error('The Tamil product-name column must use utf8mb4');
      }
      const [tamilIndexes] = await pool.query(
        "SHOW INDEX FROM product_names WHERE Key_name = 'uq_product_names_user_tamil'"
      );
      if (!tamilIndexes.length) {
        const [duplicateTamilNames] = await pool.query(`
          SELECT user_id
          FROM product_names
          GROUP BY user_id, name_tamil
          HAVING COUNT(*) > 1
          LIMIT 1
        `);
        if (duplicateTamilNames.length) {
          throw new Error(
            'Cannot enforce unique Tamil product names because this shop already has duplicate Tamil names. Resolve the duplicates and restart the backend.'
          );
        }
        await pool.query(
          'ALTER TABLE product_names ADD UNIQUE KEY uq_product_names_user_tamil (user_id, name_tamil)'
        );
      } else {
        const indexedColumns = tamilIndexes
          .sort((a, b) => Number(a.Seq_in_index) - Number(b.Seq_in_index))
          .map((index) => index.Column_name);
        if (Number(tamilIndexes[0].Non_unique) !== 0
          || indexedColumns.join(',') !== 'user_id,name_tamil') {
          throw new Error('The Tamil product-name unique index has an unexpected definition');
        }
      }
    })();
  }
  try {
    await tamilNameColumnMigration;
    tamilNameColumnReady = true;
  } finally {
    tamilNameColumnMigration = null;
  }
}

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
      UNIQUE KEY uq_product_names_user_english (user_id, name_english),
      UNIQUE KEY uq_product_names_user_tamil (user_id, name_tamil)
    )
  `);
  await ensureTamilNameColumnCharset();
}

async function listProductNames(userId) {
  if (!userId) throw new Error('Authenticated user ID is required to list product names');
  await ensureTamilNameColumnCharset();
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
  await ensureTamilNameColumnCharset();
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
  await ensureTamilNameColumnCharset();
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
