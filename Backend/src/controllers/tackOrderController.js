const {
  createTackOrder,
  getTackOrderProductsByIds,
  getFirstProductImage,
  getTackOrderById,
  listTackOrders,
  MANUAL_ORDER_STATUSES,
  updateTackOrder,
  updateTackOrderStatus
} = require('../modules/tackOrderModule');
const { getLoanCustomerById } = require('../modules/loanCustomerModule');
const { calculateProductPricing } = require('../services/productPricing');

const MAX_ITEMS = 100;
const MAX_AMOUNT = 9999999999.99;
const MAX_WEIGHT = 999999999.999;

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeText(value, field, maxLength, required = false) {
  if (typeof value !== 'string') return required ? { error: `${field} is required` } : { value: '' };
  const normalized = value.trim();
  if (required && !normalized) return { error: `${field} is required` };
  if (normalized.length > maxLength) return { error: `${field} must be ${maxLength} characters or fewer` };
  return { value: normalized };
}

function normalizeCustomerReferenceId(value) {
  if (value == null || value === '') return { value: '' };
  const id = String(value).trim();
  const numericId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(numericId) || numericId < 1) {
    return { error: 'Selected customer ID is invalid' };
  }
  return { value: String(numericId) };
}

async function validateRegisteredCustomer(customer, userId) {
  if (!customer.customer_id) return null;
  const registeredCustomer = await getLoanCustomerById(customer.customer_id, userId);
  if (!registeredCustomer) return 'Selected customer is not available in this shop';
  customer.customer_id = String(registeredCustomer.id);
  return null;
}

function parseTackOrderItems(value) {
  const items = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(items)) {
    throw new TypeError('A tack order contains an invalid products list');
  }
  return items;
}

async function addCatalogMetalTypes(orders, userId, { includeImages = false } = {}) {
  const itemsByOrder = orders.map((order) => parseTackOrderItems(order.items));
  const productIds = [...new Set(itemsByOrder
    .flat()
    .map((item) => Number(item.product_id))
    .filter((id) => Number.isSafeInteger(id) && id > 0))];
  const catalogProducts = await getTackOrderProductsByIds(productIds, userId, { includeMedia: includeImages });
  const productsById = new Map(catalogProducts.map((product) => [Number(product.id), product]));
  return orders.map((order, orderIndex) => ({
    ...order,
    items: itemsByOrder[orderIndex].map((item) => ({
      ...item,
      metal_type: item.metal_type || productsById.get(Number(item.product_id))?.metal_type || '',
      ...(!item.image && includeImages && productsById.has(Number(item.product_id))
        ? { image: getFirstProductImage(productsById.get(Number(item.product_id))) }
        : {})
    }))
  }));
}

function normalizeTackOrder(body, catalogProducts) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Tack order details are required' };
  }
  const rawCustomer = body.customer;
  if (!rawCustomer || typeof rawCustomer !== 'object' || Array.isArray(rawCustomer)) {
    return { error: 'Customer details are required' };
  }
  const customer = {
    name: normalizeText(rawCustomer.name, 'Customer name', 150, true),
    phone: normalizeText(rawCustomer.phone, 'Customer phone', 32, true),
    email: normalizeText(rawCustomer.email, 'Customer email', 254),
    city: normalizeText(rawCustomer.city, 'Customer city', 100),
    district: normalizeText(rawCustomer.district, 'Customer district', 100),
    state: normalizeText(rawCustomer.state, 'Customer state', 100),
    pincode: normalizeText(rawCustomer.pincode, 'Customer PIN code', 6),
    address: normalizeText(rawCustomer.address, 'Customer address', 500)
  };
  const customerError = Object.values(customer).find((field) => field.error)?.error;
  if (customerError) return { error: customerError };
  if (customer.email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.value)) {
    return { error: 'Customer email is invalid' };
  }
  if (customer.pincode.value && !/^\d{6}$/.test(customer.pincode.value)) {
    return { error: 'Customer PIN code must contain 6 digits' };
  }
  const customerId = normalizeCustomerReferenceId(rawCustomer.customer_id);
  if (customerId.error) return customerId;
  const normalizedCustomer = Object.fromEntries(
    Object.entries(customer).map(([field, result]) => [field, result.value])
  );
  if (customerId.value) normalizedCustomer.customer_id = customerId.value;

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products` };
  }
  if (!Array.isArray(catalogProducts)) return { error: 'Products could not be verified' };
  const productsById = new Map(catalogProducts.map((product) => [Number(product.id), product]));
  const items = [];
  for (const [index, rawItem] of body.items.entries()) {
    const productId = Number(rawItem?.product_id);
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return { error: `Product ${index + 1} must be selected from the catalog` };
    }
    const product = productsById.get(productId);
    if (!product || product.status !== 'Active') {
      return { error: `Product ${index + 1} is no longer active in the catalog` };
    }
    const quantity = Number(rawItem.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
      return { error: `Product ${index + 1} quantity must be between 1 and 10000` };
    }
    const variantColor = normalizeText(rawItem.variant_color, `Product ${index + 1} color`, 100);
    const variantSize = normalizeText(rawItem.variant_size, `Product ${index + 1} size`, 100);
    if (variantColor.error || variantSize.error) return { error: variantColor.error || variantSize.error };
    let rawPrice = Number(product.final_selling_price) > 0
      ? Number(product.final_selling_price)
      : Number(product.offer_price) > 0
        ? Number(product.offer_price)
        : Number(product.mrp || 0);
    let netGoldWeight;
    const hasNetGoldWeight = rawItem && Object.prototype.hasOwnProperty.call(rawItem, 'net_gold_weight');
    if (hasNetGoldWeight) {
      const requestedWeight = Number(rawItem.net_gold_weight);
      const roundedWeight = Math.round((requestedWeight + Number.EPSILON) * 1000) / 1000;
      if (!Number.isFinite(requestedWeight) || requestedWeight <= 0 || requestedWeight > MAX_WEIGHT
        || Math.abs(requestedWeight - roundedWeight) > 0.0000001) {
        return { error: `Product ${index + 1} net weight must be positive and have at most 3 decimal places` };
      }
      netGoldWeight = roundedWeight;

      if (netGoldWeight !== Number(product.net_gold_weight)) {
        const goldRate = Number(product.gold_rate_per_gram);
        if (Number.isFinite(goldRate) && goldRate > 0) {
          try {
            rawPrice = calculateProductPricing(
              { ...product, net_gold_weight: netGoldWeight },
              goldRate
            ).final_selling_price;
          } catch {
            return { error: `Product ${index + 1} has invalid pricing settings for its custom weight` };
          }
        } else {
          const originalWeight = Number(product.net_gold_weight);
          if (!Number.isFinite(originalWeight) || originalWeight <= 0) {
            return { error: `Product ${index + 1} needs an original weight to calculate its custom price` };
          }
          rawPrice = roundMoney(rawPrice * netGoldWeight / originalWeight);
        }
      }
    }
    if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > MAX_AMOUNT) {
      return { error: `Product ${index + 1} has an invalid catalog price` };
    }
    const price = roundMoney(rawPrice);
    const item = {
      product_id: productId,
      product_name: product.name,
      category: product.category || '',
      metal_type: product.metal_type || '',
      purity: product.purity || '',
      variant_color: variantColor.value,
      variant_size: variantSize.value,
      quantity,
      price,
      total_price: roundMoney(price * quantity)
    };
    const image = getFirstProductImage(product);
    if (image) item.image = image;
    if (hasNetGoldWeight) item.net_gold_weight = netGoldWeight;
    items.push(item);
  }

  const gstIncluded = body.gst_included;
  const rawGstRate = body.gst_rate;
  if ((typeof rawGstRate !== 'number' && typeof rawGstRate !== 'string')
    || (typeof rawGstRate === 'string' && !rawGstRate.trim())) {
    return { error: 'Enter a valid GST selection and rate between 0 and 100' };
  }
  const gstRate = Number(rawGstRate);
  if (typeof gstIncluded !== 'boolean'
    || !Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
    return { error: 'Enter a valid GST selection and rate between 0 and 100' };
  }
  if (!['Percent', 'Fixed'].includes(body.discount_type)) {
    return { error: 'Select a valid discount type' };
  }
  const discountValue = Number(body.discount_value);
  if (!Number.isFinite(discountValue) || discountValue < 0
    || (body.discount_type === 'Percent' && discountValue > 100)
    || discountValue > MAX_AMOUNT) {
    return { error: 'Discount must be a valid non-negative amount' };
  }
  const advanceAmount = Number(body.advance_amount);
  if (!Number.isFinite(advanceAmount) || advanceAmount < 0 || advanceAmount > MAX_AMOUNT) {
    return { error: 'Advance amount must be a valid non-negative amount' };
  }

  const subTotal = roundMoney(items.reduce((sum, item) => sum + item.total_price, 0));
  const gstAmount = gstIncluded ? roundMoney(subTotal * gstRate / 100) : 0;
  const requestedDiscount = body.discount_type === 'Percent'
    ? roundMoney(subTotal * discountValue / 100)
    : discountValue;
  const discountAmount = roundMoney(Math.min(subTotal, requestedDiscount));
  const totalAmount = roundMoney(Math.max(0, subTotal + gstAmount - discountAmount));
  const normalizedAdvance = roundMoney(advanceAmount);
  if (subTotal > MAX_AMOUNT || totalAmount > MAX_AMOUNT) {
    return { error: 'Tack order total exceeds the supported limit' };
  }
  if (normalizedAdvance > totalAmount) {
    return { error: 'Advance amount cannot exceed the order total' };
  }

  return {
    tackOrder: {
      customer: normalizedCustomer,
      items,
      sub_total: subTotal,
      gst_included: gstIncluded,
      gst_rate: roundMoney(gstRate),
      gst_amount: gstAmount,
      discount_type: body.discount_type,
      discount_value: roundMoney(discountValue),
      discount_amount: discountAmount,
      total_amount: totalAmount,
      payment_status: normalizedAdvance >= totalAmount ? 'Paid' : 'Pending',
      advance_amount: normalizedAdvance,
      balance_due: roundMoney(totalAmount - normalizedAdvance)
    }
  };
}

async function postTackOrder(req, res, next) {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    return res.status(400).json({ message: `Add between 1 and ${MAX_ITEMS} products` });
  }
  const productIds = items.map((item) => Number(item?.product_id));
  if (productIds.some((id) => !Number.isSafeInteger(id) || id < 1)) {
    return res.status(400).json({ message: 'Select valid products from the catalog' });
  }

  try {
    const catalogProducts = await getTackOrderProductsByIds(
      [...new Set(productIds)],
      req.adminUser.user_id,
      { includeMedia: true }
    );
    const { tackOrder, error } = normalizeTackOrder(req.body, catalogProducts);
    if (error) return res.status(400).json({ message: error });
    const customerError = await validateRegisteredCustomer(tackOrder.customer, req.adminUser.user_id);
    if (customerError) return res.status(400).json({ message: customerError });
    return res.status(201).json(await createTackOrder(tackOrder, req.adminUser.user_id));
  } catch (error) {
    return next(error);
  }
}

async function putTackOrder(req, res, next) {
  const id = validTackOrderId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Tack order ID is invalid' });
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    return res.status(400).json({ message: `Add between 1 and ${MAX_ITEMS} products` });
  }
  const productIds = items.map((item) => Number(item?.product_id));
  if (productIds.some((productId) => !Number.isSafeInteger(productId) || productId < 1)) {
    return res.status(400).json({ message: 'Select valid products from the catalog' });
  }

  try {
    const existingOrder = await getTackOrderById(id, req.adminUser.user_id);
    if (!existingOrder) return res.status(404).json({ message: 'Tack order not found' });
    if (existingOrder.order_status === 'Completed' || existingOrder.order_status === 'Bill Completed') {
      return res.status(409).json({ message: 'Completed or billed tack orders cannot be edited' });
    }

    const catalogProducts = await getTackOrderProductsByIds(
      [...new Set(productIds)],
      req.adminUser.user_id,
      { includeMedia: true }
    );
    const { tackOrder, error } = normalizeTackOrder({
      ...req.body,
      advance_amount: existingOrder.advance_amount
    }, catalogProducts);
    if (error) return res.status(400).json({ message: error });
    const customerError = await validateRegisteredCustomer(tackOrder.customer, req.adminUser.user_id);
    if (customerError) return res.status(400).json({ message: customerError });
    const updatedOrder = await updateTackOrder(id, tackOrder, req.adminUser.user_id);
    if (!updatedOrder) return res.status(404).json({ message: 'Tack order not found' });
    return res.json(updatedOrder);
  } catch (error) {
    if (error.code === 'TACK_ORDER_ALREADY_COMPLETED') {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === 'TACK_ORDER_TOTAL_BELOW_ADVANCE') {
      return res.status(400).json({ message: error.message });
    }
    return next(error);
  }
}

async function getTackOrders(req, res, next) {
  try {
    const query = req.query || {};
    let customerFilter = null;
    if (query.customer_id != null && query.customer_id !== '') {
      const customerId = normalizeCustomerReferenceId(query.customer_id);
      if (customerId.error) return res.status(400).json({ message: customerId.error });
      const customer = await getLoanCustomerById(customerId.value, req.adminUser.user_id);
      if (!customer) return res.status(404).json({ message: 'Customer not found' });
      customerFilter = { customerId: customer.id, phone: customer.mobile };
    }
    const orders = await listTackOrders(req.adminUser.user_id, customerFilter);
    return res.json(await addCatalogMetalTypes(orders, req.adminUser.user_id, { includeImages: true }));
  } catch (error) {
    return next(error);
  }
}

function validTackOrderId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function getTackOrder(req, res, next) {
  const id = validTackOrderId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Tack order ID is invalid' });
  try {
    const order = await getTackOrderById(id, req.adminUser.user_id);
    if (!order) return res.status(404).json({ message: 'Tack order not found' });
    const [orderWithMetal] = await addCatalogMetalTypes([order], req.adminUser.user_id, { includeImages: true });
    return res.json(orderWithMetal);
  } catch (error) {
    return next(error);
  }
}

async function patchTackOrderStatus(req, res, next) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Tack order ID is invalid' });
  }
  if (!MANUAL_ORDER_STATUSES.includes(req.body?.order_status)) {
    return res.status(400).json({ message: 'Select a valid tack order status' });
  }

  try {
    const order = await updateTackOrderStatus(id, req.body.order_status, req.adminUser.user_id);
    if (!order) return res.status(404).json({ message: 'Tack order not found' });
    return res.json(order);
  } catch (error) {
    if (error.code === 'TACK_ORDER_ALREADY_COMPLETED') {
      return res.status(409).json({ message: error.message });
    }
    return next(error);
  }
}

module.exports = {
  getTackOrders,
  getTackOrder,
  normalizeTackOrder,
  patchTackOrderStatus,
  postTackOrder,
  putTackOrder
};
