require('dotenv').config();
const http = require('node:http');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const path = require('node:path');
const { initializeDatabase } = require('./src/config/db');
const { getUserByUserId, initializeAuthModule } = require('./src/modules/authModule');
const { initializeCategoryModule } = require('./src/modules/categoryModule');
const { initializeMetalModule } = require('./src/modules/metalModule');
const { initializeProductModule } = require('./src/modules/productModule');
const { initializeLoanCustomerModule } = require('./src/modules/loanCustomerModule');
const { initializeLoanModule } = require('./src/modules/loanModule');
const { initializeBannerModule } = require('./src/modules/bannerModule');
const { initializeGoldRateModule } = require('./src/modules/goldRateModule');
const { initializeVideoModule } = require('./src/modules/videoModule');
const { initializeReviewModule } = require('./src/modules/reviewModule');
const { initializeDealerModule } = require('./src/modules/dealerModule');
const { initializeStoreModule } = require('./src/modules/storeModule');
const { initializeBillingModule } = require('./src/modules/billingModule');
const { initializeTackOrderModule } = require('./src/modules/tackOrderModule');
const { initializeReceiptSettingsModule } = require('./src/modules/receiptSettingsModule');
const { initializeHomeSectionModule } = require('./src/modules/homeSectionModule');
const { initializeFundsModule } = require('./src/modules/fundsModule');
const { initializeEnquiryModule } = require('./src/modules/enquiryModule');
const {
  initializeSuperAdminGoldShopModule,
  startSubscriptionExpiryJob
} = require('./src/modules/superAdminGoldShopModule');
const { initializeSubscriptionPlanModule } = require('./src/modules/subscriptionPlanModule');
const { initializeRevenueReportModule } = require('./src/modules/revenueReportModule');
const { initializePaymentManagementModule } = require('./src/modules/paymentManagementModule');
const { initializeKycModule } = require('./src/modules/kycModule');
const apiRouter = require('./src/router');
const { pool } = require('./src/config/db');
const privateUploadGuard = require('./src/middleware/privateUploadGuard');
const { postRazorpayWebhook } = require('./src/controllers/shopSubscriptionController');

const app = express();
const PORT = Number(process.env.PORT || 5000);
const uploadsDirectory = path.join(__dirname, 'uploads');
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });

app.set('io', io);

io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token || !process.env.JWT_SECRET) {
    return next(new Error('Administrator authentication is required'));
  }

  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    return next(new Error('Your administrator session is invalid or expired'));
  }

  try {
    const user = await getUserByUserId(claims.user_id);
    if (!user || user.status !== 'Active' || !['admin', 'superadmin'].includes(user.role)) {
      return next(new Error('Administrator access is required'));
    }
    socket.data.adminUserId = user.user_id;
    socket.data.adminRole = user.role;
    return next();
  } catch (error) {
    console.error('Unable to verify administrator socket access:', error);
    return next(new Error('Unable to authenticate administrator socket connection'));
  }
});

io.on('connection', (socket) => {
  socket.join(`admin:${socket.data.adminUserId}`);
  if (socket.data.adminRole === 'superadmin') socket.join('superadmins');
});

app.use(cors());
app.post('/api/webhooks/razorpay', express.raw({ type: 'application/json', limit: '2mb' }), postRazorpayWebhook);
const defaultJsonBodyParser = express.json({ limit: '2mb' });
const billingHistoryImportBodyParser = express.json({ limit: '10mb' });
app.use((req, res, next) => {
  const parser = req.path === '/api/billings/import'
    ? billingHistoryImportBodyParser
    : defaultJsonBodyParser;
  return parser(req, res, next);
});
app.use(express.urlencoded({ limit: '1mb', extended: true }));
app.use('/uploads', privateUploadGuard(uploadsDirectory), express.static(uploadsDirectory, {
  setHeaders(res, filePath) {
    const relativePath = path.relative(uploadsDirectory, filePath);
    const [uploadType] = relativePath.split(path.sep);
    const cacheableImageDirectories = new Set(['banners', 'categories', 'metals', 'products', 'reviews']);
    if (
      !relativePath.startsWith(`..${path.sep}`)
      && cacheableImageDirectories.has(uploadType)
      && /\.(?:jpe?g|png|webp)$/i.test(filePath)
    ) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  }
}));

app.get('/', (req, res) => {
  res.json({ message: 'Gold Shop Management Backend is running' });
});

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  return next();
});

app.use('/api', apiRouter);

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

app.use((error, req, res, next) => {
  console.error('Request failed:', error);
  res.status(500).json({ message: 'Internal server error' });
});

async function startServer() {
  await initializeDatabase();
  await initializeAuthModule();
  await initializeKycModule();
  await initializeFundsModule();
  await initializeEnquiryModule();
  await initializeCategoryModule();
  await initializeMetalModule();
  await initializeProductModule();
  await initializeSuperAdminGoldShopModule();
  await initializeLoanCustomerModule();
  await initializeLoanModule();
  await initializeBannerModule();
  await initializeGoldRateModule();
  await initializeVideoModule();
  await initializeReviewModule();
  await initializeDealerModule();
  await initializeStoreModule();
  await initializeBillingModule();
  await initializeTackOrderModule();
  await initializeReceiptSettingsModule();
  await initializeHomeSectionModule();
  await startSubscriptionExpiryJob();
  await initializeSubscriptionPlanModule();
  await initializeRevenueReportModule();
  await initializePaymentManagementModule();
  server.listen(PORT, () => {
    console.log(`Backend server is running on port ${PORT}`);
  });

  server.on('error', (error) => {
    console.error(`Backend failed to listen on port ${PORT}: ${error.message}`);
    process.exit(1);
  });
}

startServer().catch((error) => {
  console.error('Backend failed to start:', error);
  process.exitCode = 1;
});