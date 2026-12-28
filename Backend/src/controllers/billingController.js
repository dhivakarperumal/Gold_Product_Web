const { randomUUID } = require('node:crypto');
const {
  createBilling,
  deleteBilling,
  exportBillingHistory: getBillingHistoryExport,
  getBillingById,
  getBillingPaymentHistory,
  getBillingByTackOrderId,
  getBillingProductsByIds,
  listBillings,
  recordBillingPayment,
  restoreBillingHistory,
  updateBilling
} = require('../modules/billingModule');
const { findGoldRateForPurity, getCurrentGoldRates } = require('../modules/goldRateModule');
const { getTackOrderById } = require('../modules/tackOrderModule');
const {
  findBillingCustomerByMobile,
  getLoanCustomerById,
  resolveBillingCustomerProfile
} = require('../modules/loanCustomerModule');
const { parseDateRange } = require('../utils/dateRange');
const { generateInvoiceNumber } = require('../modules/codeGenerationModule');

const PAYMENT_TYPES = new Set(['FULL_PAYMENT', 'EXCHANGE_GOLD']);
const PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Other']);
const MAX_ITEMS = 100;
const MAX_IMPORTED_BILLS = 2000;
const MAX_IMPORTED_PAYMENTS = 20000;
const DEFAULT_BILL_GST = { gst_rate: 0, tax_mode: 'Tax Exclusive' };

function normalizeText(value, field, maxLength, required = false) {
  if (typeof value !== 'string') return required ? { error: `${field} is required` } : { value: '' };
  const normalized = value.trim();
  if (required && !normalized) return { error: `${field} is required` };
  if (normalized.length > maxLength) return { error: `${field} must be ${maxLength} characters or fewer` };
  return { value: normalized };
}

function normalizeCustomerReferenceId(value, field) {
  if (value == null || value === '') return { value: '' };
  const id = String(value).trim();
  const numericId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(numericId) || numericId < 1) {
    return { error: `${field} is invalid` };
  }
  return { value: String(numericId) };
}

async function validateRegisteredBillingCustomers(customers, userId) {
  for (const [index, customer] of customers.entries()) {
    if (!customer.customer_id) continue;
    const registeredCustomer = await getLoanCustomerById(customer.customer_id, userId);
    if (!registeredCustomer) return `Customer ${index + 1} is not available in this shop`;
    customer.customer_id = String(registeredCustomer.id);
  }
  return null;
}

function normalizeBillingCustomerProfile(body) {
  const name = normalizeText(body.full_name, 'Customer name', 150, true);
  const mobile = normalizeText(body.mobile, 'Customer mobile', 15, true);
  const alternateMobile = normalizeText(body.alternate_mobile, 'Customer alternate mobile', 15);
  const email = normalizeText(body.email, 'Customer email', 254);
  const address = normalizeText(body.address, 'Customer address', 500);
  const error = name.error || mobile.error || alternateMobile.error || email.error || address.error;
  if (error) return { error };
  if (!/^[+\d][\d\s()-]{5,14}$/.test(mobile.value)) {
    return { error: 'Enter a valid customer mobile number' };
  }
  if (alternateMobile.value && !/^[+\d][\d\s()-]{5,14}$/.test(alternateMobile.value)) {
    return { error: 'Enter a valid customer alternate mobile number' };
  }
  if (email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
    return { error: 'Enter a valid customer email address' };
  }
  return {
    customer: {
      full_name: name.value,
      mobile: mobile.value,
      alternate_mobile: alternateMobile.value,
      email: email.value,
      address: address.value
    }
  };
}

async function getBillingCustomerByMobile(req, res, next) {
  const mobile = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
  if (!/^[+\d][\d\s()-]{5,14}$/.test(mobile)) {
    return res.status(400).json({ message: 'Enter a valid customer mobile number' });
  }
  try {
    const customer = await findBillingCustomerByMobile(mobile, req.adminUser.user_id);
    return res.json({ customer });
  } catch (error) {
    if (error.code === 'SHOP_NOT_LINKED') return res.status(403).json({ message: error.message });
    return next(error);
  }
}

async function postBillingCustomerProfile(req, res, next) {
  const { customer, error } = normalizeBillingCustomerProfile(req.body || {});
  if (error) return res.status(400).json({ message: error });
  try {
    const result = await resolveBillingCustomerProfile(customer, req.adminUser.user_id);
    return res.status(result.created ? 201 : 200).json(result.customer);
  } catch (createError) {
    if (createError.code === 'SHOP_NOT_LINKED') {
      return res.status(403).json({ message: createError.message });
    }
    if (createError.code === 'CUSTOMER_CONTACT_CONFLICT') {
      return res.status(409).json({ message: createError.message });
    }
    return next(createError);
  }
}

function normalizeMoney(value, field, required = true) {
  if (value === '' || value == null) {
    return required ? { error: `${field} is required` } : { value: 0 };
  }
  if (!['number', 'string'].includes(typeof value) || (typeof value === 'string' && !value.trim())) {
    return { error: `${field} must be a valid non-negative amount` };
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99) {
    return { error: `${field} must be a valid non-negative amount` };
  }
  return { value: Math.round((amount + Number.EPSILON) * 100) / 100 };
}

function normalizeHistoryDateTime(value, field, optional = false) {
  if ((value == null || value === '') && optional) return { value: null };
  if (typeof value !== 'string') return { error: `${field} must be a date and time` };
  const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/);
  if (!match) return { error: `${field} must use YYYY-MM-DD HH:mm:ss format` };
  const normalized = `${match[1]} ${match[2]}:${match[3] || '00'}`;
  const parsedDate = new Date(`${normalized.replace(' ', 'T')}Z`);
  if (!Number.isFinite(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 19).replace('T', ' ') !== normalized) {
    return { error: `${field} is not a valid date and time` };
  }
  return { value: normalized };
}

function normalizeHistoryArray(value, field, required) {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return { error: `${field} must contain valid JSON` };
    }
  }
  if (!Array.isArray(parsed)
    || (required && parsed.length === 0)
    || parsed.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    return { error: `${field} must be a valid array of objects` };
  }
  return { value: parsed };
}

function normalizeImportAmount(value, field) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return { error: `${field} must be a valid amount` };
  }
  return normalizeMoney(value, field);
}

function normalizeBillingHistoryImport(body) {
  if (!body || body.format !== 'gold-shop-billing-backup' || body.version !== 1) {
    return { error: 'Select a supported Gold Shop billing backup file' };
  }
  if (!Array.isArray(body.bills) || body.bills.length < 1 || body.bills.length > MAX_IMPORTED_BILLS) {
    return { error: `The backup must contain between 1 and ${MAX_IMPORTED_BILLS} bills` };
  }
  if (!Array.isArray(body.payments) || body.payments.length > MAX_IMPORTED_PAYMENTS) {
    return { error: `The backup can contain at most ${MAX_IMPORTED_PAYMENTS} payment records` };
  }

  const bills = [];
  const billsByInvoice = new Map();
  for (const [index, rawBill] of body.bills.entries()) {
    if (!rawBill || typeof rawBill !== 'object' || Array.isArray(rawBill)) {
      return { error: `Bill row ${index + 1} is invalid` };
    }
    const invoice = normalizeText(rawBill.invoice_no, `Bill row ${index + 1} invoice number`, 50, true);
    const invoiceKey = invoice.value?.toLowerCase();
    if (invoice.error) return { error: invoice.error };
    if (billsByInvoice.has(invoiceKey)) return { error: `Duplicate invoice number in backup: ${invoice.value}` };
    const customers = normalizeHistoryArray(rawBill.customers, `Bill ${invoice.value} customers`, true);
    const products = normalizeHistoryArray(rawBill.products, `Bill ${invoice.value} products`, true);
    const exchanges = normalizeHistoryArray(rawBill.exchanges, `Bill ${invoice.value} exchanges`, false);
    if (customers.error || products.error || exchanges.error) {
      return { error: customers.error || products.error || exchanges.error };
    }
    if (!PAYMENT_TYPES.has(rawBill.payment_type)) {
      return { error: `Bill ${invoice.value} has an invalid payment type` };
    }
    if ((rawBill.payment_type === 'EXCHANGE_GOLD' && exchanges.value.length === 0)
      || (rawBill.payment_type === 'FULL_PAYMENT' && exchanges.value.length > 0)) {
      return { error: `Bill ${invoice.value} has invalid exchange details` };
    }
    const amounts = {};
    for (const field of ['sub_total', 'discount_amount', 'gst_amount', 'total_amount', 'paid_amount', 'balance_due']) {
      const normalized = normalizeImportAmount(rawBill[field], `Bill ${invoice.value} ${field}`);
      if (normalized.error) return { error: normalized.error };
      amounts[field] = normalized.value;
    }
    const gstRate = Number(rawBill.gst_rate);
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
      return { error: `Bill ${invoice.value} has an invalid GST rate` };
    }
    if (!['Tax Exclusive', 'Tax Inclusive'].includes(rawBill.tax_mode)) {
      return { error: `Bill ${invoice.value} has an invalid tax mode` };
    }
    if (amounts.discount_amount > amounts.sub_total) {
      return { error: `Bill ${invoice.value} discount exceeds its subtotal` };
    }
    const createdAt = normalizeHistoryDateTime(rawBill.created_at, `Bill ${invoice.value} created_at`);
    const updatedAt = normalizeHistoryDateTime(rawBill.updated_at, `Bill ${invoice.value} updated_at`, true);
    if (createdAt.error || updatedAt.error) return { error: createdAt.error || updatedAt.error };
    const importedCustomers = customers.value.map((customer) => {
      const details = { ...customer };
      delete details.customer_id;
      return details;
    });
    const bill = {
      invoice_no: invoice.value,
      customers: importedCustomers,
      products: products.value,
      exchanges: exchanges.value,
      payment_type: rawBill.payment_type,
      sub_total: amounts.sub_total,
      discount_amount: amounts.discount_amount,
      gst_amount: amounts.gst_amount,
      gst_rate: Math.round(gstRate * 100) / 100,
      tax_mode: rawBill.tax_mode,
      total_amount: amounts.total_amount,
      paid_amount: amounts.paid_amount,
      balance_due: amounts.balance_due,
      created_at: createdAt.value,
      updated_at: updatedAt.value
    };
    bills.push(bill);
    billsByInvoice.set(invoiceKey, bill);
  }

  const payments = [];
  const paymentsByInvoice = new Map(bills.map((bill) => [bill.invoice_no, []]));
  for (const [index, rawPayment] of body.payments.entries()) {
    if (!rawPayment || typeof rawPayment !== 'object' || Array.isArray(rawPayment)) {
      return { error: `Payment row ${index + 1} is invalid` };
    }
    const invoice = normalizeText(rawPayment.invoice_no, `Payment row ${index + 1} invoice number`, 50, true);
    if (invoice.error || !billsByInvoice.has(invoice.value.toLowerCase())) {
      return { error: invoice.error || `Payment row ${index + 1} references a bill not in this backup` };
    }
    if (!['PAYMENT', 'REFUND'].includes(rawPayment.payment_kind)
      || !PAYMENT_METHODS.has(rawPayment.payment_method)) {
      return { error: `Payment row ${index + 1} has an invalid kind or payment method` };
    }
    const amount = normalizeImportAmount(rawPayment.amount, `Payment row ${index + 1} amount`);
    const paymentDate = normalizeHistoryDateTime(rawPayment.payment_date, `Payment row ${index + 1} payment_date`);
    if (amount.error || paymentDate.error) return { error: amount.error || paymentDate.error };
    const reference = rawPayment.reference_number == null
      ? ''
      : normalizeText(rawPayment.reference_number, `Payment row ${index + 1} reference number`, 100);
    if (reference.error) return { error: reference.error };
    const payment = {
      invoice_no: billsByInvoice.get(invoice.value.toLowerCase()).invoice_no,
      payment_kind: rawPayment.payment_kind,
      amount: amount.value,
      payment_method: rawPayment.payment_method,
      reference_number: reference.value,
      payment_date: paymentDate.value
    };
    payments.push(payment);
    paymentsByInvoice.get(payment.invoice_no).push(payment);
  }

  for (const bill of bills) {
    const totalCents = Math.round(bill.total_amount * 100);
    const paymentEvents = paymentsByInvoice.get(bill.invoice_no).sort(
      (left, right) => left.payment_date.localeCompare(right.payment_date)
    );
    let paidCents = 0;
    for (const payment of paymentEvents) {
      const amountCents = Math.round(payment.amount * 100);
      paidCents += payment.payment_kind === 'PAYMENT' ? amountCents : -amountCents;
      if (paidCents < 0 || paidCents > totalCents) {
        return { error: `Bill ${bill.invoice_no} has payments outside its valid balance` };
      }
    }
    const importedPaidCents = Math.round(bill.paid_amount * 100);
    const importedDueCents = Math.round(bill.balance_due * 100);
    const hasPaymentHistory = paymentEvents.length > 0;
    if ((hasPaymentHistory && paidCents !== importedPaidCents)
      || importedDueCents !== Math.max(totalCents - importedPaidCents, 0)) {
      return { error: `Bill ${bill.invoice_no} totals do not match its payment history` };
    }
  }

  return { value: { bills, payments } };
}

function normalizeWeight(value, field, required = true) {
  if (value === '' || value == null) {
    return required ? { error: `${field} is required` } : { value: 0 };
  }
  if (!['number', 'string'].includes(typeof value) || (typeof value === 'string' && !value.trim())) {
    return { error: `${field} must be a valid non-negative weight` };
  }
  const weight = Number(value);
  if (!Number.isFinite(weight) || weight < 0 || weight > 999999999.999) {
    return { error: `${field} must be a valid non-negative weight` };
  }
  return { value: Math.round((weight + Number.EPSILON) * 1000) / 1000 };
}

function normalizePeople(value, field) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} ${field}` };
  }
  const entries = [];
  for (const [index, person] of value.entries()) {
    if (!person || typeof person !== 'object' || Array.isArray(person)) {
      return { error: `${field} ${index + 1} is invalid` };
    }
    const name = normalizeText(person.name, `${field} ${index + 1} name`, 150, true);
    const phone = normalizeText(person.phone, `${field} ${index + 1} phone`, 32, true);
    const alternateMobile = normalizeText(person.alternate_mobile, `${field} ${index + 1} alternate mobile`, 15);
    const email = normalizeText(person.email, `${field} ${index + 1} email`, 254);
    const address = normalizeText(person.address, `${field} ${index + 1} address`, 500);
    if (name.error || phone.error || alternateMobile.error || email.error || address.error) {
      return { error: name.error || phone.error || alternateMobile.error || email.error || address.error };
    }
    if (alternateMobile.value && !/^[+\d][\d\s()-]{5,14}$/.test(alternateMobile.value)) {
      return { error: `${field} ${index + 1} alternate mobile is invalid` };
    }
    const customerId = normalizeCustomerReferenceId(person.customer_id, `${field} ${index + 1} customer ID`);
    if (customerId.error) return customerId;
    if (email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
      return { error: `${field} ${index + 1} email is invalid` };
    }
    entries.push({
      name: name.value,
      phone: phone.value,
      alternate_mobile: alternateMobile.value,
      email: email.value,
      address: address.value,
      ...(customerId.value ? { customer_id: customerId.value } : {})
    });
  }
  return { value: entries };
}

function normalizeManualJewelryDetails(item, field, index) {
  const prefix = `${field} ${index + 1}`;
  const grossWeight = normalizeWeight(item.gross_weight, `${prefix} gross weight`);
  const stoneWeight = normalizeWeight(item.stone_weight ?? 0, `${prefix} stone weight`, false);
  const metalType = normalizeText(item.metal_type, `${prefix} metal type`, 30, true);
  const purity = normalizeText(item.purity, `${prefix} purity`, 30);
  const rate = normalizeMoney(item.rate_per_gram, `${prefix} rate per gram`);
  const makingChargeType = normalizeText(item.making_charge_type, `${prefix} making charge type`, 32, true);
  const makingCharge = normalizeMoney(item.making_charge, `${prefix} making charge`);
  const wastageType = normalizeText(item.wastage_type, `${prefix} wastage type`, 32, true);
  const wastage = normalizeMoney(item.wastage, `${prefix} wastage`);
  const coolie = normalizeMoney(item.coolie ?? 0, `${prefix} coolie`);
  const values = [
    grossWeight, stoneWeight, metalType, purity, rate,
    makingChargeType, makingCharge, wastageType, wastage, coolie
  ];
  const error = values.find((value) => value.error)?.error;
  if (error) return { error };
  if (grossWeight.value <= 0) return { error: `${prefix} gross weight must be greater than zero` };
  if (stoneWeight.value > grossWeight.value) {
    return { error: `${prefix} stone weight cannot exceed gross weight` };
  }
  if (rate.value <= 0) return { error: `${prefix} rate per gram must be greater than zero` };
  if (!['Percentage', 'Fixed Amount'].includes(makingChargeType.value)) {
    return { error: `${prefix} making charge type is invalid` };
  }
  if (!['Percentage', 'Fixed Amount'].includes(wastageType.value)) {
    return { error: `${prefix} wastage type is invalid` };
  }
  if (makingChargeType.value === 'Percentage' && makingCharge.value > 100) {
    return { error: `${prefix} making charge percentage cannot exceed 100` };
  }
  if (wastageType.value === 'Percentage' && wastage.value > 100) {
    return { error: `${prefix} wastage percentage cannot exceed 100` };
  }

  const netWeight = Math.round((grossWeight.value - stoneWeight.value + Number.EPSILON) * 1000) / 1000;
  const goldValue = Math.round((netWeight * rate.value + Number.EPSILON) * 100) / 100;
  const makingChargeAmount = makingChargeType.value === 'Percentage'
    ? Math.round((goldValue * makingCharge.value + Number.EPSILON)) / 100
    : makingCharge.value;
  const wastageAmount = wastageType.value === 'Percentage'
    ? Math.round((goldValue * wastage.value + Number.EPSILON)) / 100
    : wastage.value;
  const calculatedPrice = Math.round(
    (goldValue + makingChargeAmount + wastageAmount + coolie.value + Number.EPSILON) * 100
  ) / 100;
  const enteredPrice = item.price == null || item.price === ''
    ? null
    : normalizeMoney(item.price, `${prefix} estimated item total`);
  if (enteredPrice?.error) return enteredPrice;
  const price = enteredPrice?.value ?? calculatedPrice;
  if (price <= 0) return { error: `${prefix} estimated item total must be greater than zero` };
  return {
    value: {
      metal_type: metalType.value,
      purity: purity.value,
      gross_weight: grossWeight.value,
      stone_weight: stoneWeight.value,
      net_gold_weight: netWeight,
      making_charge_type: makingChargeType.value,
      making_charge: makingCharge.value,
      making_charge_amount: makingChargeAmount,
      wastage_type: wastageType.value,
      wastage: wastage.value,
      wastage_amount: wastageAmount,
      coolie: coolie.value,
      rate_per_gram: rate.value,
      rate_unit: 'gram',
      gold_value: goldValue,
      price
    }
  };
}

function normalizeItems(value, field, withCredit = false) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} ${field}` };
  }
  const entries = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `${field} ${index + 1} is invalid` };
    }
    const defaultProductName = withCredit
      ? `${item.metal_type || 'Gold'} ${item.purity || ''} exchange item`.trim()
      : '';
    const rawProductName = withCredit && (typeof item.product_name !== 'string' || !item.product_name.trim())
      ? defaultProductName
      : item.product_name;
    const productName = normalizeText(rawProductName, `${field} ${index + 1} product name`, 150, true);
    const category = normalizeText(item.category, `${field} ${index + 1} category`, 100, true);
    const purity = normalizeText(item.purity, `${field} ${index + 1} purity`, 30);
    const metalType = withCredit
      ? normalizeText(item.metal_type == null ? 'Gold' : item.metal_type, `${field} ${index + 1} metal type`, 30, true)
      : { value: '' };
    if (productName.error || category.error || purity.error || metalType.error) {
      return { error: productName.error || category.error || purity.error || metalType.error };
    }
    const entry = {
      product_name: productName.value,
      category: category.value,
      purity: purity.value
    };
    if (withCredit) {
      entry.metal_type = metalType.value;
    } else {
      const quantity = Number(item.quantity ?? 1);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
        return { error: `${field} ${index + 1} quantity must be between 1 and 10000` };
      }
      if (item.product_id != null) {
        const productId = Number(item.product_id);
        if (!Number.isSafeInteger(productId) || productId < 1) {
          return { error: `${field} ${index + 1} must be selected from the catalog` };
        }
        entry.product_id = productId;
      }
      if (item.net_gold_weight != null) {
        const netWeight = normalizeWeight(item.net_gold_weight, `${field} ${index + 1} net weight`);
        if (netWeight.error || netWeight.value <= 0) {
          return { error: netWeight.error || `${field} ${index + 1} net weight must be greater than zero` };
        }
        entry.net_gold_weight = netWeight.value;
      }
      if (item.product_name_tamil != null) {
        const tamilName = normalizeText(item.product_name_tamil, `${field} ${index + 1} Tamil product name`, 150);
        if (tamilName.error) return tamilName;
        if (tamilName.value) entry.product_name_tamil = tamilName.value;
      }
      const hasManualJewelryDetails = !item.product_id && [
        item.metal_type, item.gross_weight, item.stone_weight, item.rate_per_gram,
        item.making_charge_type, item.making_charge, item.wastage_type, item.wastage, item.coolie
      ].some((value) => value != null && value !== '');
      let price;
      if (hasManualJewelryDetails) {
        const jewelryDetails = normalizeManualJewelryDetails(item, field, index);
        if (jewelryDetails.error) return jewelryDetails;
        Object.assign(entry, jewelryDetails.value);
        price = { value: jewelryDetails.value.price };
      } else {
        price = normalizeMoney(item.price, `${field} ${index + 1} price`);
        if (price.error) return price;
      }
      entry.quantity = quantity;
      entry.price = price.value;
      entry.total_price = Math.round((price.value * quantity + Number.EPSILON) * 100) / 100;
    }
    entries.push(entry);
  }
  return { value: entries };
}

function normalizeExchangeItems(value, currentRateSet) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} exchange items` };
  }
  const entries = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `exchange items ${index + 1} is invalid` };
    }
    const exchangeProductName = typeof item.product_name === 'string' && item.product_name.trim()
      ? item.product_name
      : `${item.metal_type || 'Gold'} ${item.purity || ''} exchange item`.trim();
    const productNameTamil = normalizeText(
      item.product_name_tamil,
      `exchange item ${index + 1} Tamil product name`,
      150
    );
    if (productNameTamil.error) return productNameTamil;
    const details = normalizeItems([{
      product_name: exchangeProductName,
      category: item.category,
      metal_type: item.metal_type,
      purity: item.purity
    }], 'exchange items', true);
    if (details.error) return { error: details.error.replace('exchange items 1', `exchange items ${index + 1}`) };
    const weight = normalizeWeight(item.weight, `exchange item ${index + 1} weight`);
    const wastageWeight = normalizeWeight(item.wastage_weight, `exchange item ${index + 1} wastage weight`, false);
    if (weight.error || wastageWeight.error) return { error: weight.error || wastageWeight.error };
    if (wastageWeight.value > weight.value) {
      return { error: `Exchange item ${index + 1} wastage weight cannot exceed its weight` };
    }

    const exchange = details.value[0];
    const rate = findGoldRateForPurity(currentRateSet, exchange.purity, exchange.metal_type);
    if (item.rate_per_unit == null || item.rate_per_unit === '') {
      return { error: `Exchange item ${index + 1} rate is required` };
    }
    const enteredRate = normalizeMoney(item.rate_per_unit, `exchange item ${index + 1} rate`);
    if (enteredRate.error) return enteredRate;
    if (weight.value <= 0) return { error: `Exchange item ${index + 1} weight must be greater than zero` };
    const netWeight = Math.round((weight.value - wastageWeight.value) * 1000) / 1000;
    const ratePerUnit = enteredRate.value;
    if (!Number.isFinite(ratePerUnit) || ratePerUnit <= 0) {
      return { error: `The rate for exchange item ${index + 1} is invalid` };
    }
    const rateUnit = rate?.rate_unit || (exchange.metal_type === 'Diamond' ? 'carat' : 'gram');
    entries.push({
      ...exchange,
      ...(productNameTamil.value ? { product_name_tamil: productNameTamil.value } : {}),
      weight: weight.value,
      wastage_weight: wastageWeight.value,
      net_weight: netWeight,
      weight_unit: rateUnit === 'carat' ? 'carat' : 'gram',
      rate_per_unit: ratePerUnit,
      rate_unit: rateUnit,
      credit_amount: Math.round((netWeight * ratePerUnit + Number.EPSILON) * 100) / 100
    });
  }
  return { value: entries };
}

function normalizeBilling(body, currentRateSet = null, gstDefaults = DEFAULT_BILL_GST, gstAmountOverride = null) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Billing details are required' };
  }
  const paymentType = body.payment_type;
  if (!PAYMENT_TYPES.has(paymentType)) return { error: 'Select a valid payment type' };
  const customers = normalizePeople(body.customers, 'customers');
  if (customers.error) return customers;
  const products = normalizeItems(body.products, 'products');
  if (products.error) return products;

  const rawExchanges = body.exchanges == null ? [] : body.exchanges;
  if (!Array.isArray(rawExchanges)) return { error: 'Exchanges must be an array' };
  if (paymentType === 'EXCHANGE_GOLD' && rawExchanges.length === 0) {
    return { error: 'Add at least one exchange item' };
  }
  if (paymentType === 'FULL_PAYMENT' && rawExchanges.length > 0) {
    return { error: 'Exchange items are only allowed with Exchange Gold payment' };
  }
  let exchanges = [];
  if (rawExchanges.length > 0) {
    const normalizedExchanges = normalizeExchangeItems(rawExchanges, currentRateSet);
    if (normalizedExchanges.error) return normalizedExchanges;
    exchanges = normalizedExchanges.value;
  }

  const subTotal = Math.round(products.value.reduce((sum, product) => sum + product.total_price, 0) * 100) / 100;
  const discount = normalizeMoney(body.discount_amount, 'Discount amount', false);
  if (discount.error) return discount;
  if (discount.value > subTotal) return { error: 'Discount cannot exceed the products subtotal' };
  const exchangeCredit = Math.round(exchanges.reduce((sum, exchange) => sum + exchange.credit_amount, 0) * 100) / 100;
  if (exchangeCredit > subTotal - discount.value) {
    return { error: 'Discount and exchange credit cannot exceed the purchased products subtotal' };
  }
  const rawGstRate = Object.prototype.hasOwnProperty.call(body, 'gst_rate')
    ? body.gst_rate
    : gstDefaults.gst_rate;
  if ((!['number', 'string'].includes(typeof rawGstRate))
    || (typeof rawGstRate === 'string' && !rawGstRate.trim())) {
    return { error: 'GST rate must be between 0 and 100' };
  }
  const numericGstRate = Number(rawGstRate);
  if (!Number.isFinite(numericGstRate) || numericGstRate < 0 || numericGstRate > 100) {
    return { error: 'GST rate must be between 0 and 100' };
  }
  const gstRate = Math.round(numericGstRate * 10000) / 10000;
  const taxMode = body.tax_mode == null ? gstDefaults.tax_mode : body.tax_mode;
  if (!['Tax Exclusive', 'Tax Inclusive'].includes(taxMode)) {
    return { error: 'Tax calculation mode is invalid' };
  }
  const netSubtotal = subTotal - discount.value - exchangeCredit;
  const calculatedGstAmount = gstRate === 0
    ? 0
    : taxMode === 'Tax Inclusive'
      ? Math.round((netSubtotal * gstRate / (100 + gstRate)) * 100) / 100
      : Math.round(netSubtotal * gstRate) / 100;
  const gstAmount = gstAmountOverride == null ? calculatedGstAmount : Number(gstAmountOverride);
  if (!Number.isFinite(gstAmount) || gstAmount < 0 || gstAmount > 9999999999.99) {
    return { error: 'GST amount is invalid' };
  }
  const calculatedTotalAmount = taxMode === 'Tax Inclusive'
    ? netSubtotal
    : Math.round((netSubtotal + gstAmount) * 100) / 100;
  const totalAmount = Math.round(calculatedTotalAmount);
  if (subTotal > 9999999999.99 || totalAmount > 9999999999.99) {
    return { error: 'Bill total exceeds the supported limit' };
  }

  return {
    billing: {
      invoice_no: '',
      customers: customers.value,
      products: products.value,
      exchanges,
      payment_type: paymentType,
      sub_total: subTotal,
      discount_amount: discount.value,
      gst_amount: gstAmount,
      gst_rate: gstRate,
      tax_mode: taxMode,
      total_amount: totalAmount
    }
  };
}

function mapSelectedProducts(rawProducts, catalogProducts) {
  if (!Array.isArray(rawProducts) || rawProducts.length < 1 || rawProducts.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products` };
  }
  const productIds = rawProducts.map((product, index) => {
    if (!product || typeof product !== 'object' || Array.isArray(product)) return null;
    const id = Number(product.product_id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  });
  const invalidIndex = productIds.findIndex((id) => id == null);
  if (invalidIndex !== -1) return { error: `Product ${invalidIndex + 1} must be selected from the catalog` };

  const byId = new Map(catalogProducts.map((product) => [Number(product.id), product]));
  const products = [];
  for (const [index, productId] of productIds.entries()) {
    const catalogProduct = byId.get(productId);
    if (!catalogProduct || catalogProduct.status !== 'Active') {
      return { error: `Product ${index + 1} is no longer active in the catalog` };
    }
    const price = Number(catalogProduct.final_selling_price) > 0
      ? Number(catalogProduct.final_selling_price)
      : Number(catalogProduct.offer_price) > 0
        ? Number(catalogProduct.offer_price)
        : Number(catalogProduct.mrp || 0);
    products.push({
      product_id: productId,
      quantity: Number(rawProducts[index].quantity ?? 1),
      product_name: catalogProduct.name,
      category: catalogProduct.category,
      purity: catalogProduct.purity || '',
      gross_weight: catalogProduct.gross_weight == null ? null : Number(catalogProduct.gross_weight),
      net_gold_weight: catalogProduct.net_gold_weight == null ? null : Number(catalogProduct.net_gold_weight),
      making_charge_type: catalogProduct.making_charge_type || '',
      making_charge: catalogProduct.making_charge == null ? null : Number(catalogProduct.making_charge),
      rate_per_gram: catalogProduct.gold_rate_per_gram == null ? null : Number(catalogProduct.gold_rate_per_gram),
      gold_value: catalogProduct.gold_value == null ? null : Number(catalogProduct.gold_value),
      mrp: catalogProduct.mrp == null ? null : Number(catalogProduct.mrp),
      offer_type: catalogProduct.offer_type || 'None',
      offer_price: catalogProduct.offer_price == null ? null : Number(catalogProduct.offer_price),
      discount_amount: catalogProduct.applied_discount == null ? 0 : Number(catalogProduct.applied_discount),
      tax_amount: catalogProduct.tax_amount == null ? 0 : Number(catalogProduct.tax_amount),
      price
    });
  }
  return { products };
}

async function resolveSelectedProducts(rawProducts, userId) {
  if (!Array.isArray(rawProducts) || rawProducts.length < 1 || rawProducts.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products` };
  }
  const productIds = rawProducts.map((product) => {
    const id = Number(product?.product_id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  });
  if (productIds.some((id) => id == null)) return mapSelectedProducts(rawProducts, []);
  const catalogProducts = await getBillingProductsByIds([...new Set(productIds)], userId);
  return mapSelectedProducts(rawProducts, catalogProducts);
}

async function resolveBillingProducts(rawProducts, userId) {
  if (!Array.isArray(rawProducts) || rawProducts.length < 1 || rawProducts.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products` };
  }
  const catalogEntries = [];
  for (const [index, product] of rawProducts.entries()) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) {
      return { error: `Product ${index + 1} is invalid` };
    }
    if (product.product_id != null && product.product_id !== '') {
      catalogEntries.push({ index, product });
    }
  }
  if (catalogEntries.length === 0) return { products: rawProducts };

  const resolvedCatalog = await resolveSelectedProducts(
    catalogEntries.map(({ product }) => product),
    userId
  );
  if (resolvedCatalog.error) return resolvedCatalog;
  const productsByIndex = new Map(catalogEntries.map(({ index }, catalogIndex) => (
    [index, resolvedCatalog.products[catalogIndex]]
  )));
  return {
    products: rawProducts.map((product, index) => productsByIndex.get(index) || product)
  };
}

async function getBillings(req, res, next) {
  const query = req.query || {};
  const range = parseDateRange(query);
  if (range.error) return res.status(400).json({ message: range.error });
  try {
    let customerFilter = null;
    if (query.customer_id != null && query.customer_id !== '') {
      const customerId = normalizeCustomerReferenceId(query.customer_id, 'Customer ID');
      if (customerId.error) return res.status(400).json({ message: customerId.error });
      const customer = await getLoanCustomerById(customerId.value, req.adminUser.user_id);
      if (!customer) return res.status(404).json({ message: 'Customer not found' });
      customerFilter = { customerId: customer.id, phone: customer.mobile };
    } else if (query.phone != null && query.phone !== '') {
      const phone = normalizeText(query.phone, 'Customer phone', 32, true);
      if (phone.error) return res.status(400).json({ message: phone.error });
      customerFilter = { customerId: '', phone: phone.value };
    }
    return res.json(await listBillings(req.adminUser.user_id, range, customerFilter));
  } catch (error) {
    return next(error);
  }
}

async function getBillingPayments(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  try {
    const payments = await getBillingPaymentHistory(id, req.adminUser.user_id);
    if (payments === null) return res.status(404).json({ message: 'Bill not found' });
    return res.json({ payments });
  } catch (error) {
    return next(error);
  }
}

async function exportBillingHistory(req, res, next) {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ message: range.error });
  try {
    return res.json(await getBillingHistoryExport(req.adminUser.user_id, range));
  } catch (error) {
    return next(error);
  }
}

async function importBillingHistory(req, res, next) {
  const normalized = normalizeBillingHistoryImport(req.body);
  if (normalized.error) return res.status(400).json({ message: normalized.error });
  try {
    const result = await restoreBillingHistory(
      normalized.value,
      req.adminUser.user_id,
      req.adminUser.id,
      req.adminUser.name || req.adminUser.username || 'Shop Admin'
    );
    return res.status(201).json(result);
  } catch (error) {
    if (error.code === 'BILLING_IMPORT_DUPLICATE' || error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: error.message || 'An invoice in this backup already exists' });
    }
    if (error.code === 'FUND_ADMIN_NOT_FOUND') {
      return res.status(403).json({ message: 'A valid admin identity is required to restore billing history' });
    }
    return next(error);
  }
}

async function getBillingByTackOrder(req, res, next) {
  const tackOrderId = validBillingId(req.params.tackOrderId);
  if (!tackOrderId) return res.status(400).json({ message: 'Invalid tack order ID' });
  try {
    const bill = await getBillingByTackOrderId(tackOrderId, req.adminUser.user_id);
    if (!bill) return res.status(404).json({ message: 'No bill found for this tack order' });
    return res.json(bill);
  } catch (error) {
    return next(error);
  }
}

async function postBilling(req, res, next) {
  try {
    let products;
    let tackOrder = null;
    if (req.body?.tack_order_id != null && req.body.tack_order_id !== '') {
      const tackOrderId = validBillingId(req.body.tack_order_id);
      if (!tackOrderId) return res.status(400).json({ message: 'Invalid tack order ID' });
      tackOrder = await getTackOrderById(tackOrderId, req.adminUser.user_id);
      if (!tackOrder) return res.status(404).json({ message: 'Tack order not found' });
      const orderItems = typeof tackOrder.items === 'string' ? JSON.parse(tackOrder.items) : tackOrder.items;
      if (!Array.isArray(orderItems) || orderItems.length < 1 || orderItems.length > MAX_ITEMS) {
        return res.status(400).json({ message: 'The tack order does not contain valid products' });
      }
      if (orderItems.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
        return res.status(400).json({ message: 'The tack order contains invalid product details' });
      }
      products = orderItems.map((item) => ({
        product_id: item.product_id,
        product_name: item.product_name,
        category: item.category || 'Tack Order',
        purity: item.purity || '',
        quantity: item.quantity,
        net_gold_weight: item.net_gold_weight,
        price: item.price
      }));
    } else {
      const resolved = await resolveBillingProducts(req.body?.products, req.adminUser.user_id);
      if (resolved.error) return res.status(400).json({ message: resolved.error });
      products = resolved.products;
    }
    const currentRateSet = req.body?.payment_type === 'EXCHANGE_GOLD'
      ? await getCurrentGoldRates(req.adminUser.user_id)
      : null;
    const gstDefaults = tackOrder
      ? {
        gst_rate: tackOrder.gst_included ? Number(tackOrder.gst_rate) : 0,
        tax_mode: 'Tax Exclusive'
      }
      : DEFAULT_BILL_GST;
    const { billing, error } = normalizeBilling(
      { ...req.body, products },
      currentRateSet,
      gstDefaults,
      tackOrder && req.body?.gst_rate == null ? tackOrder.gst_amount : null
    );
    if (error) return res.status(400).json({ message: error });
    const customerError = await validateRegisteredBillingCustomers(billing.customers, req.adminUser.user_id);
    if (customerError) return res.status(400).json({ message: customerError });
    billing.source_tack_order_id = tackOrder?.id ?? null;
    const collectedAmountResult = normalizeMoney(
      req.body?.cash_collected_amount,
      'Cash collected',
      false
    );
    if (collectedAmountResult.error) return res.status(400).json({ message: collectedAmountResult.error });
    const cashCollectedAmount = collectedAmountResult.value;
    const advanceAmount = Number(tackOrder?.advance_amount || 0);
    if (advanceAmount + cashCollectedAmount > billing.total_amount) {
      return res.status(400).json({ message: 'Tack order advance and cash collected cannot exceed the bill total' });
    }
    if (cashCollectedAmount > 0 && !PAYMENT_METHODS.has(req.body?.cash_collection_method)) {
      return res.status(400).json({ message: 'Select a valid payment method for the cash collected' });
    }
    billing.invoice_no = await generateInvoiceNumber(req.adminUser.user_id);
    let initialPayment = null;
    if (tackOrder && Number(tackOrder.advance_amount) > 0) {
      if (Number(tackOrder.advance_amount) > billing.total_amount) {
        return res.status(400).json({ message: 'Tack order advance cannot exceed the bill total' });
      }
      if (!PAYMENT_METHODS.has(req.body?.advance_payment_method)) {
        return res.status(400).json({ message: 'Select a valid payment method for the tack order advance' });
      }
      initialPayment = {
        amount: Number(tackOrder.advance_amount),
        payment_method: req.body.advance_payment_method,
        payment_date: new Date().toISOString().slice(0, 19).replace('T', ' '),
        reference_number: tackOrder.order_no,
        idempotency_key: `tack-order-advance:${req.adminUser.user_id}:${tackOrder.id}`,
        created_by: req.adminUser.id,
        updated_by: req.adminUser.user_id,
        created_by_user_id: req.adminUser.user_id,
        admin_name: req.adminUser.name || req.adminUser.username
      };
    }
    const cashCollectionPayment = cashCollectedAmount > 0 ? {
      amount: cashCollectedAmount,
      payment_method: req.body.cash_collection_method,
      payment_date: new Date().toISOString().slice(0, 19).replace('T', ' '),
      reference_number: billing.invoice_no,
      idempotency_key: `billing-cash-collection:${randomUUID()}`,
      created_by: req.adminUser.id,
      updated_by: req.adminUser.user_id,
      created_by_user_id: req.adminUser.user_id,
      admin_name: req.adminUser.name || req.adminUser.username
    } : null;
    const savedBill = await createBilling(
      billing,
      req.adminUser.user_id,
      initialPayment,
      cashCollectionPayment
    );
    return res.status(savedBill.already_exists ? 200 : 201).json(savedBill);
  } catch (error) {
    if (error.code === 'TACK_ORDER_NOT_FOUND') return res.status(404).json({ message: error.message });
    if (error.code === 'TACK_ORDER_NOT_READY') return res.status(409).json({ message: error.message });
    if (error.code === 'TACK_ORDER_ADVANCE_ALREADY_TRANSFERRED') {
      return res.status(409).json({ message: 'This tack order advance has already been transferred to a bill' });
    }
    if (error.code === 'FUND_ADMIN_NOT_FOUND') {
      return res.status(403).json({ message: 'A valid admin account is required to record the tack order advance' });
    }
    if (error.code === 'FUND_IDEMPOTENCY_CONFLICT') {
      return res.status(409).json({ message: 'The existing tack-order advance fund entry does not match this bill' });
    }
    return next(error);
  }
}

function validBillingId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function putBilling(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  try {
    const existing = await getBillingById(id, req.adminUser.user_id);
    if (!existing) return res.status(404).json({ message: 'Bill not found' });
    const { products, error: productsError } = await resolveBillingProducts(req.body?.products, req.adminUser.user_id);
    if (productsError) return res.status(400).json({ message: productsError });
    const currentRateSet = req.body?.payment_type === 'EXCHANGE_GOLD'
      ? await getCurrentGoldRates(req.adminUser.user_id)
      : null;
    const gstDefaults = {
      gst_rate: Number(existing.gst_rate) || 0,
      tax_mode: existing.tax_mode || 'Tax Exclusive'
    };
    const { billing, error } = normalizeBilling({ ...req.body, products }, currentRateSet, gstDefaults);
    if (error) return res.status(400).json({ message: error });
    if (Number(existing.paid_amount) > billing.total_amount) {
      return res.status(409).json({ message: 'The updated bill total cannot be less than the amount already paid.' });
    }
    const customerError = await validateRegisteredBillingCustomers(billing.customers, req.adminUser.user_id);
    if (customerError) return res.status(400).json({ message: customerError });
    billing.invoice_no = existing.invoice_no;
    const updated = await updateBilling(id, billing, req.adminUser.user_id);
    if (!updated) return res.status(404).json({ message: 'Bill not found' });
    return res.json(updated);
  } catch (error) {
    if (error.code === 'BILL_TOTAL_BELOW_PAID') {
      return res.status(409).json({ message: error.message });
    }
    return next(error);
  }
}

async function removeBilling(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  try {
    const deleted = await deleteBilling(id, req.adminUser.user_id);
    if (!deleted) return res.status(404).json({ message: 'Bill not found' });
    return res.status(204).end();
  } catch (error) {
    if (error.code === 'BILL_HAS_PAYMENT_HISTORY') {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ message: 'A bill with recorded payments cannot be deleted.' });
    }
    return next(error);
  }
}

async function postBillingPayment(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  const body = req.body || {};
  const paymentKind = body.payment_kind;
  const amount = Number(body.amount);
  const paymentMethod = body.payment_method;
  const idempotencyKey = body.idempotency_key;
  const paymentDate = typeof body.payment_date === 'string'
    && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/.test(body.payment_date)
    ? body.payment_date.replace('T', ' ')
    : null;
  const referenceNumber = body.reference_number == null ? '' : body.reference_number;
  if (!['PAYMENT', 'REFUND'].includes(paymentKind)
    || !Number.isFinite(amount) || amount <= 0 || amount > 9999999999.99
    || !['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Other'].includes(paymentMethod)
    || !paymentDate || typeof idempotencyKey !== 'string' || idempotencyKey.length < 1 || idempotencyKey.length > 150
    || typeof referenceNumber !== 'string' || referenceNumber.length > 100) {
    return res.status(400).json({ message: 'Enter a valid payment date, amount, and payment method' });
  }
  try {
    const bill = await recordBillingPayment(id, {
      payment_kind: paymentKind,
      amount: amount.toFixed(2),
      payment_method: paymentMethod,
      payment_date: paymentDate,
      reference_number: referenceNumber.trim(),
      idempotency_key: idempotencyKey,
      created_by: req.adminUser.id,
      updated_by: req.adminUser.user_id,
      created_by_user_id: req.adminUser.user_id,
      admin_name: req.adminUser.name || req.adminUser.username
    }, req.adminUser.user_id);
    return res.status(201).json(bill);
  } catch (error) {
    if (error.code === 'BILL_NOT_FOUND') return res.status(404).json({ message: error.message });
    if (error.code === 'FUND_ADMIN_NOT_FOUND') {
      return res.status(403).json({ message: 'A valid admin account is required to record this fund movement' });
    }
    if (['REFUND_EXCEEDS_PAID', 'INSUFFICIENT_FUNDS', 'PAYMENT_EXCEEDS_BALANCE'].includes(error.code)) {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'This billing payment has already been recorded' });
    return next(error);
  }
}

module.exports = {
  exportBillingHistory,
  getBillingPayments,
  getBillingCustomerByMobile,
  getBillings,
  getBillingByTackOrder,
  importBillingHistory,
  mapSelectedProducts,
  normalizeExchangeItems,
  normalizeBilling,
  normalizeBillingHistoryImport,
  postBillingPayment,
  postBillingCustomerProfile,
  putBilling,
  postBilling,
  removeBilling,
  resolveBillingProducts,
  resolveSelectedProducts
};
