const {
  addLoanCustomerDocuments,
  canAccessLoanCustomerPhoto,
  createLoanCustomer,
  deleteLoanCustomer,
  deleteLoanCustomerDocument,
  getLoanCustomerDocumentById,
  getLoanCustomerDocumentByRef,
  getLoanCustomerById,
  linkExistingLoanCustomer,
  listLoanCustomerDocumentNumbers,
  listLoanCustomerDocuments,
  listLoanCustomers,
  searchExistingLoanCustomers,
  updateLoanCustomerDocumentNumber,
  updateLoanCustomer
} = require('../modules/loanCustomerModule');
const { normalizeLoanCustomerDocumentNumber } = require('../utils/loanCustomerDocumentNumber');
const { parseDateRange } = require('../utils/dateRange');
const {
  getLoanCustomerDocumentPath,
  getLoanCustomerPhotoPath,
  isValidLoanCustomerDocument,
  isValidLoanCustomerPhoto,
  removeLoanCustomerDocuments,
  removeLoanCustomerPhoto
} = require('../middleware/loanCustomerPhotoUpload');
const fs = require('node:fs');

const CUSTOMER_TYPES = new Set(['Individual', 'Business']);
const GENDERS = new Set(['Male', 'Female', 'Other']);
const KYC_STATUSES = new Set(['Pending', 'Verified', 'Rejected']);
const DOCUMENT_TYPES = new Set([
  'aadhaar', 'pan', 'voter_id', 'driving_license', 'passport', 'ration_card', 'other'
]);
const DOCUMENT_SIDES = new Set(['front', 'back']);
const FIELDS = [
  'customer_type', 'full_name', 'mobile', 'alternate_mobile', 'email', 'date_of_birth',
  'gender', 'occupation', 'address', 'city', 'district', 'state', 'pincode',
  'guarantor_name', 'guarantor_mobile', 'guarantor_email', 'guarantor_relationship', 'guarantor_address',
  'kyc_status', 'photo_url', 'guarantor_photo_url', 'notes'
];
const MAX_LENGTHS = {
  customer_type: 20,
  full_name: 150,
  mobile: 15,
  alternate_mobile: 15,
  email: 254,
  guarantor_email: 254,
  gender: 30,
  occupation: 100,
  city: 100,
  district: 100,
  state: 100,
  pincode: 10,
  guarantor_name: 150,
  guarantor_mobile: 15,
  guarantor_relationship: 100,
  kyc_status: 20
};

function normalizeCustomer(body) {
  const customer = {};
  for (const field of FIELDS) {
    const value = body[field];
    customer[field] = value == null || value === '' ? null : String(value).trim();
  }
  customer.customer_type = customer.customer_type || 'Individual';
  customer.kyc_status = customer.kyc_status || 'Pending';
  customer.full_name = customer.full_name || '';
  customer.mobile = customer.mobile || '';
  customer.photo_url = customer.photo_url || null;
  customer.guarantor_photo_url = customer.guarantor_photo_url || null;

  for (const [field, maxLength] of Object.entries(MAX_LENGTHS)) {
    if (customer[field] && customer[field].length > maxLength) {
      return { error: `${field.replaceAll('_', ' ')} must be ${maxLength} characters or fewer` };
    }
  }
  if (!customer.full_name || !customer.mobile) {
    return { error: 'Customer name and primary mobile are required' };
  }
  if (!customer.gender) {
    return { error: 'Gender is required' };
  }
  if (!GENDERS.has(customer.gender)) {
    return { error: 'Gender must be Male, Female, or Other' };
  }
  if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
    return { error: 'Enter a valid email address' };
  }
  if (!CUSTOMER_TYPES.has(customer.customer_type)) {
    return { error: 'Customer type must be Individual or Business' };
  }
  if (!KYC_STATUSES.has(customer.kyc_status)) {
    return { error: 'KYC status must be Pending, Verified, or Rejected' };
  }
  const phoneFields = [
    ['mobile', 'primary mobile'],
    ['alternate_mobile', 'alternate mobile'],
    ['guarantor_mobile', 'guarantor mobile']
  ];
  const invalidPhone = phoneFields.find(([field]) =>
    customer[field] && !/^[+\d][\d\s()-]{5,14}$/.test(customer[field])
  );
  if (invalidPhone) return { error: `Enter a valid ${invalidPhone[1]} number` };
  if (customer.date_of_birth && !/^\d{4}-\d{2}-\d{2}$/.test(customer.date_of_birth)) {
    return { error: 'Date of birth must use YYYY-MM-DD format' };
  }
  if (customer.photo_url && !getLoanCustomerPhotoPath(customer.photo_url)) {
    return { error: 'Photo reference is invalid' };
  }
  if (customer.guarantor_photo_url && !getLoanCustomerPhotoPath(customer.guarantor_photo_url)) {
    return { error: 'Guarantor photo reference is invalid' };
  }
  return { customer };
}

function normalizeCustomerUsername(value) {
  const username = typeof value === 'string' ? value.trim() : '';
  if (!username) return { error: 'Username is required' };
  if (username.length > 150) return { error: 'Username must be 150 characters or fewer' };
  return { username };
}

function duplicateCustomerAccountMessage(error) {
  const detail = String(error.message || '').toLowerCase();
  if (detail.includes('phone') || detail.includes('email')) {
    return 'An account already uses this email or mobile number. Verify the customer identity before registering again.';
  }
  if (detail.includes('username')) return 'Could not create a customer login username. Please try again.';
  return 'This customer account name, email, or mobile number is already registered.';
}

function validId(value) {
  return /^\d+$/.test(value) && BigInt(value) > 0n;
}

function getCustomerOwnerUserId(req) {
  return req.adminUser.role === 'superadmin' ? undefined : req.adminUser.user_id;
}

function getCustomerOwnerShopId(req) {
  if (req.adminUser.role === 'superadmin') return undefined;
  return req.adminUser.gold_shop_id || -1;
}

async function getCustomers(req, res, next) {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ message: range.error });
  try {
    return res.json(await listLoanCustomers(
      String(req.query.search || '').trim(),
      range,
      getCustomerOwnerUserId(req)
    ));
  } catch (error) {
    return next(error);
  }
}

async function getExistingCustomerMatches(req, res, next) {
  const mobile = String(req.query.mobile || '').trim();
  const email = String(req.query.email || '').trim();
  if (!mobile && !email) {
    return res.status(400).json({ message: 'Enter a mobile number or email address to search' });
  }
  try {
    return res.json(await searchExistingLoanCustomers({ mobile, email }));
  } catch (error) {
    return next(error);
  }
}

async function postLinkExistingCustomer(req, res, next) {
  const customerId = String(req.body?.customer_id || '');
  if (!validId(customerId)) return res.status(400).json({ message: 'Customer ID is invalid' });
  const fullName = String(req.body?.full_name || '').trim();
  const mobile = String(req.body?.mobile || '').trim();
  const email = String(req.body?.email || '').trim();
  if (!fullName || !mobile) {
    return res.status(400).json({ message: 'Customer name and mobile are required to verify the match' });
  }
  try {
    const result = await linkExistingLoanCustomer(
      customerId,
      { full_name: fullName, mobile, email },
      req.adminUser.user_id
    );
    return res.status(result.already_linked ? 200 : 201).json(result);
  } catch (error) {
    if (error.code === 'CUSTOMER_IDENTITY_MISMATCH') {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === 'SHOP_NOT_LINKED') {
      return res.status(403).json({ message: error.message });
    }
    return next(error);
  }
}

async function getCustomerById(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  try {
    const customer = await getLoanCustomerById(req.params.id, getCustomerOwnerUserId(req));
    if (!customer) return res.status(404).json({ message: 'Customer not found' });
    return res.json(customer);
  } catch (error) {
    return next(error);
  }
}

async function postCustomer(req, res, next) {
  const { customer, error } = normalizeCustomer(req.body || {});
  if (error) return res.status(400).json({ message: error });
  const { username, error: usernameError } = normalizeCustomerUsername(customer.full_name);
  if (usernameError) return res.status(400).json({ message: usernameError });
  const password = typeof req.body.password === 'string' ? req.body.password : customer.mobile;
  try {
    const savedCustomer = await createLoanCustomer(
      customer,
      username,
      password,
      req.adminUser.user_id
    );
    return res.status(savedCustomer.linked_existing ? 200 : 201).json(savedCustomer);
  } catch (createError) {
    if (createError.code === 'EXISTING_CUSTOMER_FOUND') {
      return res.status(409).json({
        code: createError.code,
        message: 'Existing customer found. Verify the customer details and link this profile to your shop.',
        existing_customer: createError.existing_customer
      });
    }
    if (createError.code === 'CUSTOMER_CONTACT_CONFLICT') {
      return res.status(409).json({
        code: createError.code,
        message: 'The mobile number or email matches an existing profile, but the contact details do not match. Verify the customer identity before continuing.'
      });
    }
    if (createError.code === 'DUPLICATE_EMAIL' || createError.code === 'DUPLICATE_PHONE') {
      return res.status(409).json({
        message: createError.code === 'DUPLICATE_EMAIL'
          ? 'This email belongs to a different customer account. Verify the customer identity before continuing.'
          : 'This mobile number belongs to a different customer account. Verify the customer identity before continuing.'
      });
    }
    if (createError.code === 'SHOP_NOT_LINKED') {
      return res.status(403).json({ message: createError.message });
    }
    if (createError.code === 'INVALID_CUSTOMER_PASSWORD') {
      return res.status(400).json({ message: createError.message });
    }
    if (createError.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: duplicateCustomerAccountMessage(createError) });
    }
    return next(createError);
  }
}

async function postCustomerPhoto(req, res, next) {
  if (!req.file) return res.status(400).json({ message: 'Choose a JPG, PNG, or WEBP photo' });
  try {
    if (!isValidLoanCustomerPhoto(req.file.path, req.file.mimetype)) {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({ message: 'The uploaded file is not a valid JPG, PNG, or WEBP image' });
    }
    return res.status(201).json({
      photo_url: `/api/loan-customers/photos/${req.file.filename}`
    });
  } catch (error) {
    return next(error);
  }
}

async function getCustomerPhoto(req, res, next) {
  const photoUrl = `/api/loan-customers/photos/${req.params.filename}`;
  const filePath = getLoanCustomerPhotoPath(photoUrl);
  if (!filePath) return res.status(400).json({ message: 'Photo reference is invalid' });
  try {
    if (!await canAccessLoanCustomerPhoto(photoUrl, getCustomerOwnerUserId(req))) {
      return res.status(404).json({ message: 'Customer photo not found' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: 'Customer photo not found' });
    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    return next(error);
  }
}

async function getCustomerDocuments(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  try {
    if (!await getLoanCustomerById(req.params.id, getCustomerOwnerUserId(req))) {
      return res.status(404).json({ message: 'Customer not found' });
    }
    return res.json(await listLoanCustomerDocuments(req.params.id, getCustomerOwnerShopId(req)));
  } catch (error) {
    return next(error);
  }
}

async function getCustomerDocumentNumbers(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  try {
    if (!await getLoanCustomerById(req.params.id, getCustomerOwnerUserId(req))) {
      return res.status(404).json({ message: 'Customer not found' });
    }
    return res.json(await listLoanCustomerDocumentNumbers(
      req.params.id,
      getCustomerOwnerShopId(req)
    ));
  } catch (error) {
    return next(error);
  }
}

async function putCustomerDocumentNumber(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  const documentType = String(req.body?.document_type || '').trim();
  const { documentNumber, error } = normalizeLoanCustomerDocumentNumber(
    documentType,
    req.body?.document_number
  );
  if (error) return res.status(400).json({ message: error });
  try {
    if (!await getLoanCustomerById(req.params.id, getCustomerOwnerUserId(req))) {
      return res.status(404).json({ message: 'Customer not found' });
    }
    await updateLoanCustomerDocumentNumber(
      req.params.id,
      documentType,
      documentNumber,
      getCustomerOwnerShopId(req)
    );
    return res.json(await listLoanCustomerDocuments(
      req.params.id,
      getCustomerOwnerShopId(req)
    ));
  } catch (error) {
    return next(error);
  }
}

async function postCustomerDocuments(req, res, next) {
  const files = req.files || [];
  const cleanup = () => Promise.all(files.map((file) => fs.promises.unlink(file.path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  })));
  let documentsPersisted = false;
  if (!validId(req.params.id)) {
    await cleanup();
    return res.status(400).json({ message: 'Customer ID is invalid' });
  }
  const documentType = String(req.body.document_type || '').trim();
  const documentSide = String(req.body.document_side || '').trim();
  if (!DOCUMENT_TYPES.has(documentType)) {
    await cleanup();
    return res.status(400).json({ message: 'Select a supported KYC document type' });
  }
  if (!DOCUMENT_SIDES.has(documentSide)) {
    await cleanup();
    return res.status(400).json({ message: 'Select the front or back side of the document' });
  }
  const { documentNumber, error } = normalizeLoanCustomerDocumentNumber(
    documentType,
    req.body.document_number
  );
  if (error) {
    await cleanup();
    return res.status(400).json({ message: error });
  }
  if (files.length === 0) return res.status(400).json({ message: 'Choose at least one document file' });

  try {
    if (!await getLoanCustomerById(req.params.id, getCustomerOwnerUserId(req))) {
      await cleanup();
      return res.status(404).json({ message: 'Customer not found' });
    }
    for (const file of files) {
      if (!isValidLoanCustomerDocument(file.path, file.mimetype)) {
        await cleanup();
        return res.status(400).json({ message: 'One or more files are not valid PDF, PNG, or JPG documents' });
      }
    }
    const documents = files.map((file) => ({
      document_type: documentType,
      document_side: documentSide,
      document_number: documentNumber,
      file_ref: `/api/loan-customers/documents/${file.filename}`,
      original_name: file.originalname.slice(0, 255),
      mime_type: file.mimetype,
      file_size: file.size
    }));
    const saved = await addLoanCustomerDocuments(
      req.params.id,
      documents,
      getCustomerOwnerShopId(req)
    );
    documentsPersisted = true;
    await removeLoanCustomerDocuments(saved.replacedDocuments);
    return res.status(201).json(saved.documents);
  } catch (error) {
    if (!documentsPersisted) await cleanup();
    return next(error);
  }
}

async function getCustomerDocument(req, res, next) {
  const fileRef = `/api/loan-customers/documents/${req.params.filename}`;
  const filePath = getLoanCustomerDocumentPath(fileRef);
  if (!filePath) return res.status(400).json({ message: 'Document reference is invalid' });
  try {
    const document = await getLoanCustomerDocumentByRef(fileRef, getCustomerOwnerUserId(req));
    if (!document || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Customer document not found' });
    }
    res.set('Content-Type', document.mime_type);
    res.set('Content-Disposition', `inline; filename="${encodeURIComponent(document.original_name)}"`);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    return next(error);
  }
}

async function removeCustomerDocument(req, res, next) {
  if (!validId(req.params.documentId)) return res.status(400).json({ message: 'Document ID is invalid' });
  try {
    const customer = await getLoanCustomerById(req.params.id, getCustomerOwnerUserId(req));
    const document = await getLoanCustomerDocumentById(
      req.params.documentId,
      getCustomerOwnerShopId(req)
    );
    if (!customer || !document || String(document.customer_id) !== String(req.params.id)) {
      return res.status(404).json({ message: 'Customer document not found' });
    }
    if (!await deleteLoanCustomerDocument(
      req.params.documentId,
      getCustomerOwnerShopId(req)
    )) {
      return res.status(404).json({ message: 'Customer document not found' });
    }
    await removeLoanCustomerDocuments([document]);
    return res.json({ message: 'Customer document deleted successfully' });
  } catch (error) {
    return next(error);
  }
}

async function putCustomer(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  const body = req.body || {};
  const { customer, error } = normalizeCustomer(body);
  if (error) return res.status(400).json({ message: error });
  try {
    const ownerUserId = getCustomerOwnerUserId(req);
    const existing = await getLoanCustomerById(req.params.id, ownerUserId);
    if (!existing) {
      return res.status(404).json({ message: 'Customer not found' });
    }
    if (!Object.prototype.hasOwnProperty.call(body, 'guarantor_photo_url')) {
      customer.guarantor_photo_url = existing.guarantor_photo_url || null;
    }
    const updated = await updateLoanCustomer(
      req.params.id,
      customer,
      req.adminUser.user_id,
      ownerUserId
    );
    const retainedPhotoReferences = new Set(
      [updated.photo_url, updated.guarantor_photo_url].filter(Boolean)
    );
    const oldPhotoReferences = new Set(
      [existing.photo_url, existing.guarantor_photo_url].filter(Boolean)
    );
    for (const reference of oldPhotoReferences) {
      if (!retainedPhotoReferences.has(reference)) {
        await removeLoanCustomerPhoto(reference);
      }
    }
    return res.json(updated);
  } catch (updateError) {
    return next(updateError);
  }
}

async function verifyCustomerKyc(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  try {
    const ownerUserId = getCustomerOwnerUserId(req);
    const existing = await getLoanCustomerById(req.params.id, ownerUserId);
    if (!existing) return res.status(404).json({ message: 'Customer not found' });
    if (existing.kyc_status === 'Verified') return res.json(existing);
    return res.json(await updateLoanCustomer(
      req.params.id,
      { kyc_status: 'Verified' },
      req.adminUser.user_id,
      ownerUserId
    ));
  } catch (error) {
    return next(error);
  }
}

async function removeCustomer(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Customer ID is invalid' });
  try {
    const ownerUserId = getCustomerOwnerUserId(req);
    const customer = await getLoanCustomerById(req.params.id, ownerUserId);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });
    const documents = await listLoanCustomerDocuments(
      req.params.id,
      getCustomerOwnerShopId(req)
    );
    if (!await deleteLoanCustomer(req.params.id, ownerUserId)) {
      return res.status(404).json({ message: 'Customer not found' });
    }
    if (!await getLoanCustomerById(req.params.id)) {
      for (const reference of new Set(
        [customer.photo_url, customer.guarantor_photo_url].filter(Boolean)
      )) {
        await removeLoanCustomerPhoto(reference);
      }
      await removeLoanCustomerDocuments(documents);
    }
    return res.json({ message: 'Customer removed from this shop successfully' });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ message: 'This customer has loan records and cannot be deleted.' });
    }
    return next(error);
  }
}

module.exports = {
  getCustomerById,
  getExistingCustomerMatches,
  getCustomerById,
  getCustomerDocument,
  getCustomerDocuments,
  getCustomerDocumentNumbers,
  putCustomerDocumentNumber,
  getCustomerPhoto,
  getCustomers,
  duplicateCustomerAccountMessage,
  normalizeCustomer,
  normalizeCustomerUsername,
  postCustomer,
  postLinkExistingCustomer,
  postCustomerDocuments,
  postCustomerPhoto,
  putCustomer,
  verifyCustomerKyc,
  removeCustomerDocument,
  removeCustomer
};
