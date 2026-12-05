const {
  createConnectionLog,
  createPrintJob,
  deletePrinter: removePrinter,
  finishConnectionLog,
  finishPrintJob,
  getDefaultPrinter: readDefaultPrinter,
  getPrinter: readPrinter,
  listPrintHistory: readPrintHistory,
  listPrinters: readPrinters,
  mapPrinterInput,
  savePrinter,
  setPrinterDefault: markPrinterDefault,
  setPrinterStatus: updatePrinterStatus
} = require('../modules/printerModule');

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function respondError(res, next, error) {
  if (error?.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ message: 'A default printer already exists for this print context' });
  }
  if (error?.code === 'PRINTER_INACTIVE') {
    return res.status(400).json({ message: error.message });
  }
  return next(error);
}

async function listPrinters(req, res, next) {
  try {
    return res.json(await readPrinters(req.adminUser.user_id));
  } catch (error) {
    return next(error);
  }
}

async function getPrinter(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  try {
    const printer = await readPrinter(req.adminUser.user_id, printerId);
    if (!printer) return res.status(404).json({ message: 'Printer was not found' });
    return res.json(printer);
  } catch (error) {
    return next(error);
  }
}

async function getDefaultPrinter(req, res, next) {
  const context = req.query.context || 'all';
  if (typeof context !== 'string' || !['all', 'receipt', 'loan', 'invoice'].includes(context)) {
    return res.status(400).json({ message: 'Print context is invalid' });
  }
  try {
    const printer = await readDefaultPrinter(req.adminUser.user_id, context);
    if (!printer) {
      return res.status(404).json({
        code: 'PRINTER_DEFAULT_NOT_FOUND',
        message: 'No active default printer is configured for this print context'
      });
    }
    return res.json(printer);
  } catch (error) {
    return next(error);
  }
}

async function putPrinter(req, res, next) {
  const printerId = req.params.id ? parseId(req.params.id) : null;
  if (req.params.id && !printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  const result = mapPrinterInput(req.body);
  if (result.error) return res.status(400).json({ message: result.error });
  try {
    const printer = await savePrinter(
      req.adminUser.user_id,
      printerId,
      result.printer,
      result.isDefault
    );
    if (!printer) return res.status(404).json({ message: 'Printer was not found' });
    return res.status(printerId ? 200 : 201).json(printer);
  } catch (error) {
    return respondError(res, next, error);
  }
}

async function deletePrinter(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  try {
    const deleted = await removePrinter(req.adminUser.user_id, printerId);
    if (!deleted) return res.status(404).json({ message: 'Printer was not found' });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

async function setDefault(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  try {
    const printer = await markPrinterDefault(req.adminUser.user_id, printerId);
    if (!printer) return res.status(404).json({ message: 'Printer was not found' });
    return res.json(printer);
  } catch (error) {
    return respondError(res, next, error);
  }
}

async function setStatus(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  if (typeof req.body?.isActive !== 'boolean') {
    return res.status(400).json({ message: 'Printer status must be active or inactive' });
  }
  try {
    const printer = await updatePrinterStatus(req.adminUser.user_id, printerId, req.body.isActive);
    if (!printer) return res.status(404).json({ message: 'Printer was not found' });
    return res.json(printer);
  } catch (error) {
    return next(error);
  }
}

async function startConnectionTest(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  try {
    const test = await createConnectionLog(req.adminUser.user_id, printerId);
    if (!test) return res.status(404).json({ message: 'Printer was not found' });
    return res.status(201).json(test);
  } catch (error) {
    return next(error);
  }
}

async function finishConnectionTest(req, res, next) {
  const printerId = parseId(req.params.id);
  const logId = parseId(req.body?.logId);
  if (!printerId || !logId) return res.status(400).json({ message: 'Printer or connection test ID is invalid' });
  if (typeof req.body?.connected !== 'boolean') {
    return res.status(400).json({ message: 'Connection test result must be connected or failed' });
  }
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 500) {
    return res.status(400).json({ message: 'A test result message of 1–500 characters is required' });
  }
  try {
    const printer = await readPrinter(req.adminUser.user_id, printerId);
    if (!printer) return res.status(404).json({ message: 'Printer was not found' });
    const updated = await finishConnectionLog(req.adminUser.user_id, printerId, logId, {
      connected: req.body.connected,
      message
    });
    if (!updated) return res.status(404).json({ message: 'Connection test was not found or is already complete' });
    return res.json({ connected: req.body.connected, message });
  } catch (error) {
    return next(error);
  }
}

async function startTestPrint(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  try {
    const job = await createPrintJob(req.adminUser.user_id, printerId);
    if (!job) return res.status(404).json({ message: 'Printer was not found' });
    return res.status(201).json(job);
  } catch (error) {
    return next(error);
  }
}

async function startPrint(req, res, next) {
  const printerId = parseId(req.params.id);
  if (!printerId) return res.status(400).json({ message: 'Printer ID is invalid' });
  const jobType = req.body?.jobType;
  if (!['receipt', 'loan', 'invoice', 'reprint'].includes(jobType)) {
    return res.status(400).json({ message: 'Print job type is invalid' });
  }
  const documentTitle = typeof req.body.documentTitle === 'string'
    ? req.body.documentTitle.trim()
    : '';
  if (!documentTitle || documentTitle.length > 120) {
    return res.status(400).json({ message: 'Document title is required and must be 120 characters or fewer' });
  }
  try {
    const printer = await readPrinter(req.adminUser.user_id, printerId);
    if (!printer) return res.status(404).json({ message: 'Printer was not found' });
    if (!printer.isActive) return res.status(409).json({ message: 'This printer is inactive' });
    const job = await createPrintJob(req.adminUser.user_id, printerId, jobType, documentTitle);
    if (!job) return res.status(404).json({ message: 'Printer was not found' });
    return res.status(201).json(job);
  } catch (error) {
    return next(error);
  }
}

async function finishPrint(req, res, next) {
  const jobId = parseId(req.params.jobId);
  if (!jobId) return res.status(400).json({ message: 'Print job ID is invalid' });
  if (typeof req.body?.printed !== 'boolean') {
    return res.status(400).json({ message: 'Print job result must be successful or failed' });
  }
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 500) {
    return res.status(400).json({ message: 'A print result message of 1–500 characters is required' });
  }
  try {
    const updated = await finishPrintJob(req.adminUser.user_id, jobId, {
      printed: req.body.printed,
      message
    });
    if (!updated) return res.status(404).json({ message: 'Print job was not found or is already complete' });
    return res.json({ printed: req.body.printed, message });
  } catch (error) {
    return next(error);
  }
}

async function listPrintHistory(req, res, next) {
  try {
    return res.json(await readPrintHistory(req.adminUser.user_id));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  deletePrinter,
  finishConnectionTest,
  finishPrint,
  getDefaultPrinter,
  getPrinter,
  listPrintHistory,
  listPrinters,
  putPrinter,
  setDefault,
  setStatus,
  startPrint,
  startConnectionTest,
  startTestPrint
};
