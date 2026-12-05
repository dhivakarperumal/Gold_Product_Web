const express = require('express');
const requireSubscriptionAccount = require('../middleware/requireSubscriptionAccount');
const {
  getPlans,
  getHistory,
  postCancelRecurring,
  postAssistanceRequest,
  postOrder,
  postRecurring,
  postVerifyPayment,
  postVerifyRecurring
} = require('../controllers/shopSubscriptionController');

const router = express.Router();

router.use(requireSubscriptionAccount);
router.get('/plans', getPlans);
router.get('/history', getHistory);
router.post('/requests', postAssistanceRequest);
router.post('/orders', postOrder);
router.post('/recurring', postRecurring);
router.post('/verify', postVerifyPayment);
router.post('/verify-recurring', postVerifyRecurring);
router.post('/cancel-renewal', postCancelRecurring);

module.exports = router;
