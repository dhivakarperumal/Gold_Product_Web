const express = require('express');
const requireAdmin = require('../middleware/requireAdmin');
const {
  getCodeSettings,
  getNextCode,
  putCodeSettings
} = require('../controllers/codeSettingsController');

const router = express.Router();

router.use(requireAdmin);
router.get('/', getCodeSettings);
router.put('/', putCodeSettings);
router.get('/next/:codeType', getNextCode);

module.exports = router;
