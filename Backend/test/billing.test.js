const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getBillings,
  mapSelectedProducts,
  normalizeBilling,
  normalizeBillingHistoryImport,
  putBilling,
  resolveBillingProducts
} = require('../src/controllers/billingController');
const { pool } = require('../src/config/db');
const {
  createBilling,
  exportBillingHistory,
  getBillingById,
  getBillingPaymentHistory,
  listBillings,
  deleteBilling,
  recordBillingPayment,
  restoreBillingHistory,
  updateBilling
} = require('../src/modules/billingModule');
const { getTackOrderById } = require('../src/modules/tackOrderModule');

const billingInput = (overrides = {}) => ({
  customers: [{
    name: 'A Customer',
    phone: '9876543210',
    alternate_mobile: '9876543211',
    email: 'a@example.com',
    address: '12 Gold Street'
  }],
  products: [
    { product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 10000 },
    { product_name: 'Gold ring', category: 'Ring', purity: '18K', price: 5000 }
  ],
  exchanges: [],
  payment_type: 'FULL_PAYMENT',
  ...overrides
});

const billingHistoryBackup = () => ({
  format: 'gold-shop-billing-backup',
  version: 1,
  bills: [{
    invoice_no: 'BILL-HISTORY-001',
    customers: billingInput().customers,
    products: billingInput().products,
    exchanges: [],
    payment_type: 'FULL_PAYMENT',
    sub_total: 15000,
    discount_amount: 0,
    gst_amount: 0,
    gst_rate: 0,
    tax_mode: 'Tax Exclusive',
    total_amount: 15000,
    paid_amount: 100,
    balance_due: 14900,
    created_at: '2026-01-01 10:00:00',
    updated_at: null
  }],
  payments: [{
    invoice_no: 'BILL-HISTORY-001',
    payment_kind: 'PAYMENT',
    amount: 100,
    payment_method: 'Cash',
    reference_number: 'CASH-001',
    payment_date: '2026-01-01 10:10:00'
  }]
});

const currentRates = {
  rates: [
    { metal_type: 'Gold', purity: '916', rate_per_gram: 1000, rate_per_unit: 1000, rate_unit: 'gram' },
    { metal_type: 'Silver', purity: '999', rate_per_gram: 80, rate_per_unit: 80, rate_unit: 'gram' }
  ]
};
const exchangeItem = (overrides = {}) => ({
  product_name: 'Old chain',
  category: 'Chain',
  metal_type: 'Gold',
  purity: '22K',
  weight: 4,
  wastage_weight: 2,
  rate_per_unit: 1000,
  credit_amount: 1,
  ...overrides
});
const gstDefaults = (gst_rate, tax_mode = 'Tax Exclusive') => ({
  gst_rate,
  tax_mode
});

test('defaults GST to 0% for full-payment billing totals', () => {
  const result = normalizeBilling(billingInput());
  assert.equal(result.error, undefined);
  assert.equal(result.billing.sub_total, 15000);
  assert.equal(result.billing.gst_amount, 0);
  assert.equal(result.billing.total_amount, 15000);
  assert.equal(result.billing.invoice_no, '');
});

test('preserves each customer address in the saved billing payload', () => {
  const result = normalizeBilling(billingInput());
  assert.equal(result.billing.customers[0].address, '12 Gold Street');
});

test('preserves and validates each customer alternate mobile number', () => {
  const result = normalizeBilling(billingInput());
  assert.equal(result.error, undefined);
  assert.equal(result.billing.customers[0].alternate_mobile, '9876543211');

  const invalid = normalizeBilling(billingInput({
    customers: [{ ...billingInput().customers[0], alternate_mobile: '1234567890123456' }]
  }));
  assert.match(invalid.error, /alternate mobile/i);
});

test('allows editing a paid bill when its new total covers existing payments', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const existing = {
    id: 84,
    invoice_no: 'BILL-TEST',
    customers: JSON.stringify([{ name: 'A Customer', phone: '9876543210' }]),
    products: JSON.stringify([]),
    exchanges: JSON.stringify([]),
    payment_type: 'FULL_PAYMENT',
    gst_rate: 0,
    tax_mode: 'Tax Exclusive',
    total_amount: 100,
    paid_amount: 100,
    balance_due: 0
  };
  let updated = false;
  pool.execute = async () => [[existing], []];
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (query) => {
      if (query.startsWith('UPDATE billings')) updated = true;
      return [[{ paid_amount: 100, source_tack_order_id: null }], []];
    }
  });
  const response = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  try {
    await putBilling({
      params: { id: '84' },
      adminUser: { user_id: 'shop-user-1' },
      body: {
        customers: [{ name: 'A Customer', phone: '9876543210' }],
        products: [{ product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 120 }],
        exchanges: [],
        payment_type: 'FULL_PAYMENT',
        discount_amount: 0,
        gst_rate: 0,
        tax_mode: 'Tax Exclusive'
      }
    }, response, (error) => { throw error; });
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(updated, true);
  assert.equal(response.statusCode, undefined);
  assert.equal(response.body.invoice_no, 'BILL-TEST');
});

test('preserves registered customer IDs and rejects invalid IDs in billing details', () => {
  const linkedInput = billingInput({
    customers: [{ ...billingInput().customers[0], customer_id: '42' }]
  });
  const result = normalizeBilling(linkedInput);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.customers[0].customer_id, '42');
  assert.match(normalizeBilling(billingInput({
    customers: [{ ...billingInput().customers[0], customer_id: 'not-an-id' }]
  })).error, /customer ID is invalid/i);
});

test('requires a phone number for every bill customer', () => {
  const input = billingInput();
  input.customers[0].phone = '';
  assert.match(normalizeBilling(input).error, /customers 1 phone is required/i);
});

test('deducts exchange credit before calculating the entered GST percentage', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    gst_rate: 3,
    exchanges: [exchangeItem()]
  }), currentRates, gstDefaults(3));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.sub_total, 15000);
  assert.equal(result.billing.exchanges[0].metal_type, 'Gold');
  assert.equal(result.billing.exchanges[0].weight, 4);
  assert.equal(result.billing.exchanges[0].wastage_weight, 2);
  assert.equal(result.billing.exchanges[0].net_weight, 2);
  assert.equal(result.billing.exchanges[0].credit_amount, 2000);
  assert.equal(result.billing.gst_amount, 390);
  assert.equal(result.billing.total_amount, 13390);
});

test('rejects exchange wastage above the entered weight', () => {
  const invalid = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ weight: 2, wastage_weight: 3 })]
  }), currentRates);
  assert.match(invalid.error, /wastage weight cannot exceed/i);
});

test('generates an exchange item name when none is provided', () => {
  const unnamedItem = exchangeItem({ product_name: '' });
  delete unnamedItem.credit_amount;
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [unnamedItem]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].product_name, 'Gold 22K exchange item');
});

test('preserves a selected exchange product name and its Tamil translation', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({
      product_name: 'Gold Necklace',
      product_name_tamil: 'தங்க நெக்லஸ்'
    })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].product_name, 'Gold Necklace');
  assert.equal(result.billing.exchanges[0].product_name_tamil, 'தங்க நெக்லஸ்');
});

test('uses the manually entered rate with the selected metal purity unit', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({
      metal_type: 'Silver',
      purity: '999',
      weight: 5,
      wastage_weight: 1,
      rate_per_unit: 80
    })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].net_weight, 4);
  assert.equal(result.billing.exchanges[0].credit_amount, 320);
  assert.equal(result.billing.exchanges[0].weight_unit, 'gram');
});

test('allows an exchange item without purity and calculates credit from the entered amount rate', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({
      product_name: 'Silver Anklet',
      metal_type: 'Silver',
      purity: '',
      weight: 20,
      wastage_weight: 0,
      rate_per_unit: 200
    })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].purity, '');
  assert.equal(result.billing.exchanges[0].net_weight, 20);
  assert.equal(result.billing.exchanges[0].credit_amount, 4000);
});

test('allows a manually entered exchange rate and calculates the exchange amount from it', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: 1250 })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].rate_per_unit, 1250);
  assert.equal(result.billing.exchanges[0].credit_amount, 2500);
});

test('accepts a manual exchange rate when no daily rate is available', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: 900 })]
  }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].credit_amount, 1800);
});

test('rejects invalid manually entered exchange rates', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: -1 })]
  }), currentRates);
  assert.match(result.error, /rate/i);
});

test('requires a manually entered exchange rate even when a daily rate exists', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: '' })]
  }), currentRates);
  assert.match(result.error, /rate is required/i);
});

test('calculates GST and bill total from the percentage entered for that bill', () => {
  const result = normalizeBilling(billingInput({ gst_rate: 6 }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.gst_rate, 6);
  assert.equal(result.billing.gst_amount, 900);
  assert.equal(result.billing.total_amount, 15900);
});

test('calculates included GST without increasing the inclusive bill total', () => {
  const result = normalizeBilling(billingInput({ gst_rate: 12, tax_mode: 'Tax Inclusive' }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.gst_amount, 1607.14);
  assert.equal(result.billing.total_amount, 15000);
  assert.equal(result.billing.gst_rate, 12);
  assert.equal(result.billing.tax_mode, 'Tax Inclusive');
});

test('applies a fixed discount before exchange credit and GST', () => {
  const result = normalizeBilling(billingInput({
    discount_amount: 1000,
    gst_rate: 3,
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem()]
  }), currentRates, gstDefaults(3));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.discount_amount, 1000);
  assert.equal(result.billing.gst_amount, 360);
  assert.equal(result.billing.total_amount, 12360);
});

test('preserves tack-order quantity and custom net weight in billing totals', () => {
  const result = normalizeBilling(billingInput({
    products: [{
      product_id: 12,
      product_name: 'Custom chain',
      category: 'Chain',
      purity: '22K',
      net_gold_weight: 50.172,
      quantity: 2,
      price: 55.19
    }]
  }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.products[0].net_gold_weight, 50.172);
  assert.equal(result.billing.products[0].quantity, 2);
  assert.equal(result.billing.products[0].total_price, 110.38);
  assert.equal(result.billing.sub_total, 110.38);
});

test('preserves tack-order GST and discount totals when converting to a bill', () => {
  const result = normalizeBilling(billingInput({
    products: [{ product_name: 'Tack item', category: 'Chain', purity: '22K', price: 253 }],
    discount_amount: 20.24
  }), null, gstDefaults(2), 5.06);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.gst_amount, 5.06);
  assert.equal(result.billing.discount_amount, 20.24);
  assert.equal(result.billing.total_amount, 238);
  assert.equal(Math.round((result.billing.total_amount - 37.82) * 100) / 100, 200.18);
});

test('rounds the final bill total half up to whole rupees', () => {
  const belowHalf = normalizeBilling(billingInput({
    products: [{ product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 10.49 }]
  }));
  const atHalf = normalizeBilling(billingInput({
    products: [{ product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 10.5 }]
  }));

  assert.equal(belowHalf.billing.total_amount, 10);
  assert.equal(atHalf.billing.total_amount, 11);
});

test('rejects invalid billing quantities', () => {
  const result = normalizeBilling(billingInput({
    products: [{
      product_name: 'Gold chain',
      category: 'Chain',
      purity: '22K',
      price: 10000,
      quantity: 0
    }]
  }));
  assert.match(result.error, /quantity must be between 1 and 10000/i);
});

test('preserves manually entered product details without requiring a catalog record', async () => {
  const manualProduct = {
    product_name: 'Custom gold pendant',
    category: 'Pendant',
    purity: '22K',
    quantity: 2,
    price: 1250
  };
  const resolved = await resolveBillingProducts([manualProduct], 'shop-user-1');
  assert.deepEqual(resolved.products, [manualProduct]);

  const result = normalizeBilling(billingInput({ products: resolved.products }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.products[0].product_name, 'Custom gold pendant');
  assert.equal(result.billing.products[0].quantity, 2);
  assert.equal(result.billing.products[0].price, 1250);
  assert.equal(result.billing.sub_total, 2500);
});

test('recalculates manual jewelry pricing and preserves the bilingual product name', () => {
  const result = normalizeBilling(billingInput({
    products: [{
      product_name: 'Gold Necklace',
      product_name_tamil: 'தங்க நெக்லஸ்',
      category: 'Manual',
      metal_type: 'Gold',
      purity: '22K',
      gross_weight: 10,
      stone_weight: 1,
      making_charge_type: 'Percentage',
      making_charge: 5,
      wastage_type: 'Percentage',
      wastage: 2,
      rate_per_gram: 1000,
      quantity: 2
    }]
  }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.products[0].product_name_tamil, 'தங்க நெக்லஸ்');
  assert.equal(result.billing.products[0].net_gold_weight, 9);
  assert.equal(result.billing.products[0].gold_value, 9000);
  assert.equal(result.billing.products[0].making_charge_amount, 450);
  assert.equal(result.billing.products[0].wastage_amount, 180);
  assert.equal(result.billing.products[0].price, 9630);
  assert.equal(result.billing.products[0].total_price, 19260);
  assert.equal(result.billing.sub_total, 19260);
});

test('calculates manual jewelry prices with fixed charges and rejects invalid weights or rates', () => {
  const fixedCharge = normalizeBilling(billingInput({
    products: [{
      product_name: 'Silver Bangle',
      category: 'Manual',
      metal_type: 'Silver',
      purity: '999',
      gross_weight: 5,
      stone_weight: 0.5,
      making_charge_type: 'Fixed Amount',
      making_charge: 100,
      wastage_type: 'Fixed Amount',
      wastage: 25,
      rate_per_gram: 80
    }]
  }));
  assert.equal(fixedCharge.error, undefined);
  assert.equal(fixedCharge.billing.products[0].net_gold_weight, 4.5);
  assert.equal(fixedCharge.billing.products[0].price, 485);

  const invalidJewelryProduct = {
    product_name: 'Gold Ring',
    category: 'Manual',
    metal_type: 'Gold',
    purity: '22K',
    gross_weight: 2,
    stone_weight: 0,
    making_charge_type: 'Percentage',
    making_charge: 0,
    wastage_type: 'Percentage',
    wastage: 0,
    rate_per_gram: 100
  };
  assert.match(normalizeBilling(billingInput({
    products: [{ ...invalidJewelryProduct, stone_weight: 3 }]
  })).error, /stone weight cannot exceed gross weight/i);
  assert.match(normalizeBilling(billingInput({
    products: [{ ...invalidJewelryProduct, rate_per_gram: 0 }]
  })).error, /rate per gram must be greater than zero/i);
  assert.match(normalizeBilling(billingInput({
    products: [{ ...invalidJewelryProduct, making_charge: 101 }]
  })).error, /making charge percentage cannot exceed 100/i);
});

test('allows optional manual purity, adds coolie, and accepts an edited item total', () => {
  const result = normalizeBilling(billingInput({
    products: [{
      product_name: 'Custom gold item',
      category: 'Manual',
      metal_type: 'Gold',
      purity: '',
      gross_weight: 10,
      stone_weight: 1,
      making_charge_type: 'Fixed Amount',
      making_charge: 100,
      wastage_type: 'Fixed Amount',
      wastage: 50,
      coolie: 25,
      rate_per_gram: 1000,
      price: 9999
    }]
  }));

  assert.equal(result.error, undefined);
  assert.equal(result.billing.products[0].purity, '');
  assert.equal(result.billing.products[0].coolie, 25);
  assert.equal(result.billing.products[0].price, 9999);
  assert.equal(result.billing.products[0].total_price, 9999);
});

test('resolves catalog and manual products together without losing line order or quantity', async () => {
  const originalExecute = pool.execute;
  pool.execute = async () => [[{
    id: 12,
    name: 'Catalog necklace',
    category: 'Necklace',
    purity: '22K',
    status: 'Active',
    final_selling_price: 500
  }], []];
  try {
    const result = await resolveBillingProducts([
      { product_name: 'Custom pendant', category: 'Pendant', quantity: 1, price: 250 },
      { product_id: 12, product_name: 'Forged name', quantity: 3, price: 1 }
    ], 'shop-user-1');
    assert.equal(result.error, undefined);
    assert.equal(result.products[0].product_name, 'Custom pendant');
    assert.equal(result.products[1].product_name, 'Catalog necklace');
    assert.equal(result.products[1].quantity, 3);
    assert.equal(result.products[1].price, 500);
  } finally {
    pool.execute = originalExecute;
  }
});

test('rejects discounts and exchange credits that exceed the products subtotal', () => {
  assert.match(normalizeBilling(billingInput({ discount_amount: 15001 })).error, /discount/i);
  assert.match(normalizeBilling(billingInput({
    discount_amount: 14000,
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem()]
  }), currentRates).error, /cannot exceed/i);
});

test('rejects invalid GST percentages entered on a bill', () => {
  assert.match(normalizeBilling(billingInput({ gst_rate: -1 })).error, /GST rate/i);
  assert.match(normalizeBilling(billingInput({ gst_rate: 101 })).error, /GST rate/i);
  assert.match(normalizeBilling(billingInput({ gst_rate: '' })).error, /GST rate/i);
});

test('rejects exchange credits over subtotal and missing exchange items', () => {
  assert.match(normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ weight: 20, wastage_weight: 0 })]
  }), currentRates).error, /cannot exceed/i);
  assert.match(normalizeBilling(billingInput({ payment_type: 'EXCHANGE_GOLD' })).error, /at least one exchange/i);
});

test('uses catalog details and catalog price instead of client-submitted product values', () => {
  const selected = mapSelectedProducts([{
    product_id: 12,
    product_name: 'Forged product',
    category: 'Forged category',
    purity: '24K',
    price: 1
  }], [{
    id: 12,
    name: 'Catalog necklace',
    category: 'Necklace',
    purity: '22K',
    gross_weight: 8.25,
    net_gold_weight: 7.5,
    making_charge_type: 'Fixed Amount',
    making_charge: 1200,
    gold_rate_per_gram: 7200,
    offer_price: 12000,
    final_selling_price: 12500,
    mrp: 15000,
    status: 'Active'
  }]);
  assert.deepEqual(selected, {
    products: [{
      product_id: 12,
      quantity: 1,
      product_name: 'Catalog necklace',
      category: 'Necklace',
      purity: '22K',
      gross_weight: 8.25,
      net_gold_weight: 7.5,
      making_charge_type: 'Fixed Amount',
      making_charge: 1200,
      rate_per_gram: 7200,
      gold_value: null,
      mrp: 15000,
      offer_type: 'None',
      offer_price: 12000,
      discount_amount: 0,
      tax_amount: 0,
      price: 12500
    }]
  });
});

test('rejects products that are missing from or inactive in the catalog', () => {
  assert.match(mapSelectedProducts([{ product_id: 99 }], []).error, /no longer active/i);
  assert.match(mapSelectedProducts([{ product_id: 12 }], [{
    id: 12, name: 'Inactive', category: 'Ring', purity: '18K', status: 'Inactive'
  }]).error, /no longer active/i);
});

test('lists only bills owned by the authenticated user', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[{ id: 1 }], []];
  };
  try {
    const rows = await listBillings('shop-user-1');
    assert.deepEqual(rows, [{ id: 1 }]);
    assert.match(capturedQuery.query, /GROUP_CONCAT\(DISTINCT p\.payment_method/);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /WHERE b\.user_id = \?/);
  assert.deepEqual(capturedQuery.values, ['shop-user-1']);
});

test('filters billing history by registered customer ID or phone within the shop', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[], []];
  };
  try {
    await listBillings('shop-user-1', {}, { customerId: 42, phone: '9876543210' });
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /JSON_SEARCH\(b\.customers, 'one', \?, NULL, '\$\[\*\]\.customer_id'\)/);
  assert.match(capturedQuery.query, /JSON_SEARCH\(b\.customers, 'one', \?, NULL, '\$\[\*\]\.phone'\)/);
  assert.deepEqual(capturedQuery.values, ['shop-user-1', '42', '9876543210']);
});

test('allows previous bill lookup by phone when the customer has no profile ID', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[], []];
  };
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  try {
    await getBillings({
      query: { phone: '7774411000' },
      adminUser: { user_id: 'shop-user-1' }
    }, response, (error) => {
      throw error;
    });
  } finally {
    pool.execute = originalExecute;
  }
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, []);
  assert.match(capturedQuery.query, /JSON_SEARCH\(b\.customers, 'one', \?, NULL, '\$\[\*\]\.phone'\)/);
  assert.deepEqual(capturedQuery.values, ['shop-user-1', '', '7774411000']);
});

test('exports billing history and payment records only for the authenticated shop', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (query, values) => {
    queries.push({ query, values });
    return [[], []];
  };
  try {
    const backup = await exportBillingHistory('shop-user-1');
    assert.deepEqual(backup, {
      format: 'gold-shop-billing-backup',
      version: 1,
      bills: [],
      payments: []
    });
  } finally {
    pool.execute = originalExecute;
  }
  assert.equal(queries.length, 2);
  assert.ok(queries.every(({ query }) => /b\.user_id = \?/.test(query)));
  assert.ok(queries.every(({ values }) => values[0] === 'shop-user-1'));
});

test('validates billing backup payment totals before restoring historical records', () => {
  const backup = billingHistoryBackup();
  const normalized = normalizeBillingHistoryImport(backup);
  assert.equal(normalized.error, undefined);
  assert.equal(normalized.value.bills[0].invoice_no, 'BILL-HISTORY-001');
  assert.equal(normalized.value.payments[0].amount, 100);

  const legacyBill = billingHistoryBackup();
  legacyBill.bills[0].paid_amount = 500;
  legacyBill.bills[0].balance_due = 14500;
  legacyBill.payments = [];
  assert.equal(normalizeBillingHistoryImport(legacyBill).error, undefined);

  const mismatch = billingHistoryBackup();
  mismatch.bills[0].paid_amount = 99;
  assert.match(normalizeBillingHistoryImport(mismatch).error, /do not match its payment history/i);

  const invalidLegacyBalance = {
    ...legacyBill,
    bills: [{ ...legacyBill.bills[0] }]
  };
  invalidLegacyBalance.bills[0].balance_due = 14000;
  assert.match(normalizeBillingHistoryImport(invalidLegacyBalance).error, /do not match its payment history/i);

  const duplicate = billingHistoryBackup();
  duplicate.bills.push({ ...duplicate.bills[0] });
  assert.match(normalizeBillingHistoryImport(duplicate).error, /duplicate invoice number/i);
});

test('does not trust customer IDs from an imported billing backup', () => {
  const backup = billingHistoryBackup();
  backup.bills[0].customers[0].customer_id = '999';
  const normalized = normalizeBillingHistoryImport(backup);
  assert.equal(normalized.error, undefined);
  assert.equal(Object.hasOwn(normalized.value.bills[0].customers[0], 'customer_id'), false);
});

test('restores bills, payment history, and matching funds entries atomically for the importing shop', async () => {
  const originalGetConnection = pool.getConnection;
  const queries = [];
  let committed = false;
  let rolledBack = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (query, values) => {
      queries.push({ query, values });
      if (query.startsWith('SELECT invoice_no FROM billings')) return [[], []];
      if (query.includes('INSERT INTO billings')) return [{ insertId: 77 }, []];
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  try {
    const normalized = normalizeBillingHistoryImport(billingHistoryBackup());
    const result = await restoreBillingHistory(
      normalized.value,
      'shop-user-1',
      42,
      'Shop Admin'
    );
    assert.deepEqual(result, { importedBills: 1, importedPayments: 1 });
  } finally {
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, true);
  assert.equal(rolledBack, false);
  const billInsert = queries.find(({ query }) => query.includes('INSERT INTO billings'));
  assert.equal(billInsert.values[1], 'shop-user-1');
  const paymentInsert = queries.find(({ query }) => query.includes('INSERT INTO billing_payments'));
  assert.equal(paymentInsert.values[0], 77);
  assert.equal(paymentInsert.values[7], 42);
  const fundInsert = queries.find(({ query }) => query.includes('INSERT INTO funds'));
  assert.equal(fundInsert.values[0], 'shop-user-1');
  assert.equal(fundInsert.values[2], 'CREDIT');
});

test('rolls back a billing restore when an invoice already exists', async () => {
  const originalGetConnection = pool.getConnection;
  const queries = [];
  let committed = false;
  let rolledBack = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (query, values) => {
      queries.push({ query, values });
      if (query.startsWith('SELECT invoice_no FROM billings')) {
        return [[{ invoice_no: 'BILL-HISTORY-001' }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  try {
    const normalized = normalizeBillingHistoryImport(billingHistoryBackup());
    await assert.rejects(
      restoreBillingHistory(normalized.value, 'shop-user-1', 42, 'Shop Admin'),
      (error) => error.code === 'BILLING_IMPORT_DUPLICATE'
    );
  } finally {
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, false);
  assert.equal(rolledBack, true);
  assert.equal(queries.some(({ query }) => query.includes('INSERT INTO billings')), false);
});

test('only returns a bill when it belongs to the authenticated user', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[], []];
  };
  try {
    assert.equal(await getBillingById(42, 'shop-user-1'), null);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /WHERE b\.id = \? AND b\.user_id = \?/);
  assert.deepEqual(capturedQuery.values, [42, 'shop-user-1']);
});

test('returns payment history with the remaining bill balance after each installment', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[
      {
        total_amount: 150000,
        id: 1,
        payment_kind: 'PAYMENT',
        amount: 50000,
        payment_method: 'Cash',
        reference_number: '',
        payment_date: '2026-12-01 10:00:00'
      },
      {
        total_amount: 150000,
        id: 2,
        payment_kind: 'PAYMENT',
        amount: 25000,
        payment_method: 'UPI',
        reference_number: 'UPI-001',
        payment_date: '2026-12-02 10:00:00'
      },
      {
        total_amount: 150000,
        id: 3,
        payment_kind: 'PAYMENT',
        amount: 50000,
        payment_method: 'Cash',
        reference_number: '',
        payment_date: '2026-12-03 10:00:00'
      }
    ], []];
  };
  try {
    const payments = await getBillingPaymentHistory(42, 'shop-user-1');
    assert.deepEqual(payments.map(({ amount, paid_total_after, balance_due_after }) => ({
      amount,
      paid_total_after,
      balance_due_after
    })), [
      { amount: 50000, paid_total_after: 50000, balance_due_after: 100000 },
      { amount: 25000, paid_total_after: 75000, balance_due_after: 75000 },
      { amount: 50000, paid_total_after: 125000, balance_due_after: 25000 }
    ]);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /WHERE b\.id = \? AND b\.user_id = \?/);
  assert.match(capturedQuery.query, /ORDER BY p\.payment_date, p\.id/);
  assert.deepEqual(capturedQuery.values, [42, 'shop-user-1']);
});

test('preserves a bill and its payment history when deletion is requested', async () => {
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let rolledBack = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { throw new Error('A bill with payment history must not be deleted'); },
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.startsWith('SELECT id, source_tack_order_id FROM billings')) {
        return [[{ id: 20, source_tack_order_id: null }], []];
      }
      if (query.startsWith('SELECT id FROM billing_payments')) return [[{ id: 7 }], []];
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  try {
    await assert.rejects(deleteBilling(20, 'shop-user-1'), {
      code: 'BILL_HAS_PAYMENT_HISTORY'
    });
  } finally {
    pool.getConnection = originalGetConnection;
  }
  assert.equal(rolledBack, true);
  assert.equal(executions.some(({ query }) => query.startsWith('DELETE FROM billings')), false);
});

test('deletes a bill only when it has no recorded payment transactions', async () => {
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.startsWith('SELECT id, source_tack_order_id FROM billings')) {
        return [[{ id: 21, source_tack_order_id: null }], []];
      }
      if (query.startsWith('SELECT id FROM billing_payments')) return [[], []];
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  try {
    assert.equal(await deleteBilling(21, 'shop-user-1'), true);
  } finally {
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, true);
  assert.deepEqual(executions[executions.length - 1], {
    query: 'DELETE FROM billings WHERE id = ? AND user_id = ?',
    values: [21, 'shop-user-1']
  });
});

test('returns a tack order to Ready when its unpaid bill is deleted', async () => {
  const originalGetConnection = pool.getConnection;
  const executions = [];
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.startsWith('SELECT id, source_tack_order_id FROM billings')) {
        return [[{ id: 22, source_tack_order_id: 42 }], []];
      }
      if (query.startsWith('SELECT id FROM billing_payments')) return [[], []];
      if (query.startsWith('DELETE FROM billings')) return [{ affectedRows: 1 }, []];
      if (query.startsWith('SELECT id FROM billings WHERE source_tack_order_id')) return [[], []];
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  try {
    assert.equal(await deleteBilling(22, 'shop-user-1'), true);
  } finally {
    pool.getConnection = originalGetConnection;
  }
  const orderUpdate = executions.find(({ query }) => query.startsWith('UPDATE tack_orders'));
  assert.deepEqual(orderUpdate.values, [42, 'shop-user-1']);
  assert.match(orderUpdate.query, /SET order_status = 'Ready'/);
});

test('only returns a tack order when it belongs to the authenticated user', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[], []];
  };
  try {
    assert.equal(await getTackOrderById(42, 'shop-user-1'), null);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /WHERE t\.id = \? AND t\.user_id = \?/);
  assert.deepEqual(capturedQuery.values, [42, 'shop-user-1']);
});

test('returns complete order and current billing payment details for an owner', async () => {
  const originalExecute = pool.execute;
  const orderRow = {
    id: 42,
    order_no: 'TACK-20261125-AB12CD34',
    customer: JSON.stringify({ name: 'A Customer' }),
    items: JSON.stringify([{ product_id: 12, product_name: 'Gold chain' }]),
    discount_type: 'Fixed',
    discount_value: '10.00',
    order_status: 'Completed',
    payment_status: 'Partial',
    advance_amount: '50.00',
    balance_due: '100.00',
    paid_amount: '110.00'
  };
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[orderRow], []];
  };
  try {
    assert.equal(await getTackOrderById(42, 'shop-user-1'), orderRow);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /t\.discount_type, t\.discount_value/);
  assert.match(capturedQuery.query, /LEFT JOIN billings b/);
  assert.match(capturedQuery.query, /AS paid_amount/);
  assert.match(capturedQuery.query, /AS balance_due/);
  assert.match(capturedQuery.query, /WHERE t\.id = \? AND t\.user_id = \?/);
  assert.deepEqual(capturedQuery.values, [42, 'shop-user-1']);
});

test('records a transferred tack-order advance with the bill and fund ledger atomically', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT id, order_status FROM tack_orders')) {
        return [[{ id: 42, order_status: 'Ready' }], []];
      }
      if (query.includes('INSERT INTO billings')) return [{ insertId: 84 }, []];
      if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
      if (query.includes('AS balance')) return [[{ balance: 0 }], []];
      return [{ insertId: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async (query, values) => {
    executions.push({ query, values });
    return [[{ id: 84, paid_amount: 25, balance_due: 75 }], []];
  };
  try {
    const bill = await createBilling({
      invoice_no: 'BILL-TEST',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100,
      source_tack_order_id: 42
    }, 'shop-user-1', {
      amount: 25,
      payment_method: 'Other',
      payment_date: '2026-01-01 12:00:00',
      reference_number: 'TACK-TEST',
      idempotency_key: 'tack-order-advance:shop-user-1:42',
      created_by: 7,
      updated_by: 'shop-user-1',
      created_by_user_id: 'shop-user-1',
      admin_name: 'Shop Admin'
    });
    assert.deepEqual(bill, { id: 84, paid_amount: 25, balance_due: 75 });
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, true);
  const billInsert = executions.find(({ query }) => query.includes('INSERT INTO billings'));
  assert.deepEqual(billInsert.values.slice(12, 14), ['25.00', '75.00']);
  assert.equal(billInsert.values[16], 42);
  const paymentInsert = executions.find(({ query }) => query.includes('INSERT INTO billing_payments'));
  assert.equal(paymentInsert.values[1], '25.00');
  const fundInsert = executions.find(({ query }) => query.includes('INSERT INTO funds'));
  assert.equal(fundInsert.values[2], 'CREDIT');
  assert.equal(fundInsert.values[4], '25.00');
  const statusUpdate = executions.find(({ query }) => query.includes('UPDATE tack_orders'));
  assert.deepEqual(statusUpdate.values, ['Partial', '75.00', 'Completed', 42, 'shop-user-1']);
});

test('records cash collected during bill creation as an initial payment and fund credit', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
      if (query.includes('AS balance')) return [[{ balance: 500 }], []];
      if (query.includes('INSERT INTO billings')) return [{ insertId: 90 }, []];
      return [{ insertId: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[{ id: 90, paid_amount: 30, balance_due: 70 }], []];
  try {
    const bill = await createBilling({
      invoice_no: 'BILL-TEST-CASH',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100
    }, 'shop-user-1', null, {
      amount: 30,
      payment_method: 'Cash',
      payment_date: '2026-01-01 12:00:00',
      reference_number: 'BILL-TEST-CASH',
      idempotency_key: 'billing-cash-collection:test',
      created_by: 7,
      created_by_user_id: 'shop-user-1',
      admin_name: 'Shop Admin'
    });
    assert.deepEqual(bill, { id: 90, paid_amount: 30, balance_due: 70 });
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }

  assert.equal(committed, true);
  const billInsert = executions.find(({ query }) => query.includes('INSERT INTO billings'));
  assert.deepEqual(billInsert.values.slice(12, 14), ['30.00', '70.00']);
  const paymentInsert = executions.find(({ query }) => query.includes('INSERT INTO billing_payments'));
  assert.equal(paymentInsert.values[1], '30.00');
  assert.equal(paymentInsert.values[2], 'Cash');
  const fundInsert = executions.find(({ query }) => query.includes('INSERT INTO funds'));
  assert.equal(fundInsert.values[2], 'CREDIT');
  assert.equal(fundInsert.values[4], '30.00');
  assert.equal(fundInsert.values[5], 'Cash');
});

test('records tack-order advance and billing-time collection as separate payments', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const executions = [];
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT id, order_status FROM tack_orders')) return [[{ id: 42, order_status: 'Ready' }], []];
      if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
      if (query.includes('AS balance')) return [[{ balance: 500 }], []];
      if (query.includes('INSERT INTO billings')) return [{ insertId: 91 }, []];
      return [{ insertId: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[{ id: 91, paid_amount: 35, balance_due: 65 }], []];
  try {
    const bill = await createBilling({
      invoice_no: 'BILL-TEST-TACK-CASH',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100,
      source_tack_order_id: 42
    }, 'shop-user-1', {
      amount: 25,
      payment_method: 'Other',
      payment_date: '2026-01-01 12:00:00',
      reference_number: 'TACK-TEST',
      idempotency_key: 'tack-order-advance:shop-user-1:42',
      created_by: 7,
      created_by_user_id: 'shop-user-1',
      admin_name: 'Shop Admin'
    }, {
      amount: 10,
      payment_method: 'Cash',
      payment_date: '2026-01-01 12:01:00',
      reference_number: 'BILL-TEST-TACK-CASH',
      idempotency_key: 'billing-cash-collection:tack-test',
      created_by: 7,
      created_by_user_id: 'shop-user-1',
      admin_name: 'Shop Admin'
    });
    assert.deepEqual(bill, { id: 91, paid_amount: 35, balance_due: 65 });
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }

  const billInsert = executions.find(({ query }) => query.includes('INSERT INTO billings'));
  assert.deepEqual(billInsert.values.slice(12, 14), ['35.00', '65.00']);
  const paymentInserts = executions.filter(({ query }) => query.includes('INSERT INTO billing_payments'));
  assert.deepEqual(paymentInserts.map(({ values }) => [values[1], values[2]]), [
    ['25.00', 'Other'],
    ['10.00', 'Cash']
  ]);
  const fundInserts = executions.filter(({ query }) => query.includes('INSERT INTO funds'));
  assert.deepEqual(fundInserts.map(({ values }) => [values[2], values[4]]), [
    ['CREDIT', '25.00'],
    ['CREDIT', '10.00']
  ]);
});

test('reuses a matching fund credit when retrying tack-order bill conversion', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT id, order_status FROM tack_orders')) {
        return [[{ id: 42, order_status: 'Ready' }], []];
      }
      if (query.includes('INSERT INTO billings')) return [{ insertId: 86 }, []];
      if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
      if (query.includes('AS balance')) return [[{ balance: 0 }], []];
      if (query.includes('INSERT INTO funds')) {
        const duplicateError = new Error('Duplicate fund idempotency key');
        duplicateError.code = 'ER_DUP_ENTRY';
        throw duplicateError;
      }
      if (query.includes('FROM funds WHERE idempotency_key')) {
        return [[{
          created_by: 'shop-user-1',
          transaction_type: 'CREDIT',
          amount: '25.00',
          payment_method: 'Other'
        }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[{ id: 86, paid_amount: 25, balance_due: 75 }], []];
  try {
    await createBilling({
      invoice_no: 'BILL-RETRY',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100,
      source_tack_order_id: 42
    }, 'shop-user-1', {
      amount: 25,
      payment_method: 'Other',
      payment_date: '2026-01-01 12:00:00',
      reference_number: 'TACK-TEST',
      idempotency_key: 'tack-order-advance:shop-user-1:42',
      created_by: 7,
      updated_by: 'shop-user-1',
      created_by_user_id: 'shop-user-1',
      admin_name: 'Shop Admin'
    });
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, true);
  assert.equal(executions.filter(({ query }) => query.includes('INSERT INTO funds')).length, 1);
  assert.equal(executions.some(({ query }) => query.includes('FROM funds WHERE idempotency_key')), true);
});

test('rejects a conflicting existing fund entry instead of masking it', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  let rolledBack = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (query) => {
      if (query.includes('SELECT id, order_status FROM tack_orders')) {
        return [[{ id: 42, order_status: 'Ready' }], []];
      }
      if (query.includes('INSERT INTO billings')) return [{ insertId: 87 }, []];
      if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
      if (query.includes('AS balance')) return [[{ balance: 0 }], []];
      if (query.includes('INSERT INTO funds')) {
        const duplicateError = new Error('Duplicate fund idempotency key');
        duplicateError.code = 'ER_DUP_ENTRY';
        throw duplicateError;
      }
      if (query.includes('FROM funds WHERE idempotency_key')) {
        return [[{
          created_by: 'shop-user-1',
          transaction_type: 'CREDIT',
          amount: '30.00',
          payment_method: 'Other'
        }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[], []];
  try {
    await assert.rejects(createBilling({
      invoice_no: 'BILL-CONFLICT',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100,
      source_tack_order_id: 42
    }, 'shop-user-1', {
      amount: 25,
      payment_method: 'Other',
      payment_date: '2026-01-01 12:00:00',
      reference_number: 'TACK-TEST',
      idempotency_key: 'tack-order-advance:shop-user-1:42',
      created_by: 7,
      updated_by: 'shop-user-1',
      created_by_user_id: 'shop-user-1',
      admin_name: 'Shop Admin'
    }), { code: 'FUND_IDEMPOTENCY_CONFLICT' });
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(rolledBack, true);
});

test('reuses an existing advance bill and synchronizes its actual paid state', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;

  const retryWithExistingBill = async (existingPaidAmount, expectedPaymentStatus, expectedOrderStatus) => {
    const executions = [];
    let committed = false;
    const connection = {
      beginTransaction: async () => {},
      commit: async () => { committed = true; },
      rollback: async () => {},
      release: () => {},
      execute: async (query, values) => {
        executions.push({ query, values });
        if (query.includes('SELECT id, order_status FROM tack_orders')) {
          return [[{ id: 42, order_status: 'Ready' }], []];
        }
        if (query.includes('INSERT INTO billings')) return [{ insertId: 88 }, []];
        if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
        if (query.includes('AS balance')) return [[{ balance: 0 }], []];
        if (query.includes('INSERT INTO billing_payments')) {
          const duplicateError = new Error('Duplicate payment idempotency key');
          duplicateError.code = 'ER_DUP_ENTRY';
          throw duplicateError;
        }
        if (query.includes('FROM billing_payments p')) {
          return [[{
            id: 50,
            invoice_no: 'BILL-EXISTING',
            total_amount: 100,
            paid_amount: existingPaidAmount,
            source_tack_order_id: 42,
            reference_number: 'TACK-TEST'
          }], []];
        }
        return [{ affectedRows: 1 }, []];
      }
    };
    pool.getConnection = async () => connection;
    pool.execute = async () => [[{ id: 50, invoice_no: 'BILL-EXISTING' }], []];
    try {
      const savedBill = await createBilling({
        invoice_no: 'BILL-RETRY-EXISTING',
        customers: [{ name: 'A Customer' }],
        products: [],
        exchanges: [],
        payment_type: 'FULL_PAYMENT',
        sub_total: 100,
        discount_amount: 0,
        gst_amount: 0,
        total_amount: 100,
        source_tack_order_id: 42
      }, 'shop-user-1', {
        amount: 25,
        payment_method: 'Other',
        payment_date: '2026-01-01 12:00:00',
        reference_number: 'TACK-TEST',
        idempotency_key: 'tack-order-advance:shop-user-1:42',
        created_by: 7,
        updated_by: 'shop-user-1',
        created_by_user_id: 'shop-user-1',
        admin_name: 'Shop Admin'
      });
      assert.equal(savedBill.id, 50);
      assert.equal(savedBill.already_exists, true);
    } finally {
      pool.execute = originalExecute;
      pool.getConnection = originalGetConnection;
    }

    assert.equal(committed, true);
    const cleanup = executions.find(({ query }) => query.includes('DELETE FROM billings'));
    assert.deepEqual(cleanup.values, [88, 'shop-user-1']);
    const statusUpdate = executions.find(({ query }) => query.includes('UPDATE tack_orders'));
    const balanceDue = (100 - existingPaidAmount).toFixed(2);
    assert.deepEqual(statusUpdate.values, [
      expectedPaymentStatus,
      balanceDue,
      expectedOrderStatus,
      42,
      'shop-user-1'
    ]);
  };

  await retryWithExistingBill(100, 'Paid', 'Completed');
  await retryWithExistingBill(25, 'Partial', 'Completed');
});

test('marks a linked order Completed when a bill is created without an advance', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT id, order_status FROM tack_orders')) {
        return [[{ id: 42, order_status: 'Ready' }], []];
      }
      if (query.includes('INSERT INTO billings')) return [{ insertId: 85 }, []];
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[{ id: 85, paid_amount: 0, balance_due: 100 }], []];
  try {
    await createBilling({
      invoice_no: 'BILL-TEST-NO-ADVANCE',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100,
      source_tack_order_id: 42
    }, 'shop-user-1');
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, true);
  const statusUpdate = executions.find(({ query }) => query.includes('UPDATE tack_orders'));
  assert.deepEqual(statusUpdate.values, ['Pending', '100.00', 'Completed', 42, 'shop-user-1']);
});

test('rejects bill creation until a linked order is Ready', async () => {
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let rolledBack = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT id, order_status FROM tack_orders')) {
        return [[{ id: 42, order_status: 'Confirmed' }], []];
      }
      return [[], []];
    }
  };
  pool.getConnection = async () => connection;
  try {
    await assert.rejects(createBilling({
      invoice_no: 'BILL-TEST-NOT-READY',
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 100,
      source_tack_order_id: 42
    }, 'shop-user-1'), { code: 'TACK_ORDER_NOT_READY' });
  } finally {
    pool.getConnection = originalGetConnection;
  }
  assert.equal(rolledBack, true);
  assert.equal(executions.some(({ query }) => query.includes('INSERT INTO billings')), false);
});

test('syncs linked-order completion when an edited bill becomes fully paid', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    execute: async (query, values) => {
      executions.push({ query, values });
      if (query.includes('SELECT paid_amount, source_tack_order_id')) {
        return [[{ paid_amount: 100, source_tack_order_id: 42 }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[{ id: 84 }], []];
  try {
    await updateBilling(84, {
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 100,
      discount_amount: 0,
      gst_amount: 0,
      gst_rate: 0,
      tax_mode: 'Tax Exclusive',
      total_amount: 100
    }, 'shop-user-1');
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(committed, true);
  const statusUpdate = executions.find(({ query }) => query.includes('UPDATE tack_orders'));
  assert.deepEqual(statusUpdate.values, ['Paid', '0.00', 'Completed', 42, 'shop-user-1']);
});

test('rejects an edited bill total below its recorded payments', async () => {
  const originalGetConnection = pool.getConnection;
  const executions = [];
  let rolledBack = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (query) => {
      executions.push(query);
      if (query.includes('SELECT paid_amount, source_tack_order_id')) {
        return [[{ paid_amount: 100, source_tack_order_id: null }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  });
  try {
    await assert.rejects(updateBilling(84, {
      customers: [{ name: 'A Customer' }],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      sub_total: 99,
      discount_amount: 0,
      gst_amount: 0,
      gst_rate: 0,
      tax_mode: 'Tax Exclusive',
      total_amount: 99
    }, 'shop-user-1'), { code: 'BILL_TOTAL_BELOW_PAID' });
  } finally {
    pool.getConnection = originalGetConnection;
  }
  assert.equal(rolledBack, true);
  assert.equal(executions.some((query) => query.includes('UPDATE billings')), false);
});

test('updates linked tack-order payment status when a bill is paid or refunded', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;

  const recordPaymentAndGetStatus = async (paymentKind, amount, currentPaid, expectedStatus) => {
    const executions = [];
    let committed = false;
    const connection = {
      beginTransaction: async () => {},
      commit: async () => { committed = true; },
      rollback: async () => {},
      release: () => {},
      execute: async (query, values) => {
        executions.push({ query, values });
        if (query.includes('FROM billings WHERE id')) {
          return [[{
            id: 84,
            invoice_no: 'BILL-TEST',
            customers: JSON.stringify([{ name: 'A Customer' }]),
            total_amount: 100,
            paid_amount: currentPaid,
            source_tack_order_id: 42
          }], []];
        }
        if (query.includes('SELECT user_id FROM users')) return [[{ user_id: 'shop-user-1' }], []];
        if (query.includes('AS balance')) return [[{ balance: 1000 }], []];
        return [{ insertId: 1 }, []];
      }
    };
    pool.getConnection = async () => connection;
    pool.execute = async () => [[{ id: 84, paid_amount: 100, balance_due: 0 }], []];
    try {
      await recordBillingPayment(84, {
        payment_kind: paymentKind,
        amount: amount.toFixed(2),
        payment_method: 'Cash',
        payment_date: '2026-01-01 12:00:00',
        idempotency_key: `billing-payment:${paymentKind}`,
        created_by: 7,
        updated_by: 'shop-user-1',
        created_by_user_id: 'shop-user-1',
        admin_name: 'Shop Admin'
      }, 'shop-user-1');
    } finally {
      pool.execute = originalExecute;
      pool.getConnection = originalGetConnection;
    }

    assert.equal(committed, true);
    const statusUpdate = executions.find(({ query }) => query.includes('UPDATE tack_orders'));
    const expectedBalance = paymentKind === 'PAYMENT' ? '0.00' : '10.00';
    const expectedOrderStatus = 'Completed';
    assert.deepEqual(statusUpdate.values, [
      expectedStatus,
      expectedBalance,
      expectedOrderStatus,
      42,
      'shop-user-1'
    ]);
  };

  await recordPaymentAndGetStatus('PAYMENT', 50, 50, 'Paid');
  await recordPaymentAndGetStatus('REFUND', 10, 100, 'Partial');
});
