const express = require('express');
const {
  getProductNames,
  postProductName,
  putProductName
} = require('../controllers/productNameController');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();

router.use(requireAdmin);
router.get('/', getProductNames);
router.post('/', postProductName);
router.put('/:id', putProductName);

module.exports = router;
