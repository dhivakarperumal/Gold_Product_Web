const express = require('express');
const requireAdmin = require('../middleware/requireAdmin');
const {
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
  startConnectionTest,
  startPrint,
  startTestPrint
} = require('../controllers/printerController');

const router = express.Router();

router.use(requireAdmin);
router.get('/print-history', listPrintHistory);
router.post('/:id/test-connection', startConnectionTest);
router.patch('/:id/test-connection', finishConnectionTest);
router.post('/:id/test-print', startTestPrint);
router.patch('/print-history/:jobId', finishPrint);
router.get('/default', getDefaultPrinter);
router.post('/:id/print', startPrint);
router.patch('/:id/default', setDefault);
router.patch('/:id/status', setStatus);
router.get('/', listPrinters);
router.post('/', putPrinter);
router.get('/:id', getPrinter);
router.put('/:id', putPrinter);
router.delete('/:id', deletePrinter);

module.exports = router;
