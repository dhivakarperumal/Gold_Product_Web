const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../src/config/db');
const {
  finishConnectionLog,
  createPrintJob,
  finishPrintJob,
  getDefaultPrinter,
  initializePrinterModule,
  listPrinters,
  mapPrinterInput,
  savePrinter,
  setPrinterDefault,
  setPrinterStatus
} = require('../src/modules/printerModule');

test('validates connection-specific fields and applies the LAN port default', () => {
  const result = mapPrinterInput({
    printerName: '  Receipt Printer  ',
    connectionType: 'lan',
    ipAddress: '192.168.1.40'
  });
  assert.equal(result.error, undefined);
  assert.equal(result.printer.printerName, 'Receipt Printer');
  assert.equal(result.printer.port, 9100);
  assert.equal(result.printer.paperSize, '80mm');
  assert.match(mapPrinterInput({
    printerName: 'Receipt',
    connectionType: 'wifi',
    ipAddress: 'printer.local'
  }).error, /IP address/i);
});

test('requires a discovered Bluetooth device or installed Windows queue', () => {
  assert.match(mapPrinterInput({
    printerName: 'Bluetooth receipt',
    connectionType: 'bluetooth'
  }).error, /paired Bluetooth/i);
  assert.match(mapPrinterInput({
    printerName: 'USB receipt',
    connectionType: 'usb'
  }).error, /Windows printer/i);
  assert.equal(mapPrinterInput({
    printerName: 'USB receipt',
    connectionType: 'usb',
    windowsPrinterName: 'Thermal Printer'
  }).error, undefined);
});

test('rejects invalid copy counts, widths, contexts, and non-boolean flags', () => {
  const base = {
    printerName: 'Receipt',
    connectionType: 'windows',
    windowsPrinterName: 'Receipt Queue'
  };
  assert.match(mapPrinterInput({ ...base, copies: 11 }).error, /copies/i);
  assert.match(mapPrinterInput({ ...base, printWidth: 15 }).error, /width/i);
  assert.match(mapPrinterInput({ ...base, printContext: 'unknown' }).error, /context/i);
  assert.match(mapPrinterInput({ ...base, isActive: 'false' }).error, /status/i);
});

test('requires a Windows queue for A4 and enforces A4 paper on A4 profiles', () => {
  assert.match(mapPrinterInput({
    printerName: 'Network A4',
    connectionType: 'wifi',
    ipAddress: '192.168.1.40',
    paperSize: 'A4'
  }).error, /Windows printer queue/i);
  assert.match(mapPrinterInput({
    printerName: 'A4 queue',
    connectionType: 'a4',
    windowsPrinterName: 'Office Printer',
    paperSize: '80mm'
  }).error, /A4 paper/i);
});

test('lists printers only for the authenticated user', async () => {
  const originalExecute = pool.execute;
  let query;
  pool.execute = async (sql, values) => {
    query = { sql, values };
    return [[{
      id: 8,
      printer_name: 'Shop thermal',
      connection_type: 'lan',
      paper_size: '80mm',
      print_context: 'receipt',
      is_default: 1,
      is_active: 1
    }], []];
  };
  try {
    const printers = await listPrinters('shop-user-1');
    assert.equal(printers[0].printerName, 'Shop thermal');
    assert.equal(printers[0].isDefault, true);
    assert.match(query.sql, /WHERE p\.user_id = \?/);
    assert.deepEqual(query.values, ['shop-user-1']);
  } finally {
    pool.execute = originalExecute;
  }
});

test('selects an active default printer for the requested context before the all-context default', async () => {
  const originalExecute = pool.execute;
  let query;
  pool.execute = async (sql, values) => {
    query = { sql, values };
    return [[{
      id: 8,
      printer_name: 'Loan queue',
      connection_type: 'windows',
      windows_printer_name: 'Loan Queue',
      paper_size: 'A4',
      print_context: 'loan',
      is_default: 1,
      is_active: 1
    }], []];
  };
  try {
    const printer = await getDefaultPrinter('shop-user-1', 'loan');
    assert.equal(printer.printerName, 'Loan queue');
    assert.equal(printer.windowsPrinterName, 'Loan Queue');
    assert.match(query.sql, /p\.is_default = 1 AND p\.is_active = 1/);
    assert.match(query.sql, /ORDER BY \(p\.print_context = \?\) DESC/);
    assert.deepEqual(query.values, ['shop-user-1', 'loan', 'loan']);
  } finally {
    pool.execute = originalExecute;
  }
});

test('creates a print-history job with the owner-scoped printer profile', async () => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('FROM printer_configurations p')) {
      return [[{
        id: 8,
        printer_name: 'Receipt',
        connection_type: 'windows',
        windows_printer_name: 'Receipt Queue',
        paper_size: '80mm',
        print_context: 'receipt',
        copies: 2,
        is_default: 1,
        is_active: 1
      }], []];
    }
    return [{ insertId: 31 }, []];
  };
  try {
    const job = await createPrintJob('shop-user-1', 8, 'receipt', 'Customer receipt');
    assert.equal(job.id, '31');
    assert.equal(job.printer.windowsPrinterName, 'Receipt Queue');
    assert.equal(statements[0].values[0], 'shop-user-1');
    assert.deepEqual(statements[1].values.slice(0, 5), [
      'shop-user-1', 8, 'receipt', '80mm', 2
    ]);
    assert.deepEqual(JSON.parse(statements[1].values[5]), {
      printerName: 'Receipt',
      documentTitle: 'Customer receipt'
    });
  } finally {
    pool.execute = originalExecute;
  }
});

test('records failed print jobs only for the owning user', async () => {
  const originalExecute = pool.execute;
  let query;
  pool.execute = async (sql, values) => {
    query = { sql, values };
    return [{ affectedRows: 1 }, []];
  };
  try {
    assert.equal(await finishPrintJob('shop-user-1', 31, {
      printed: false,
      message: 'Windows queue unavailable'
    }), true);
    assert.match(query.sql, /WHERE user_id = \? AND id = \? AND status IN/);
    assert.deepEqual(query.values, [
      'failed', 'Windows queue unavailable', 'shop-user-1', 31
    ]);
  } finally {
    pool.execute = originalExecute;
  }
});

test('sets a default printer inside a user-scoped transaction', async () => {
  const originalConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const statements = [];
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values) => {
      statements.push({ sql, values });
      if (sql.includes('SELECT print_context')) return [[{ print_context: 'receipt', is_active: 1 }], []];
      return [{ affectedRows: 1 }, []];
    }
  });
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    return [[{ id: 4, printer_name: 'Thermal', connection_type: 'lan', paper_size: '80mm', print_context: 'receipt', is_default: 1, is_active: 1 }], []];
  };
  try {
    const printer = await setPrinterDefault('shop-user-1', 4);
    assert.equal(printer.isDefault, true);
    assert.match(statements[1].sql, /WHERE user_id = \? AND print_context = \?/);
    assert.deepEqual(statements[1].values, ['shop-user-1', 'receipt']);
    assert.deepEqual(statements[2].values, ['shop-user-1', 4]);
  } finally {
    pool.getConnection = originalConnection;
    pool.execute = originalExecute;
  }
});

test('allows an unchanged update and status save without treating zero changed rows as missing', async () => {
  const originalConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const statements = [];
  const savedRow = {
    id: 4,
    printer_name: 'Thermal',
    connection_type: 'windows',
    windows_printer_name: 'Receipt Queue',
    paper_size: '80mm',
    print_context: 'all',
    is_default: 0,
    is_active: 1
  };
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql) => {
      statements.push(sql);
      if (sql.includes('SELECT id FROM printer_configurations')) return [[{ id: 4 }], []];
      return [{ affectedRows: 0 }, []];
    }
  });
  pool.execute = async (sql) => {
    statements.push(sql);
    if (sql.startsWith('UPDATE printer_configurations')) return [{ affectedRows: 0 }, []];
    return [[savedRow], []];
  };
  try {
    const normalized = mapPrinterInput({
      printerName: 'Thermal',
      connectionType: 'windows',
      windowsPrinterName: 'Receipt Queue'
    });
    const updated = await savePrinter('shop-user-1', 4, normalized.printer, false);
    assert.equal(updated.id, '4');
    assert.ok(statements.some((sql) => sql.includes('SELECT id FROM printer_configurations')));
    const status = await setPrinterStatus('shop-user-1', 4, true);
    assert.equal(status.id, '4');
  } finally {
    pool.getConnection = originalConnection;
    pool.execute = originalExecute;
  }
});

test('connection-test result updates cannot cross users or printers', async () => {
  const originalExecute = pool.execute;
  let query;
  pool.execute = async (sql, values) => {
    query = { sql, values };
    return [{ affectedRows: 1 }, []];
  };
  try {
    assert.equal(await finishConnectionLog('shop-user-1', 8, 21, {
      connected: false,
      message: 'No response'
    }), true);
    assert.match(query.sql, /WHERE user_id = \? AND printer_id = \? AND id = \?/);
    assert.deepEqual(query.values.slice(-3), ['shop-user-1', 8, 21]);
  } finally {
    pool.execute = originalExecute;
  }
});

test('creates all three printer tables with startup initialization', async () => {
  const originalQuery = pool.query;
  const statements = [];
  pool.query = async (sql) => {
    statements.push(String(sql));
    return [{}, []];
  };
  try {
    await initializePrinterModule();
    assert.equal(statements.length, 3);
    assert.match(statements[0], /CREATE TABLE IF NOT EXISTS printer_configurations/);
    assert.match(statements[0], /uq_printer_default_user_context/);
    assert.match(statements[1], /CREATE TABLE IF NOT EXISTS printer_print_jobs/);
    assert.match(statements[2], /CREATE TABLE IF NOT EXISTS printer_connection_logs/);
  } finally {
    pool.query = originalQuery;
  }
});
