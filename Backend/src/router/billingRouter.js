const express = require('express');
const {
  exportBillingHistory,
  getBillingPayments,
  getBillingCustomerByMobile,
  getBillings,
  getBillingByTackOrder,
  importBillingHistory,
  postBilling,
  postBillingCustomerProfile,
  postBillingPayment,
  putBilling,
  removeBilling
} = require('../controllers/billingController');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();

router.use(requireAdmin);
router.get('/export', exportBillingHistory);
router.post('/import', importBillingHistory);
router.get('/customers/lookup', getBillingCustomerByMobile);
router.post('/customers/resolve', postBillingCustomerProfile);
router.get('/:id/payments', getBillingPayments);
router.get('/', getBillings);
router.get('/by-tack-order/:tackOrderId', getBillingByTackOrder);
router.post('/', postBilling);
router.post('/:id/payments', postBillingPayment);
router.put('/:id', putBilling);
router.delete('/:id', removeBilling);

module.exports = router;
