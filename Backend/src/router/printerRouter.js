const express = require('express');
const requireAdmin = require('../middleware/requireAdmin');
const { getDefaultPrinter } = require('../controllers/printerController');

const router = express.Router();

router.get('/default', requireAdmin, getDefaultPrinter);

module.exports = router;
