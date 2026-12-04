const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getTackOrder,
  getTackOrders,
  normalizeTackOrder,
  patchTackOrderStatus
} = require('../src/controllers/tackOrderController');
const {
  createTackOrder,
  getTackOrderProductsByIds,
  initializeTackOrderModule,
  listTackOrders,
  updateTackOrder,
  updateTackOrderStatus
} = require('../src/modules/tackOrderModule');
const { pool } = require('../src/config/db');

const product = {
  id: 12,
  name: 'Gold chain',
  category: 'Chain',
  metal_type: 'Gold',
  purity: '22K',
  final_selling_price: 100,
  offer_price: 90,
  mrp: 120,
  status: 'Active'
};

const orderInput = (overrides = {}) => ({
  customer: {
    name: 'A Customer',
    phone: '9876543210',
    email: 'a@example.com',
    city: 'Chennai',
    district: 'Chennai',
    state: 'Tamil Nadu',
    pincode: '600001',
    address: '12 Gold Street'
  },
  items: [{
    product_id: 12,
    quantity: 2,
    variant_color: 'Yellow',
    variant_size: 'Free Size'
  }],
  gst_included: true,
  gst_rate: 10,
  discount_type: 'Fixed',
  discount_value: 10,
  advance_amount: 50,
  ...overrides
});

test('normalizes tack-order items and calculates total, advance, and balance from catalog prices', () => {
  const result = normalizeTackOrder(orderInput(), [product]);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.tackOrder.customer, {
    name: 'A Customer',
    phone: '9876543210',
    email: 'a@example.com',
    city: 'Chennai',
    district: 'Chennai',
    state: 'Tamil Nadu',
    pincode: '600001',
    address: '12 Gold Street'
  });
  assert.deepEqual(result.tackOrder.items[0], {
    product_id: 12,
    product_name: 'Gold chain',
    category: 'Chain',
    metal_type: 'Gold',
    purity: '22K',
    variant_color: 'Yellow',
    variant_size: 'Free Size',
    quantity: 2,
    price: 100,
    total_price: 200
  });
  assert.equal(result.tackOrder.sub_total, 200);
  assert.equal(result.tackOrder.gst_amount, 20);
  assert.equal(result.tackOrder.discount_amount, 10);
  assert.equal(result.tackOrder.total_amount, 210);
  assert.equal(result.tackOrder.payment_status, 'Pending');
  assert.equal(result.tackOrder.advance_amount, 50);
  assert.equal(result.tackOrder.balance_due, 160);
});

test('preserves a valid registered customer reference and rejects invalid IDs', () => {
  const linkedInput = orderInput({
    customer: { ...orderInput().customer, customer_id: '42' }
  });
  const result = normalizeTackOrder(linkedInput, [product]);
  assert.equal(result.error, undefined);
  assert.equal(result.tackOrder.customer.customer_id, '42');
  assert.match(normalizeTackOrder(orderInput({
    customer: { ...orderInput().customer, customer_id: 'not-an-id' }
  }), [product]).error, /customer ID is invalid/i);
});

test('marks a tack order Paid when its full total is paid in advance', () => {
  const result = normalizeTackOrder(orderInput({ advance_amount: 210 }), [product]);
  assert.equal(result.error, undefined);
  assert.equal(result.tackOrder.payment_status, 'Paid');
});

test('stores a product image snapshot on tack-order items', () => {
  const result = normalizeTackOrder(orderInput(), [{
    ...product,
    images: ['/uploads/products/catalog.jpg'],
    variants: JSON.stringify([{ images: ['/uploads/products/variant.jpg'] }])
  }]);

  assert.equal(result.error, undefined);
  assert.equal(result.tackOrder.items[0].image, '/uploads/products/variant.jpg');
});

test('uses the GST selection and rate entered for the tack order', () => {
  const enabledResult = normalizeTackOrder(orderInput({
    gst_included: true,
    gst_rate: 18
  }), [product]);
  assert.equal(enabledResult.error, undefined);
  assert.equal(enabledResult.tackOrder.gst_included, true);
  assert.equal(enabledResult.tackOrder.gst_rate, 18);
  assert.equal(enabledResult.tackOrder.gst_amount, 36);
  assert.equal(enabledResult.tackOrder.total_amount, 226);

  const disabledResult = normalizeTackOrder(orderInput({
    gst_included: false,
    gst_rate: 18
  }), [product]);
  assert.equal(disabledResult.error, undefined);
  assert.equal(disabledResult.tackOrder.gst_included, false);
  assert.equal(disabledResult.tackOrder.gst_amount, 0);
  assert.equal(disabledResult.tackOrder.total_amount, 190);
});

test('rejects invalid GST rates for tack orders', () => {
  assert.match(
    normalizeTackOrder(orderInput({ gst_rate: 101 }), [product]).error,
    /GST selection and rate between 0 and 100/i
  );
  assert.match(
    normalizeTackOrder(orderInput({ gst_rate: '' }), [product]).error,
    /GST selection and rate between 0 and 100/i
  );
});

test('recalculates the unit price and stores the entered net weight', () => {
  const pricedProduct = {
    ...product,
    net_gold_weight: 2,
    gold_rate_per_gram: 100,
    making_charge_type: 'Fixed',
    making_charge: 10,
    wastage_type: 'Percentage',
    wastage: 0,
    stone_charges: 5,
    other_charges: 2,
    gst_rate: 0,
    price_includes_gst: false,
    offer_type: 'None',
    offer: 0,
    fixed_discount_amount: 0
  };
  const result = normalizeTackOrder(orderInput({
    items: [{
      product_id: 12,
      quantity: 2,
      variant_color: 'Yellow',
      variant_size: 'Free Size',
      net_gold_weight: 3
    }],
    discount_value: 0,
    advance_amount: 0
  }), [pricedProduct]);

  assert.equal(result.error, undefined);
  assert.equal(result.tackOrder.items[0].net_gold_weight, 3);
  assert.equal(result.tackOrder.items[0].price, 317);
  assert.equal(result.tackOrder.items[0].total_price, 634);
  assert.equal(result.tackOrder.sub_total, 634);
});

test('rejects invalid custom weight precision and scales price when no gold rate is available', () => {
  const pricedProduct = {
    ...product,
    net_gold_weight: 2,
    gold_rate_per_gram: 100,
    making_charge_type: 'Fixed',
    making_charge: 0,
    wastage_type: 'Fixed',
    wastage: 0,
    stone_charges: 0,
    other_charges: 0,
    gst_rate: 0,
    price_includes_gst: false,
    offer_type: 'None',
    offer: 0,
    fixed_discount_amount: 0
  };
  const customWeightOrder = (netGoldWeight) => orderInput({
    items: [{ product_id: 12, quantity: 1, net_gold_weight: netGoldWeight }],
    advance_amount: 0
  });

  assert.match(
    normalizeTackOrder(customWeightOrder(2.1234), [pricedProduct]).error,
    /at most 3 decimal places/i
  );
  const result = normalizeTackOrder(
    customWeightOrder(3),
    [{ ...pricedProduct, gold_rate_per_gram: null }]
  );
  assert.equal(result.error, undefined);
  assert.equal(result.tackOrder.items[0].price, 150);
});

test('rejects invalid quantities, inactive products, and advances above the total', () => {
  assert.match(
    normalizeTackOrder(orderInput({
      items: [{ product_id: 12, quantity: 0 }]
    }), [product]).error,
    /quantity/i
  );
  assert.match(
    normalizeTackOrder(orderInput(), [{ ...product, status: 'Inactive' }]).error,
    /no longer active/i
  );
  assert.match(
    normalizeTackOrder(orderInput({ advance_amount: 999 }), [product]).error,
    /advance amount cannot exceed/i
  );
  assert.match(
    normalizeTackOrder(orderInput({
      customer: { ...orderInput().customer, pincode: '123' }
    }), [product]).error,
    /PIN code must contain 6 digits/i
  );
});

test('only resolves products owned by the authenticated shop', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[product], []];
  };
  try {
    assert.deepEqual(await getTackOrderProductsByIds([12], 'shop-user-1'), [product]);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /WHERE id IN \(\?\) AND created_by = \?/);
  assert.deepEqual(capturedQuery.values, [12, 'shop-user-1']);
});

test('returns detailed tack-order items with catalog metal data for the authenticated owner', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (query, values) => {
    queries.push({ query, values });
    if (query.includes('FROM tack_orders t')) {
      return [[{
        id: 42,
        order_no: 'TACK-20261125-AB12CD34',
        customer: JSON.stringify({ name: 'A Customer', phone: '9876543210' }),
        items: JSON.stringify([{ product_id: 12, product_name: 'Gold chain', quantity: 2 }]),
        sub_total: '200.00',
        gst_included: 1,
        gst_rate: '10.00',
        gst_amount: '20.00',
        discount_type: 'Fixed',
        discount_value: '10.00',
        discount_amount: '10.00',
        total_amount: '210.00',
        order_status: 'Ready',
        payment_status: 'Partial',
        advance_amount: '50.00',
        balance_due: '160.00',
        paid_amount: '50.00',
        created_at: '2026-11-25 10:00:00'
      }], []];
    }
    if (query.includes('FROM products')) {
      return [[{
        ...product,
        metal_type: 'Gold',
        images: ['/uploads/products/gold-chain.jpg'],
        variants: []
      }], []];
    }
    return [[], []];
  };
  const res = {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  try {
    await getTackOrder({
      params: { id: '42' },
      adminUser: { user_id: 'shop-user-1' }
    }, res, assert.ifError);
  } finally {
    pool.execute = originalExecute;
  }
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.discount_type, 'Fixed');
  assert.deepEqual(JSON.parse(res.body.customer), { name: 'A Customer', phone: '9876543210' });
  assert.equal(res.body.items[0].metal_type, 'Gold');
  assert.equal(res.body.items[0].image, '/uploads/products/gold-chain.jpg');
  assert.match(queries[0].query, /WHERE t\.id = \? AND t\.user_id = \?/);
  assert.deepEqual(queries[0].values, [42, 'shop-user-1']);
  assert.match(queries[1].query, /images, variants/);
  assert.deepEqual(queries[1].values, [12, 'shop-user-1']);
});

test('includes product image snapshots in the tack-order list for card thumbnails', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (query, values) => {
    queries.push({ query, values });
    if (query.includes('FROM tack_orders t')) {
      return [[{
        id: 42,
        order_no: 'TACK-20261125-AB12CD34',
        customer: JSON.stringify({ name: 'A Customer' }),
        items: JSON.stringify([{ product_id: 12, product_name: 'Gold chain', quantity: 1 }])
      }], []];
    }
    return [[{
      ...product,
      images: JSON.stringify(['/uploads/products/gold-chain.jpg']),
      variants: JSON.stringify([])
    }], []];
  };
  const response = {
    body: null,
    json(body) {
      this.body = body;
      return this;
    }
  };
  try {
    await getTackOrders({ adminUser: { user_id: 'shop-user-1' } }, response, assert.ifError);
  } finally {
    pool.execute = originalExecute;
  }
  assert.equal(response.body[0].items[0].image, '/uploads/products/gold-chain.jpg');
  assert.match(queries[1].query, /images, variants/);
  assert.deepEqual(queries[1].values, [12, 'shop-user-1']);
});

test('creates tack orders with a persisted Order Placed status', async () => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  let capturedQuery;
  let codeSequence = 0;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [{ insertId: 42 }, []];
  };
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query, values = []) {
      if (query.includes('FROM users')) return [[{ shop_name: 'Sri Gold' }], []];
      if (query.includes('admin_code_settings')) return [[], []];
      if (query.startsWith('INSERT IGNORE INTO admin_code_sequences')) return [{ affectedRows: 1 }, []];
      if (query.includes('SELECT next_number FROM admin_code_sequences')) return [[{ next_number: codeSequence }], []];
      if (query.includes('REGEXP')) return [[{ max_number: 0 }], []];
      if (query.startsWith('UPDATE admin_code_sequences')) {
        codeSequence = Number(values[0]);
        return [{ affectedRows: 1 }, []];
      }
      return [{ affectedRows: 1 }, []];
    }
  });
  let order;
  try {
    order = await createTackOrder({
      customer: { name: 'A Customer' },
      items: [],
      sub_total: 0,
      gst_included: false,
      gst_rate: 0,
      gst_amount: 0,
      discount_type: 'Fixed',
      discount_value: 0,
      discount_amount: 0,
      total_amount: 0,
      payment_status: 'Pending',
      advance_amount: 0,
      balance_due: 0
    }, 'shop-user-1');
  } finally {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  assert.equal(order.order_status, 'Order Placed');
  assert.equal(order.order_no, 'SR-TO-001');
  assert.match(capturedQuery.query, /total_amount, order_status,\s*payment_status,\s*advance_amount/);
  assert.equal(capturedQuery.values[12], 'Order Placed');
  assert.equal(capturedQuery.values[13], 'Pending');
});

test('migrates legacy TACK order numbers and payment references to TAKE', async () => {
  const originalQuery = pool.query;
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const connectionQueries = [];
  let committed = false;
  const connection = {
    beginTransaction: async () => {},
    execute: async (query) => {
      connectionQueries.push(query);
      return query.includes('SELECT legacy.id') ? [[], []] : [{ affectedRows: 0 }, []];
    },
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {}
  };
  pool.query = async () => [[], []];
  pool.execute = async () => [[], []];
  pool.getConnection = async () => connection;
  try {
    await initializeTackOrderModule();
  } finally {
    pool.query = originalQuery;
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  }
  const paymentReferenceMigration = connectionQueries.find((query) => query.includes('UPDATE billing_payments'));
  const orderNumberMigration = connectionQueries.find((query) => query.includes('UPDATE tack_orders'));
  assert.ok(paymentReferenceMigration);
  assert.ok(orderNumberMigration);
  assert.ok(connectionQueries.indexOf(paymentReferenceMigration) < connectionQueries.indexOf(orderNumberMigration));
  assert.match(paymentReferenceMigration, /CONCAT\('TAKE', SUBSTRING\(tackOrder\.order_no, 5\)\)/);
  assert.match(orderNumberMigration, /CONCAT\('TAKE', SUBSTRING\(order_no, 5\)\)/);
  assert.equal(committed, true);
});

test('lists only tack orders owned by the authenticated shop', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[{
      id: 1,
      order_no: 'TACK-20261125-AB12CD34',
      order_status: 'Order Placed',
      payment_status: 'Pending'
    }], []];
  };
  try {
    const orders = await listTackOrders('shop-user-1');
    assert.equal(orders[0].order_no, 'TACK-20261125-AB12CD34');
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /WHERE t\.user_id = \?/);
  assert.match(capturedQuery.query, /order_status/);
  assert.match(capturedQuery.query, /payment_status/);
  assert.match(capturedQuery.query, /CASE WHEN b\.id IS NULL THEN t\.order_status\s+ELSE 'Completed' END AS order_status/);
  assert.match(capturedQuery.query, /COALESCE\(GREATEST\(b\.total_amount - b\.paid_amount, 0\), t\.balance_due\) AS balance_due/);
  assert.match(capturedQuery.query, /COALESCE\(b\.paid_amount, GREATEST\(t\.total_amount - t\.balance_due, 0\)\) AS paid_amount/);
  assert.match(capturedQuery.query, /ORDER BY t\.created_at DESC, t\.id DESC/);
  assert.deepEqual(capturedQuery.values, ['shop-user-1']);
});

test('filters tack-order history by registered customer ID or phone within the shop', async () => {
  const originalExecute = pool.execute;
  let capturedQuery;
  pool.execute = async (query, values) => {
    capturedQuery = { query, values };
    return [[], []];
  };
  try {
    await listTackOrders('shop-user-1', { customerId: 42, phone: '9876543210' });
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(capturedQuery.query, /JSON_EXTRACT\(t\.customer, '\$\.customer_id'\)/);
  assert.match(capturedQuery.query, /JSON_EXTRACT\(t\.customer, '\$\.phone'\)/);
  assert.deepEqual(capturedQuery.values, ['shop-user-1', '42', '9876543210']);
});

test('updates only unbilled tack orders and preserves the recorded advance', async () => {
  const originalExecute = pool.execute;
  const executions = [];
  pool.execute = async (query, values) => {
    executions.push({ query, values });
    if (query.startsWith('UPDATE tack_orders')) return [{ affectedRows: 1 }, []];
    return [[{
      id: 42,
      order_no: 'TACK-20261125-AB12CD34',
      customer: JSON.stringify({ name: 'Updated Customer' }),
      items: JSON.stringify([{ product_id: 12, quantity: 1 }]),
      total_amount: 100,
      advance_amount: 50,
      balance_due: 50,
      order_status: 'Order Placed'
    }], []];
  };
  try {
    const updated = await updateTackOrder(42, {
      customer: { name: 'Updated Customer' },
      items: [{ product_id: 12, quantity: 1 }],
      sub_total: 100,
      gst_included: false,
      gst_rate: 0,
      gst_amount: 0,
      discount_type: 'Fixed',
      discount_value: 0,
      discount_amount: 0,
      total_amount: 100
    }, 'shop-user-1');
    assert.equal(updated.id, 42);
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(executions[0].query, /t\.user_id = \?/);
  assert.match(executions[0].query, /NOT EXISTS\s*\(\s*SELECT 1 FROM billings/);
  assert.match(executions[0].query, /balance_due = \? - t\.advance_amount/);
  assert.doesNotMatch(executions[0].query, /SET[^]*advance_amount\s*=/);
  assert.equal(executions[0].values[13], 'shop-user-1');
  assert.equal(executions[0].values[14], 100);
});

test('updates a tack-order status only for an order owned by the authenticated shop', async () => {
  const originalExecute = pool.execute;
  const executions = [];
  pool.execute = async (query, values) => {
    executions.push({ query, values });
    if (query.startsWith('UPDATE tack_orders')) return [{ affectedRows: 1 }, []];
    return [[{ id: 42, order_status: 'Confirmed', payment_status: 'Pending' }], []];
  };
  try {
    assert.deepEqual(await updateTackOrderStatus(42, 'Confirmed', 'shop-user-1'), {
      id: 42,
      order_status: 'Confirmed',
      payment_status: 'Pending'
    });
  } finally {
    pool.execute = originalExecute;
  }
  assert.match(executions[0].query, /order_status NOT IN \('Completed', 'Bill Completed'\)/);
  assert.deepEqual(executions[0].values, ['Confirmed', 42, 'shop-user-1']);
});

test('does not allow manually setting Bill Completed or changing a completed order', async () => {
  const originalExecute = pool.execute;
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  await patchTackOrderStatus({
    params: { id: '42' },
    body: { order_status: 'Bill Completed' },
    adminUser: { user_id: 'shop-user-1' }
  }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /valid tack order status/i);

  await patchTackOrderStatus({
    params: { id: '42' },
    body: { order_status: 'Billing Pending' },
    adminUser: { user_id: 'shop-user-1' }
  }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 400);

  pool.execute = async (query) => {
    if (query.startsWith('UPDATE tack_orders')) return [{ affectedRows: 0 }, []];
    return [[{ id: 42, order_status: 'Bill Completed', payment_status: 'Paid' }], []];
  };
  try {
    await assert.rejects(
      updateTackOrderStatus(42, 'Ready', 'shop-user-1'),
      { code: 'TACK_ORDER_ALREADY_COMPLETED' }
    );
  } finally {
    pool.execute = originalExecute;
  }
});
