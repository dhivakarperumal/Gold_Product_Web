const { pool } = require('../config/db');
const { isIP } = require('node:net');

const CONNECTION_TYPES = new Set(['bluetooth', 'lan', 'wifi', 'usb', 'windows', 'a4']);
const PAPER_SIZES = new Set(['58mm', '80mm', 'A4']);
const PRINT_CONTEXTS = new Set(['all', 'receipt', 'loan', 'invoice']);

async function initializePrinterModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS printer_configurations (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      printer_name VARCHAR(120) NOT NULL,
      connection_type VARCHAR(16) NOT NULL,
      brand VARCHAR(100) NULL,
      model VARCHAR(100) NULL,
      ip_address VARCHAR(45) NULL,
      port SMALLINT UNSIGNED NULL,
      bluetooth_device_id VARCHAR(512) NULL,
      bluetooth_device_name VARCHAR(120) NULL,
      windows_printer_name VARCHAR(255) NULL,
      paper_size ENUM('58mm', '80mm', 'A4') NOT NULL DEFAULT '80mm',
      print_width SMALLINT UNSIGNED NOT NULL DEFAULT 48,
      character_encoding VARCHAR(40) NOT NULL DEFAULT 'CP437',
      copies TINYINT UNSIGNED NOT NULL DEFAULT 1,
      print_context VARCHAR(20) NOT NULL DEFAULT 'all',
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      default_user_context VARCHAR(290) CHARACTER SET ascii COLLATE ascii_bin
        GENERATED ALWAYS AS (
          CASE WHEN is_default = 1 THEN CONCAT(user_id, ':', print_context) ELSE NULL END
        ) STORED,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_printer_default_user_context (default_user_context),
      KEY idx_printer_config_user (user_id, connection_type, is_active),
      CONSTRAINT fk_printer_config_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE CASCADE
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS printer_print_jobs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      printer_id BIGINT UNSIGNED NULL,
      job_type ENUM('test', 'receipt', 'loan', 'invoice', 'reprint') NOT NULL DEFAULT 'test',
      status ENUM('queued', 'printing', 'completed', 'failed') NOT NULL DEFAULT 'queued',
      paper_size ENUM('58mm', '80mm', 'A4') NOT NULL DEFAULT '80mm',
      copies TINYINT UNSIGNED NOT NULL DEFAULT 1,
      message VARCHAR(500) NULL,
      metadata_json LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP NULL,
      KEY idx_printer_jobs_user_created (user_id, created_at),
      KEY idx_printer_jobs_printer (printer_id),
      CONSTRAINT fk_printer_job_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE CASCADE,
      CONSTRAINT fk_printer_job_printer FOREIGN KEY (printer_id)
        REFERENCES printer_configurations(id) ON DELETE SET NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS printer_connection_logs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      printer_id BIGINT UNSIGNED NULL,
      status ENUM('pending', 'connected', 'failed') NOT NULL DEFAULT 'pending',
      message VARCHAR(500) NULL,
      metadata_json LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_printer_logs_user_created (user_id, created_at),
      KEY idx_printer_logs_printer (printer_id),
      CONSTRAINT fk_printer_log_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE CASCADE,
      CONSTRAINT fk_printer_log_printer FOREIGN KEY (printer_id)
        REFERENCES printer_configurations(id) ON DELETE SET NULL
    )
  `);
}

function requireUserId(userId) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new TypeError('An authenticated user ID is required for printer access');
  }
  return userId.trim();
}

function mapPrinterInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Printer configuration is invalid' };
  }
  const printerName = typeof input.printerName === 'string' ? input.printerName.trim() : '';
  if (!printerName || printerName.length > 120) {
    return { error: 'Printer name is required and must be 120 characters or fewer' };
  }
  if (!CONNECTION_TYPES.has(input.connectionType)) {
    return { error: 'Printer connection type is invalid' };
  }
  if (input.isDefault !== undefined && typeof input.isDefault !== 'boolean') {
    return { error: 'Default printer selection is invalid' };
  }
  if (input.isActive !== undefined && typeof input.isActive !== 'boolean') {
    return { error: 'Printer status is invalid' };
  }
  const paperSize = input.paperSize ?? '80mm';
  if (!PAPER_SIZES.has(paperSize)) return { error: 'Paper size is invalid' };
  if (paperSize === 'A4' && ['bluetooth', 'lan', 'wifi', 'usb'].includes(input.connectionType)) {
    return { error: 'A4 printing requires an installed Windows printer queue' };
  }
  if (input.connectionType === 'a4' && paperSize !== 'A4') {
    return { error: 'A4 printer profiles must use A4 paper' };
  }
  const printContext = input.printContext ?? 'all';
  if (!PRINT_CONTEXTS.has(printContext)) return { error: 'Print context is invalid' };

  const optionalString = (value, maxLength, field) => {
    if (value == null || value === '') return { value: null };
    if (typeof value !== 'string' || value.trim().length > maxLength) {
      return { error: `${field} is invalid` };
    }
    return { value: value.trim() };
  };
  const fields = {
    brand: optionalString(input.brand, 100, 'Brand'),
    model: optionalString(input.model, 100, 'Model'),
    bluetoothDeviceId: optionalString(input.bluetoothDeviceId, 512, 'Bluetooth device'),
    bluetoothDeviceName: optionalString(input.bluetoothDeviceName, 120, 'Bluetooth device name'),
    windowsPrinterName: optionalString(input.windowsPrinterName, 255, 'Windows printer')
  };
  for (const field of Object.values(fields)) {
    if (field.error) return { error: field.error };
  }

  let ipAddress = null;
  let port = null;
  if (['lan', 'wifi'].includes(input.connectionType)) {
    if (typeof input.ipAddress !== 'string' || isIP(input.ipAddress.trim()) === 0) {
      return { error: 'A valid printer IP address is required' };
    }
    ipAddress = input.ipAddress.trim();
    port = input.port == null || input.port === '' ? 9100 : Number(input.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { error: 'Printer port must be between 1 and 65535' };
    }
  }
  if (input.connectionType === 'bluetooth' && !fields.bluetoothDeviceId.value) {
    return { error: 'Select a paired Bluetooth printer' };
  }
  if (['usb', 'windows', 'a4'].includes(input.connectionType) && !fields.windowsPrinterName.value) {
    return { error: 'Select an installed Windows printer' };
  }

  const printWidth = Number(input.printWidth ?? 48);
  const copies = Number(input.copies ?? 1);
  if (!Number.isInteger(printWidth) || printWidth < 16 || printWidth > 120) {
    return { error: 'Print width must be between 16 and 120 characters' };
  }
  if (!Number.isInteger(copies) || copies < 1 || copies > 10) {
    return { error: 'Number of copies must be between 1 and 10' };
  }
  const characterEncoding = input.characterEncoding ?? 'CP437';
  if (typeof characterEncoding !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(characterEncoding)) {
    return { error: 'Character encoding is invalid' };
  }
  const isDefault = input.isDefault === true;
  const isActive = input.isActive === undefined ? true : input.isActive;
  if (isDefault && !isActive) return { error: 'An inactive printer cannot be the default printer' };

  return {
    printer: {
      printerName,
      connectionType: input.connectionType,
      brand: fields.brand.value,
      model: fields.model.value,
      ipAddress,
      port,
      bluetoothDeviceId: fields.bluetoothDeviceId.value,
      bluetoothDeviceName: fields.bluetoothDeviceName.value,
      windowsPrinterName: fields.windowsPrinterName.value,
      paperSize,
      printWidth,
      characterEncoding,
      copies,
      printContext,
      isActive
    },
    isDefault
  };
}

function toApiPrinter(row) {
  return {
    id: String(row.id),
    printerName: row.printer_name,
    connectionType: row.connection_type,
    brand: row.brand,
    model: row.model,
    ipAddress: row.ip_address,
    port: row.port,
    bluetoothDeviceId: row.bluetooth_device_id,
    bluetoothDeviceName: row.bluetooth_device_name,
    windowsPrinterName: row.windows_printer_name,
    paperSize: row.paper_size,
    printWidth: row.print_width,
    characterEncoding: row.character_encoding,
    copies: row.copies,
    printContext: row.print_context,
    isDefault: Boolean(row.is_default),
    isActive: Boolean(row.is_active),
    lastConnectionStatus: row.last_connection_status || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function listPrinters(userId) {
  const ownerId = requireUserId(userId);
  const [rows] = await pool.execute(
    `SELECT p.*,
       (SELECT log.status FROM printer_connection_logs log
        WHERE log.user_id = p.user_id AND log.printer_id = p.id
        ORDER BY log.created_at DESC, log.id DESC LIMIT 1) AS last_connection_status
     FROM printer_configurations p WHERE p.user_id = ?
     ORDER BY p.is_default DESC, p.printer_name ASC`,
    [ownerId]
  );
  return rows.map(toApiPrinter);
}

async function getPrinter(userId, printerId) {
  const ownerId = requireUserId(userId);
  const [rows] = await pool.execute(
    `SELECT p.*,
       (SELECT log.status FROM printer_connection_logs log
        WHERE log.user_id = p.user_id AND log.printer_id = p.id
        ORDER BY log.created_at DESC, log.id DESC LIMIT 1) AS last_connection_status
     FROM printer_configurations p WHERE p.user_id = ? AND p.id = ? LIMIT 1`,
    [ownerId, printerId]
  );
  return rows[0] ? toApiPrinter(rows[0]) : null;
}

async function getDefaultPrinter(userId, printContext) {
  const ownerId = requireUserId(userId);
  if (!PRINT_CONTEXTS.has(printContext)) throw new TypeError('Print context is invalid');
  const [rows] = await pool.execute(
    `SELECT p.*,
       (SELECT log.status FROM printer_connection_logs log
        WHERE log.user_id = p.user_id AND log.printer_id = p.id
        ORDER BY log.created_at DESC, log.id DESC LIMIT 1) AS last_connection_status
     FROM printer_configurations p
     WHERE p.user_id = ? AND p.is_default = 1 AND p.is_active = 1
       AND p.print_context IN (?, 'all')
     ORDER BY (p.print_context = ?) DESC, p.id DESC LIMIT 1`,
    [ownerId, printContext, printContext]
  );
  return rows[0] ? toApiPrinter(rows[0]) : null;
}

async function savePrinter(userId, printerId, printer, isDefault) {
  const ownerId = requireUserId(userId);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const values = [
      printer.printerName,
      printer.connectionType,
      printer.brand,
      printer.model,
      printer.ipAddress,
      printer.port,
      printer.bluetoothDeviceId,
      printer.bluetoothDeviceName,
      printer.windowsPrinterName,
      printer.paperSize,
      printer.printWidth,
      printer.characterEncoding,
      printer.copies,
      printer.printContext,
      printer.isActive ? 1 : 0
    ];
    let id = printerId;
    if (printerId) {
      const [existingRows] = await connection.execute(
        'SELECT id FROM printer_configurations WHERE user_id = ? AND id = ? FOR UPDATE',
        [ownerId, printerId]
      );
      if (!existingRows.length) {
        await connection.rollback();
        return null;
      }
      await connection.execute(
        `UPDATE printer_configurations SET
           printer_name = ?, connection_type = ?, brand = ?, model = ?, ip_address = ?, port = ?,
           bluetooth_device_id = ?, bluetooth_device_name = ?, windows_printer_name = ?,
           paper_size = ?, print_width = ?, character_encoding = ?, copies = ?,
           print_context = ?, is_active = ?, is_default = 0
         WHERE user_id = ? AND id = ?`,
        [...values, ownerId, printerId]
      );
    } else {
      const [result] = await connection.execute(
        `INSERT INTO printer_configurations
           (user_id, printer_name, connection_type, brand, model, ip_address, port,
            bluetooth_device_id, bluetooth_device_name, windows_printer_name, paper_size,
            print_width, character_encoding, copies, print_context, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ownerId, ...values]
      );
      id = result.insertId;
    }

    if (isDefault) {
      await connection.execute(
        'UPDATE printer_configurations SET is_default = 0 WHERE user_id = ? AND print_context = ?',
        [ownerId, printer.printContext]
      );
      await connection.execute(
        'UPDATE printer_configurations SET is_default = 1 WHERE user_id = ? AND id = ?',
        [ownerId, id]
      );
    }
    await connection.commit();
    return await getPrinter(ownerId, id);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function setPrinterDefault(userId, printerId) {
  const ownerId = requireUserId(userId);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT print_context, is_active FROM printer_configurations WHERE user_id = ? AND id = ? FOR UPDATE',
      [ownerId, printerId]
    );
    if (!rows[0]) {
      await connection.rollback();
      return null;
    }
    if (!rows[0].is_active) {
      const error = new Error('Activate the printer before setting it as default');
      error.code = 'PRINTER_INACTIVE';
      throw error;
    }
    await connection.execute(
      'UPDATE printer_configurations SET is_default = 0 WHERE user_id = ? AND print_context = ?',
      [ownerId, rows[0].print_context]
    );
    await connection.execute(
      'UPDATE printer_configurations SET is_default = 1 WHERE user_id = ? AND id = ?',
      [ownerId, printerId]
    );
    await connection.commit();
    return await getPrinter(ownerId, printerId);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function setPrinterStatus(userId, printerId, isActive) {
  const ownerId = requireUserId(userId);
  await pool.execute(
    'UPDATE printer_configurations SET is_active = ?, is_default = IF(? = 1, is_default, 0) WHERE user_id = ? AND id = ?',
    [isActive ? 1 : 0, isActive ? 1 : 0, ownerId, printerId]
  );
  return getPrinter(ownerId, printerId);
}

async function deletePrinter(userId, printerId) {
  const ownerId = requireUserId(userId);
  const [result] = await pool.execute(
    'DELETE FROM printer_configurations WHERE user_id = ? AND id = ?',
    [ownerId, printerId]
  );
  return result.affectedRows > 0;
}

async function createConnectionLog(userId, printerId) {
  const ownerId = requireUserId(userId);
  const printer = await getPrinter(ownerId, printerId);
  if (!printer) return null;
  const [result] = await pool.execute(
    'INSERT INTO printer_connection_logs (user_id, printer_id, status) VALUES (?, ?, ?)',
    [ownerId, printerId, 'pending']
  );
  return { id: String(result.insertId), printer };
}

async function finishConnectionLog(userId, printerId, logId, outcome) {
  const ownerId = requireUserId(userId);
  const [result] = await pool.execute(
    `UPDATE printer_connection_logs
     SET status = ?, message = ?, metadata_json = ?
     WHERE user_id = ? AND printer_id = ? AND id = ? AND status = 'pending'`,
    [
      outcome.connected ? 'connected' : 'failed',
      outcome.message.slice(0, 500),
      outcome.metadata ? JSON.stringify(outcome.metadata).slice(0, 10000) : null,
      ownerId,
      printerId,
      logId
    ]
  );
  return result.affectedRows > 0;
}

async function createPrintJob(userId, printerId, jobType = 'test', documentTitle = '') {
  const ownerId = requireUserId(userId);
  const printer = await getPrinter(ownerId, printerId);
  if (!printer) return null;
  const [result] = await pool.execute(
    `INSERT INTO printer_print_jobs
       (user_id, printer_id, job_type, paper_size, copies, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      ownerId,
      printerId,
      jobType,
      printer.paperSize,
      printer.copies,
      JSON.stringify({ printerName: printer.printerName, documentTitle })
    ]
  );
  return { id: String(result.insertId), printer };
}

async function finishPrintJob(userId, jobId, outcome) {
  const ownerId = requireUserId(userId);
  const [result] = await pool.execute(
    `UPDATE printer_print_jobs
     SET status = ?, message = ?, completed_at = CURRENT_TIMESTAMP
     WHERE user_id = ? AND id = ? AND status IN ('queued', 'printing')`,
    [outcome.printed ? 'completed' : 'failed', outcome.message.slice(0, 500), ownerId, jobId]
  );
  return result.affectedRows > 0;
}

async function listPrintHistory(userId) {
  const ownerId = requireUserId(userId);
  const [rows] = await pool.execute(
    `SELECT j.id, j.printer_id, p.printer_name, j.job_type, j.status, j.paper_size,
            j.copies, j.message, j.created_at, j.completed_at
     FROM printer_print_jobs j
     LEFT JOIN printer_configurations p ON p.id = j.printer_id
     WHERE j.user_id = ? ORDER BY j.created_at DESC LIMIT 100`,
    [ownerId]
  );
  return rows.map((row) => ({
    id: String(row.id),
    printerId: row.printer_id == null ? null : String(row.printer_id),
    printerName: row.printer_name,
    jobType: row.job_type,
    status: row.status,
    paperSize: row.paper_size,
    copies: row.copies,
    message: row.message,
    createdAt: row.created_at,
    completedAt: row.completed_at
  }));
}

module.exports = {
  CONNECTION_TYPES,
  PAPER_SIZES,
  PRINT_CONTEXTS,
  createConnectionLog,
  createPrintJob,
  deletePrinter,
  finishConnectionLog,
  finishPrintJob,
  getDefaultPrinter,
  getPrinter,
  initializePrinterModule,
  listPrintHistory,
  listPrinters,
  mapPrinterInput,
  savePrinter,
  setPrinterDefault,
  setPrinterStatus
};
