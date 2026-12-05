const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { pool } = require('../src/config/db');
const {
  calculateEndDate,
  calculatePaidStartDate,
  calculateTrialEndDate,
  confirmGoldShopPayment,
  createGoldShop,
  expireSubscriptions,
  generateShopCode,
  getPlanPrice,
  isValidDate,
  approveGoldShop,
  listGoldShops,
  rejectGoldShop
} = require('../src/modules/superAdminGoldShopModule');
const { getSubscriptionAccountPlan } = require('../src/utils/subscriptionPlanType');
const {
  validateShop,
  validateLoginCredentials,
  validatePaymentConfirmation,
  validateDocumentConsent,
  validateSubscription,
  getRegistrationPlans
} = require('../src/controllers/superAdminGoldShopController');
const goldShopModule = require('../src/modules/superAdminGoldShopModule');
const { postShopRegistration } = require('../src/controllers/superAdminGoldShopController');

function createResponse() {
  return {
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
}

test('calculates subscription expiry with month-end clamping', () => {
  assert.equal(calculateEndDate('2024-01-31', 'monthly'), '2024-02-29');
  assert.equal(calculateEndDate('2023-11-30', 'quarterly'), '2024-02-29');
  assert.equal(calculateEndDate('2024-02-29', 'yearly'), '2025-02-28');
  assert.equal(calculateEndDate('2024-02-29', 'days', 15), '2024-03-15');
  assert.equal(calculateEndDate('2024-02-29', 'lifetime'), null);
});

test('rejects invalid subscription dates without throwing', () => {
  assert.equal(isValidDate('2024-02-29'), true);
  assert.equal(isValidDate('2023-02-29'), false);
  assert.equal(isValidDate('9999-99-99'), false);
  assert.equal(validateSubscription({ planId: 1, duration: 'monthly', startDate: '9999-99-99' }).error,
    'Enter a valid subscription start date');
  const lifetime = validateSubscription({
    planId: 1,
    duration: 'lifetime',
    startDate: '2024-02-29',
    endDate: 'not-used'
  });
  assert.equal(lifetime.error, undefined);
  assert.equal(lifetime.subscription.end_date, undefined);
});

test('calculates the trial period and account status from assigned trial days', () => {
  assert.equal(calculateTrialEndDate('2026-11-25', 3), '2026-11-27');
  assert.equal(calculateTrialEndDate('2026-11-25', 5), '2026-11-29');
  assert.equal(calculatePaidStartDate('2026-11-25', 5), '2026-11-30');
  assert.equal(calculateEndDate(calculatePaidStartDate('2026-11-25', 5), 'monthly'), '2026-12-30');
  const subscription = {
    plan_name: 'Basic',
    start_date: '2026-11-25',
    end_date: '2026-12-25',
    trial_days: 3,
    trial_start_date: '2026-11-25',
    trial_end_date: '2026-11-27',
    payment_status: 'pending'
  };
  assert.deepEqual(
    {
      type: getSubscriptionAccountPlan({ ...subscription, database_date: '2026-11-25' }).account_plan_type,
      remaining: getSubscriptionAccountPlan({ ...subscription, database_date: '2026-11-25' }).trial_days_remaining
    },
    { type: 'trial', remaining: 3 }
  );
  assert.equal(getSubscriptionAccountPlan({ ...subscription, database_date: '2026-11-27' }).trial_days_remaining, 1);
  assert.equal(getSubscriptionAccountPlan({ ...subscription, database_date: '2026-11-28' }).account_plan_type, 'expired');
  assert.equal(getSubscriptionAccountPlan({
    ...subscription,
    payment_status: 'paid',
    database_date: '2026-11-26'
  }).account_plan_type, 'trial');
  assert.equal(getSubscriptionAccountPlan({
    ...subscription,
    payment_status: 'paid',
    database_date: '2026-11-28'
  }).account_plan_type, 'live');
  assert.equal(getSubscriptionAccountPlan({
    ...subscription,
    payment_status: 'paid',
    database_date: '2026-11-28'
  }).account_end_date, '2026-12-25');
  assert.equal(getSubscriptionAccountPlan({
    ...subscription,
    trial_days: 0,
    database_date: '2026-11-28'
  }).account_plan_type, 'pending');
  assert.equal(getSubscriptionAccountPlan({
    ...subscription,
    payment_status: 'paid',
    trial_days: 0,
    database_date: '2026-11-28'
  }).account_plan_type, 'live');
});

test('allows configured Trial plans to sign in only during their plan days', () => {
  const trialPlan = {
    plan_name: 'Trial',
    plan_type: 'trial',
    duration: 'days',
    duration_days: 14,
    trial_days: 0,
    start_date: '2026-11-25',
    end_date: '2026-12-09',
    payment_status: 'pending'
  };
  const activePlan = getSubscriptionAccountPlan({
    ...trialPlan,
    database_date: '2026-12-05'
  });
  assert.equal(activePlan.account_plan_type, 'trial');
  assert.equal(activePlan.trial_days_remaining, 4);
  assert.equal(activePlan.trial_start_date, '2026-11-25');
  assert.equal(activePlan.trial_end_date, '2026-12-08');

  assert.equal(getSubscriptionAccountPlan({
    ...trialPlan,
    payment_status: 'paid',
    database_date: '2026-12-09'
  }).account_plan_type, 'expired');
});

test('includes account plan type with each listed gold shop', async () => {
  const originalExecute = pool.execute;
  pool.execute = async (sql) => {
    if (sql.includes('SELECT gs.id, gs.shop_uuid')) {
      return [[{
        id: 5,
        plan_name: 'Basic',
        trial_days: 3,
        trial_start_date: '2026-11-25',
        trial_end_date: '2026-11-27',
        start_date: '2026-11-25',
        end_date: '2026-12-25',
        payment_status: 'paid',
        database_date: '2026-11-25'
      }], []];
    }
    if (sql.includes('COUNT(*) AS total FROM gold_shops gs')) return [[{ total: 1 }], []];
    if (sql.includes('COUNT(*) AS total_shops')) return [[{ total_shops: 1 }], []];
    if (sql.includes('COUNT(*) AS expired_subscriptions')) return [[{ expired_subscriptions: 0 }], []];
    return [{ affectedRows: 0 }, []];
  };

  try {
    const result = await listGoldShops({ search: '', status: 'all', planId: null, page: 1, pageSize: 10 });
    assert.equal(result.shops[0].account_plan_type, 'trial');
    assert.equal(result.shops[0].account_end_date, '2026-11-27');
  } finally {
    pool.execute = originalExecute;
  }
});

test('keeps shops and admin accounts active during their unpaid trial dates', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (sql) => {
    queries.push(String(sql).replace(/\s+/g, ' '));
    return [[], []];
  };

  try {
    await expireSubscriptions();
    assert.ok(queries.some((sql) => sql.includes('UPDATE subscriptions sub')
      && sql.includes("sp.plan_type = 'trial'")));
    const deactivationQueries = queries.filter((sql) => sql.includes('SET s.status = \'inactive\'')
      || sql.includes('SET u.status = \'inactive\''));
    assert.equal(deactivationQueries.length, 2);
    for (const query of deactivationQueries) {
      assert.match(query, /trial_days > 0/);
      assert.match(query, /trial_start_date <= CURRENT_DATE\(\)/);
      assert.match(query, /trial_end_date >= CURRENT_DATE\(\)/);
    }
  } finally {
    pool.execute = originalExecute;
  }
});

test('excludes lifetime subscriptions from automatic expiry and account deactivation', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (sql) => {
    queries.push(String(sql).replace(/\s+/g, ' '));
    return [[], []];
  };

  try {
    await expireSubscriptions();
    const expiryUpdate = queries.find((sql) => sql.includes("SET subscription_status = 'expired'"));
    assert.match(expiryUpdate, /is_lifetime = 0/);
    assert.ok(queries.some((sql) => sql.includes("(sub.is_lifetime = 1 AND sub.payment_status = 'paid')")));
    assert.ok(queries.some((sql) => sql.includes("(active_sub.is_lifetime = 1 AND active_sub.payment_status = 'paid')")));
  } finally {
    pool.execute = originalExecute;
  }
});

test('uses the database plan price for the selected duration', () => {
  assert.equal(getPlanPrice({
    plan_name: 'Standard',
    monthly_price: '700.00',
    quarterly_price: '2100.00',
    yearly_price: '8400.00',
    amount: 1
  }, 'quarterly'), 2100);
  assert.equal(getPlanPrice({
    plan_name: 'Day Plan',
    duration_days: 15,
    days_price: '75.00'
  }, 'days'), 75);
  assert.throws(() => getPlanPrice({ plan_name: 'Day Plan', days_price: 75 }, 'days'), /duration is not configured/);
  assert.throws(() => getPlanPrice({ plan_name: 'Basic', monthly_price: 0 }, 'monthly'), /not configured/);
  assert.equal(getPlanPrice({
    plan_name: 'Lifetime Plan',
    plan_type: 'lifetime',
    lifetime_price: '25000.00'
  }, 'lifetime'), 25000);
  assert.throws(() => getPlanPrice({
    plan_name: 'Lifetime Plan',
    plan_type: 'lifetime',
    lifetime_price: '25000.00'
  }, 'monthly'), /lifetime duration/);
});

test('active Lifetime Plans never expire by date and block suspended or inactive access', () => {
  const lifetime = {
    plan_name: 'Lifetime Plan',
    plan_type: 'lifetime',
    duration: 'lifetime',
    is_lifetime: 1,
    start_date: '2020-01-01',
    end_date: null,
    payment_status: 'paid',
    subscription_status: 'active',
    database_date: '2026-11-25'
  };
  const active = getSubscriptionAccountPlan(lifetime);
  assert.equal(active.account_plan_type, 'live');
  assert.equal(active.account_end_date, null);

  assert.equal(getSubscriptionAccountPlan({
    ...lifetime,
    subscription_status: 'suspended'
  }).account_plan_type, 'suspended');
  assert.equal(getSubscriptionAccountPlan({
    ...lifetime,
    subscription_status: 'inactive'
  }).account_plan_type, 'inactive');
});

test('uses the configured trial duration and amount for trial plans', () => {
  const trialPlan = {
    plan_name: 'Trial',
    plan_type: 'trial',
    trial_days: 14,
    trial_amount: '99.00'
  };
  assert.equal(getPlanPrice(trialPlan, 'days'), 99);
  assert.equal(getPlanPrice({ ...trialPlan, trial_amount: 0 }, 'days'), 0);
  assert.throws(() => getPlanPrice(trialPlan, 'monthly'), /Trial plans must use/);
});

test('exposes trial plan details in the registration plan list', async (context) => {
  const originalExecute = pool.execute;
  pool.execute = async () => [[{
    id: 2,
    plan_name: 'Trial',
    plan_type: 'trial',
    trial_days: 14,
    trial_amount: '99.00',
    monthly_price: 0,
    quarterly_price: 0,
    half_yearly_price: 0,
    yearly_price: 0,
    duration_days: null,
    days_price: null
  }], []];
  context.after(() => {
    pool.execute = originalExecute;
  });

  const response = createResponse();
  await getRegistrationPlans({}, response, (error) => { throw error; });

  assert.equal(response.body.plans[0].plan_type, 'trial');
  assert.equal(response.body.plans[0].trial_days, 14);
  assert.equal(response.body.plans[0].trial_amount, 99);
});

test('generates shop codes from shop and username initials plus the shop ID', () => {
  assert.equal(generateShopCode('SRI', 'Dhiva', 1), 'SRDH001');
});

test('validates required shop identity and normalizes contact details', () => {
  const validLocation = {
    address: '12 Main Street',
    city: 'Chennai',
    district: 'Chennai',
    state: 'Tamil Nadu'
  };
  const result = validateShop({
    shopName: '  Gold House ',
    ownerName: '  A Owner ',
    mobile: '(98765) 43210',
    email: ' OWNER@EXAMPLE.COM ',
    aadhaarNumber: '123456789012',
    ...validLocation,
    gstNumber: '33abcde1234f1z5',
    pincode: '600001',
    maxBranches: '2',
    maxStaff: '5'
  }, { creating: true });

  assert.equal(result.error, undefined);
  assert.equal(result.shop.shop_name, 'Gold House');
  assert.equal(result.shop.owner_name, 'A Owner');
  assert.equal(result.shop.mobile, '9876543210');
  assert.equal(result.shop.email, 'owner@example.com');
  assert.equal(result.shop.aadhaar_number, '123456789012');
  assert.equal(result.shop.district, 'Chennai');
  assert.equal(result.shop.gst_number, '33ABCDE1234F1Z5');
  assert.equal(result.shop.pincode, '600001');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    aadhaarNumber: '123456789012',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }, { creating: true }).error, 'Pincode is required');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    aadhaarNumber: ' 123456789012 ',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).shop.aadhaar_number, '123456789012');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    aadhaarNumber: '12345678901',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Aadhaar number must contain exactly 12 digits');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Aadhaar number is required');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    aadhaarNumber: '123456789012',
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Shop address, city, district, and state are required');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '12345',
    aadhaarNumber: '123456789012',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Enter a valid 10-digit mobile number starting with 6, 7, 8, or 9');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '5123456789',
    aadhaarNumber: '123456789012',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Enter a valid 10-digit mobile number starting with 6, 7, 8, or 9');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    email: 'invalid-email',
    aadhaarNumber: '123456789012',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Enter a valid email address');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    gstNumber: 'INVALIDGSTNUMBER',
    aadhaarNumber: '123456789012',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Enter a valid 15-character GSTIN');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    pincode: '01234A',
    aadhaarNumber: '123456789012',
    ...validLocation,
    maxBranches: 1,
    maxStaff: 1
  }).error, 'Pincode must be a valid 6-digit Indian postal code');
  assert.equal(validateShop({ maxBranches: 1, maxStaff: 1 }).error,
    'Shop name, owner name, and mobile number are required');
  assert.equal(validateShop({
    shopName: 'Gold House',
    ownerName: 'A Owner',
    mobile: '9876543210',
    aadhaarNumber: '123456789012',
    ...validLocation,
    pincode: '600001',
    maxBranches: 1,
    maxStaff: 1,
    status: 'suspended'
  }, { creating: true }).shop.status, 'pending');
});

test('validates custom shop admin credentials', () => {
  const result = validateLoginCredentials(
    { username: 'shop.owner', password: 'secure-password' },
    'owner@example.com'
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(result.credentials, { username: 'shop.owner', password: 'secure-password' });
  assert.equal(validateLoginCredentials({ username: 'bad user', password: 'secure-password' }, 'owner@example.com').error,
    'Username must be 3 to 150 letters, numbers, or . _ @ + - characters');
  assert.equal(validateLoginCredentials({ username: 'shop.owner', password: 'short' }, 'owner@example.com').error,
    'Password must be at least 8 characters and no more than 72 bytes');
  assert.equal(validateLoginCredentials({ username: 'shop.owner', password: 'secure-password' }, null).error,
    'An email address is required for the Shop Admin login');
});

test('public shop registration creates a pending application without an admin actor', async () => {
  const originalCreateGoldShop = goldShopModule.createGoldShop;
  let createdShop;
  goldShopModule.createGoldShop = async (input, actorId, documents, actorUserId) => {
    createdShop = { input, actorId, documents, actorUserId };
  };
  const res = createResponse();

  try {
    await postShopRegistration({
      body: {
        payload: JSON.stringify({
          shopName: 'Gold House',
          ownerName: 'A Owner',
          mobile: '9876543210',
          email: 'owner@example.com',
          aadhaarNumber: '123456789012',
          address: '12 Main Street',
          city: 'Chennai',
          district: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600001',
          maxBranches: 99,
          maxStaff: 99,
          notes: 'should not be stored',
          credentials: { username: 'gold.owner', password: 'secure-password' },
          subscription: { planId: 1, duration: 'monthly', startDate: '2026-11-25' }
        })
      },
      files: {}
    }, res, assert.ifError);

    assert.equal(res.statusCode, 201);
    assert.equal(createdShop.actorId, null);
    assert.equal(createdShop.actorUserId, null);
    assert.equal(createdShop.input.status, 'pending');
    assert.equal(createdShop.input.max_branches, 1);
    assert.equal(createdShop.input.max_staff, 1);
    assert.equal(createdShop.input.notes, null);
    assert.match(res.body.message, /Super Admin approval/);
  } finally {
    goldShopModule.createGoldShop = originalCreateGoldShop;
  }
});

test('rejects a gold-shop registration when its Aadhaar number is already registered', async () => {
  const originalCreateGoldShop = goldShopModule.createGoldShop;
  goldShopModule.createGoldShop = async () => {
    const error = new Error("Duplicate entry '123456789012' for key 'uq_gold_shops_aadhaar_number'");
    error.code = 'ER_DUP_ENTRY';
    throw error;
  };
  const res = createResponse();

  try {
    await postShopRegistration({
      body: {
        payload: JSON.stringify({
          shopName: 'Gold House',
          ownerName: 'A Owner',
          mobile: '9876543210',
          email: 'owner@example.com',
          aadhaarNumber: '123456789012',
          address: '12 Main Street',
          city: 'Chennai',
          district: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600001',
          credentials: { username: 'gold.owner', password: 'secure-password' },
          subscription: { planId: 1, duration: 'monthly', startDate: '2026-11-25' }
        })
      },
      files: {}
    }, res, assert.ifError);

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.message, 'This Aadhaar number is already registered for another gold shop');
  } finally {
    goldShopModule.createGoldShop = originalCreateGoldShop;
  }
});

test('rejects an Aadhaar number already stored on a shop and releases its uniqueness lock', async () => {
  const originalGetConnection = pool.getConnection;
  const queries = [];
  let released = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql) => {
      queries.push(String(sql));
      if (String(sql).includes('GET_LOCK')) return [[{ acquired: 1 }], []];
      if (String(sql).includes('SELECT id FROM gold_shops WHERE aadhaar_number')) return [[{ id: 9 }], []];
      if (String(sql).includes('RELEASE_LOCK')) {
        released = true;
        return [[{ released: 1 }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  });

  try {
    await assert.rejects(
      createGoldShop({ aadhaar_number: '123456789012' }, null),
      (error) => error.status === 409 && /already registered/.test(error.message)
    );
    assert.equal(released, true);
    assert.equal(queries.some((sql) => sql.includes('INSERT INTO gold_shops')), false);
  } finally {
    pool.getConnection = originalGetConnection;
  }
});

test('requires owner authorization for uploaded identity and business documents', () => {
  const documents = [{ document_type: 'aadhaar_card' }];
  assert.equal(validateDocumentConsent({}, documents).error,
    'Confirm authorization to upload the shop owner documents');
  assert.deepEqual(validateDocumentConsent({ documentConsent: true }, documents), {});
  assert.deepEqual(validateDocumentConsent({}, [{ document_type: 'profile_photo' }]), {});
});

test('creation never accepts client-supplied price or paid status', () => {
  const result = validateSubscription({
    planId: 1,
    duration: 'monthly',
    startDate: '2024-01-31',
    amount: 0.01,
    paymentStatus: 'paid',
    subscriptionStatus: 'active'
  });

  assert.deepEqual(result.subscription, {
    plan_id: 1,
    duration: 'monthly',
    start_date: '2024-01-31'
  });
});

test('accepts a manually selected subscription end date only after the start date', () => {
  const result = validateSubscription({
    planId: 1,
    duration: 'monthly',
    startDate: '2024-01-31',
    endDate: '2024-03-15'
  });
  assert.deepEqual(result.subscription, {
    plan_id: 1,
    duration: 'monthly',
    start_date: '2024-01-31',
    end_date: '2024-03-15'
  });
  assert.equal(validateSubscription({
    planId: 1,
    duration: 'monthly',
    startDate: '2024-01-31',
    endDate: '2024-02-30'
  }).error, 'Enter a valid subscription end date');
  assert.equal(validateSubscription({
    planId: 1,
    duration: 'monthly',
    startDate: '2024-01-31',
    endDate: '2024-01-31'
  }).error, 'Subscription end date must be after its start date');
});

test('accepts days as a subscription duration', () => {
  assert.deepEqual(validateSubscription({
    planId: 1,
    duration: 'days',
    startDate: '2024-01-31'
  }).subscription, {
    plan_id: 1,
    duration: 'days',
    start_date: '2024-01-31'
  });
});

test('stores the manually selected end date for a shop subscription', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let subscriptionInsertValues;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (sql.includes('FROM subscription_plans WHERE id')) {
        return [[{
          id: 1,
          plan_name: 'Standard',
          monthly_price: 100,
          quarterly_price: 250,
          half_yearly_price: 450,
          yearly_price: 800,
          free_trial_days: 0
        }], []];
      }
      if (sql.includes('INSERT INTO subscriptions')) {
        subscriptionInsertValues = values;
        return [{ insertId: 20 }, []];
      }
      return [{ affectedRows: 1, insertId: 21 }, []];
    }
  });
  pool.execute = async () => [[], []];
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  await goldShopModule.addSubscription(7, {
    plan_id: 1,
    duration: 'monthly',
    start_date: '2024-01-31',
    end_date: '2024-03-15'
  }, 4);

  assert.equal(subscriptionInsertValues[6], '2024-03-15');
});

test('stores the configured day count, price, and expiry for a day-term subscription', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let subscriptionInsertValues;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (sql.includes('FROM subscription_plans WHERE id')) {
        return [[{
          id: 1,
          plan_name: 'Day Plan',
          duration_days: 15,
          days_price: 75,
          free_trial_days: 0
        }], []];
      }
      if (sql.includes('INSERT INTO subscriptions')) {
        subscriptionInsertValues = values;
        return [{ insertId: 20 }, []];
      }
      return [{ affectedRows: 1, insertId: 21 }, []];
    }
  });
  pool.execute = async () => [[], []];
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  await goldShopModule.addSubscription(7, {
    plan_id: 1,
    duration: 'days',
    start_date: '2024-01-31'
  }, 4);

  assert.equal(subscriptionInsertValues[2], 'days');
  assert.equal(subscriptionInsertValues[3], 15);
  assert.equal(subscriptionInsertValues[4], 75);
  assert.equal(subscriptionInsertValues[5], '2024-01-31');
  assert.equal(subscriptionInsertValues[6], '2024-02-15');
});

test('stores a trial plan as its configured day-term subscription', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let subscriptionInsertValues;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (sql.includes('FROM subscription_plans WHERE id')) {
        return [[{
          id: 1,
          plan_name: 'Trial',
          plan_type: 'trial',
          trial_days: 14,
          trial_amount: 99,
          free_trial_days: 0
        }], []];
      }
      if (sql.includes('INSERT INTO subscriptions')) {
        subscriptionInsertValues = values;
        return [{ insertId: 20 }, []];
      }
      return [{ affectedRows: 1, insertId: 21 }, []];
    }
  });
  pool.execute = async () => [[], []];
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  await goldShopModule.addSubscription(7, {
    plan_id: 1,
    duration: 'days',
    start_date: '2024-01-31'
  }, 4);

  assert.equal(subscriptionInsertValues[2], 'days');
  assert.equal(subscriptionInsertValues[3], 14);
  assert.equal(subscriptionInsertValues[4], 99);
  assert.equal(subscriptionInsertValues[5], '2024-01-31');
  assert.equal(subscriptionInsertValues[6], '2024-02-14');
  assert.equal(subscriptionInsertValues[7], 0);
  assert.equal(subscriptionInsertValues[8], 0);
  assert.equal(subscriptionInsertValues[9], 14);
  assert.equal(subscriptionInsertValues[10], '2024-01-31');
  assert.equal(subscriptionInsertValues[11], '2024-02-13');
  assert.equal(subscriptionInsertValues[12], 'active');
});

test('stores a Super Admin Lifetime subscription with a NULL expiry and no auto-renewal', async (context) => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  let subscriptionInsertValues;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (sql.includes('FROM subscription_plans WHERE id')) {
        return [[{
          id: 2,
          plan_name: 'Lifetime Plan',
          plan_type: 'lifetime',
          lifetime_price: '25000.00',
          free_trial_days: 0
        }], []];
      }
      if (sql.includes('INSERT INTO subscriptions')) {
        subscriptionInsertValues = values;
        return [{ insertId: 20 }, []];
      }
      return [{ affectedRows: 1, insertId: 21 }, []];
    }
  });
  pool.execute = async () => [[], []];
  context.after(() => {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  });

  await goldShopModule.addSubscription(7, {
    plan_id: 2,
    duration: 'lifetime',
    start_date: '2024-01-31'
  }, 4);

  assert.equal(subscriptionInsertValues[2], 'lifetime');
  assert.equal(subscriptionInsertValues[4], 25000);
  assert.equal(subscriptionInsertValues[6], null);
  assert.equal(subscriptionInsertValues[7], 1);
  assert.equal(subscriptionInsertValues[8], 0);
});

test('allows an optional transaction reference and requires a supported method for manual payment confirmation', () => {
  assert.deepEqual(validatePaymentConfirmation({
    transactionId: '  UPI-REF-2048  ',
    paymentMethod: 'upi',
    verificationRemarks: '  Checked with bank statement  '
  }), {
    confirmation: {
      transactionId: 'UPI-REF-2048',
      paymentMethod: 'UPI',
      verificationRemarks: 'Checked with bank statement'
    }
  });
  assert.equal(validatePaymentConfirmation({
    transactionId: 'UPI-REF-2048',
    paymentMethod: 'upi'
  }).confirmation.verificationRemarks, null);
  assert.deepEqual(validatePaymentConfirmation({ transactionId: '', paymentMethod: 'upi' }), {
    confirmation: { transactionId: null, paymentMethod: 'UPI', verificationRemarks: null }
  });
  assert.equal(validatePaymentConfirmation({ transactionId: 'x'.repeat(121), paymentMethod: 'upi' }).error,
    'Transaction/reference ID must be 120 characters or fewer');
  assert.equal(validatePaymentConfirmation({ transactionId: 'REF-1', paymentMethod: 'unknown' }).error,
    'Select a valid payment method');
  for (const paymentMethod of ['bank_transfer', 'card', 'other']) {
    assert.equal(validatePaymentConfirmation({ transactionId: 'REF-1', paymentMethod }).error,
      'Select a valid payment method');
  }
  assert.ok(validatePaymentConfirmation({
    transactionId: 'REF-1',
    paymentMethod: 'upi',
    verificationRemarks: 'x'.repeat(1001)
  }).error);
  assert.ok(validatePaymentConfirmation({ transactionId: `REF${'\n'}1`, paymentMethod: 'cash' }).error);
});

test('records payment verification metadata transactionally', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const connectionQueries = [];
  let committed = false;
  let rolledBack = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (sql, values = []) => {
      connectionQueries.push({ sql: String(sql), values });
      if (sql.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (sql.includes('AS is_unexpired')) {
        return [[{ id: 20, payment_status: 'pending', is_unexpired: 1 }], []];
      }
      if (sql.includes('SELECT id, subscription_id, payment_status, amount FROM payments')) {
        return [[{ id: 55, subscription_id: 20, payment_status: 'pending', amount: '1500.00' }], []];
      }
      return [{ affectedRows: 1 }, []];
    }
  });
  pool.execute = async (sql) => {
    if (String(sql).includes('SELECT gs.*')) {
      return [[{
        id: 7,
        current_subscription_id: 20,
        payment_status: 'paid',
        database_date: '2026-11-25'
      }], []];
    }
    return [[], []];
  };

  try {
    const shop = await confirmGoldShopPayment(7, 55, {
      transactionId: 'UPI-VERIFIED-1',
      paymentMethod: 'UPI',
      verificationRemarks: 'Matched against bank statement'
    }, 3);

    const paymentUpdate = connectionQueries.find(({ sql }) => sql.includes('UPDATE payments'));
    assert.ok(paymentUpdate);
    assert.match(paymentUpdate.sql, /verified_by = \?, verified_at = CURRENT_TIMESTAMP, verification_remarks = \?/);
    assert.deepEqual(paymentUpdate.values, [
      'UPI-VERIFIED-1', 'UPI', 3, 3, 'Matched against bank statement', 55
    ]);
    assert.ok(connectionQueries.some(({ sql }) => sql.includes("SET payment_status = 'paid'")));
    assert.ok(committed);
    assert.equal(rolledBack, false);
    assert.equal(shop.id, 7);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('rejects repeated or duplicate payment verification without updating the subscription', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const updates = [];
  let rolledBack = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (sql) => {
      const query = String(sql);
      if (query.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (query.includes('AS is_unexpired')) {
        return [[{ id: 20, payment_status: 'paid', is_unexpired: 1 }], []];
      }
      if (query.includes('SELECT id, subscription_id, payment_status, amount FROM payments')) {
        return [[{ id: 55, subscription_id: 20, payment_status: 'paid', amount: '1500.00' }], []];
      }
      if (query.includes('UPDATE payments') || query.includes('UPDATE subscriptions')) updates.push(query);
      return [{ affectedRows: 1 }, []];
    }
  });
  pool.execute = async () => [[], []];

  try {
    await assert.rejects(
      confirmGoldShopPayment(7, 55, {
        transactionId: 'UPI-VERIFIED-1',
        paymentMethod: 'UPI'
      }, 3),
      (error) => error.status === 409
    );
    assert.equal(rolledBack, true);
    assert.deepEqual(updates, []);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('rolls back payment verification when the transaction reference is already used', async () => {
  const originalGetConnection = pool.getConnection;
  const connectionQueries = [];
  let rolledBack = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => { rolledBack = true; },
    release: () => {},
    execute: async (sql) => {
      const query = String(sql);
      connectionQueries.push(query);
      if (query.includes('SELECT id FROM gold_shops')) return [[{ id: 7 }], []];
      if (query.includes('AS is_unexpired')) {
        return [[{ id: 20, payment_status: 'pending', is_unexpired: 1 }], []];
      }
      if (query.includes('SELECT id, subscription_id, payment_status, amount FROM payments')) {
        return [[{ id: 55, subscription_id: 20, payment_status: 'pending', amount: '1500.00' }], []];
      }
      if (query.includes('UPDATE payments')) {
        const duplicateError = new Error('Duplicate transaction reference');
        duplicateError.code = 'ER_DUP_ENTRY';
        throw duplicateError;
      }
      return [{ affectedRows: 1 }, []];
    }
  });

  try {
    await assert.rejects(
      confirmGoldShopPayment(7, 55, {
        transactionId: 'ALREADY-USED',
        paymentMethod: 'UPI'
      }, 3),
      (error) => error.status === 409 && /already been recorded/.test(error.message)
    );
    assert.equal(rolledBack, true);
    assert.equal(connectionQueries.some((sql) => sql.includes('UPDATE subscriptions')), false);
  } finally {
    pool.getConnection = originalGetConnection;
  }
});

test('creates the shop admin user only after approval and preserves the submitted password', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const state = {
    pendingCredentials: null,
    user: null,
    shop: {
      id: 7,
      email: 'owner@example.com',
      mobile: '9876543210',
      owner_name: 'Shop Owner',
      owner_user_id: null,
      approval_status: 'pending'
    }
  };
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }], []];
      if (sql.includes('SELECT id FROM gold_shops WHERE aadhaar_number')) return [[], []];
      if (sql.includes('RELEASE_LOCK')) return [[{ released: 1 }], []];
      if (sql.includes('SELECT * FROM gold_shops')) return [[state.shop], []];
      if (sql.includes('SELECT user_id FROM users WHERE email = ?')) return [[], []];
      if (sql.includes('SELECT gold_shop_id FROM gold_shop_pending_credentials')) return [[], []];
      if (sql.includes('INSERT INTO gold_shops')) {
        state.shop.created_by = values[16];
        state.shop.updated_by = values[17];
        return [{ insertId: state.shop.id }, []];
      }
      if (sql.includes('UPDATE gold_shops SET shop_code')) return [{ affectedRows: 1 }, []];
      if (sql.includes('INSERT INTO gold_shop_pending_credentials')) {
        state.pendingCredentials = { username: values[1], password_hash: values[2] };
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM subscription_plans WHERE id')) {
        return [[{
          id: 1,
          plan_name: 'Basic',
          monthly_price: 500,
          quarterly_price: 1500,
          half_yearly_price: 3000,
          yearly_price: 6000
        }], []];
      }
      if (sql.includes('INSERT INTO subscriptions')) return [{ insertId: 12 }, []];
      if (sql.includes('SELECT username, password_hash FROM gold_shop_pending_credentials')) {
        return [[state.pendingCredentials], []];
      }
      if (sql.includes('SELECT user_id FROM users WHERE email = ? OR phone = ? OR username = ?')) return [[], []];
      if (sql.includes('INSERT INTO users')) {
        state.user = {
          user_id: values[0],
          username: values[1],
          email: values[3],
          gold_shop_id: values[5],
          password_hash: values[6],
          role: 'admin',
          status: 'active'
        };
        return [{ insertId: 50 }, []];
      }
      if (sql.includes("SET approval_status='approved'")) {
        state.shop.owner_user_id = values[0];
        state.shop.updated_by = values[1];
        state.shop.approval_status = 'approved';
        state.shop.approved_at = new Date();
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('DELETE FROM gold_shop_pending_credentials')) {
        state.pendingCredentials = null;
        return [{ affectedRows: 1 }, []];
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async (sql) => {
    if (sql.includes('FROM gold_shops gs')) return [[state.shop], []];
    return [[], []];
  };

  try {
    await createGoldShop({
      shop_name: 'Gold House',
      owner_name: state.shop.owner_name,
      mobile: state.shop.mobile,
      email: state.shop.email,
      aadhaar_number: '123456789012',
      address: '12 Main Street',
      city: 'Chennai',
      district: 'Chennai',
      state: 'Tamil Nadu',
      max_branches: 1,
      max_staff: 1,
      credentials: { username: 'shop.owner', password: 'secure-password' },
      subscription: { plan_id: 1, duration: 'monthly', start_date: '2026-01-01' }
    }, 3, [], 'admin-user-uuid');

    assert.equal(state.user, null);
    assert.equal(state.pendingCredentials.username, 'shop.owner');
    assert.equal(state.shop.created_by, 'admin-user-uuid');
    assert.equal(state.shop.updated_by, 'admin-user-uuid');
    assert.equal(await bcrypt.compare('secure-password', state.pendingCredentials.password_hash), true);

    await approveGoldShop(state.shop.id, 3, 'admin-user-uuid');

    assert.equal(state.user.username, 'shop.owner');
    assert.equal(state.user.email, state.shop.email);
    assert.equal(state.user.gold_shop_id, state.shop.id);
    assert.equal(state.shop.owner_user_id, state.user.user_id);
    assert.match(state.user.user_id, /^[0-9a-f]{8}-[0-9a-f-]{27}$/i);
    assert.equal(state.user.role, 'admin');
    assert.equal(state.user.status, 'active');
    assert.equal(await bcrypt.compare('secure-password', state.user.password_hash), true);
    assert.equal(state.pendingCredentials, null);
    assert.equal(state.shop.approval_status, 'approved');
    assert.equal(state.shop.updated_by, 'admin-user-uuid');
    await assert.rejects(approveGoldShop(state.shop.id, 3), /already been approved/);
    assert.equal(state.user.gold_shop_id, state.shop.id);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('approves an existing shop account by user_id and links its gold_shop_id', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const ownerUserId = 'c0dd8c2c-33b9-4a2f-93f6-50cd674ab3de';
  const state = {
    shop: {
      id: 11,
      email: 'owner@example.com',
      owner_name: 'Shop Owner',
      owner_user_id: ownerUserId,
      approval_status: 'pending'
    },
    linkedShopId: null
  };
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('SELECT * FROM gold_shops')) return [[state.shop], []];
      if (sql.includes('SELECT user_id FROM users WHERE user_id = ?')) {
        assert.deepEqual(values, [ownerUserId]);
        return [[{ user_id: ownerUserId }], []];
      }
      if (sql.includes("SET role='admin', status='active', gold_shop_id=?")) {
        state.linkedShopId = values[0];
        assert.equal(values[1], 'admin-user-uuid');
        assert.equal(values[2], ownerUserId);
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes("SET approval_status='approved'")) {
        state.shop.approval_status = 'approved';
        return [{ affectedRows: 1 }, []];
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async (sql) => (sql.includes('FROM gold_shops gs') ? [[state.shop], []] : [[], []]);

  try {
    await approveGoldShop(state.shop.id, 3, 'admin-user-uuid');
    assert.equal(state.linkedShopId, state.shop.id);
    assert.equal(state.shop.approval_status, 'approved');
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('rejecting a pending shop removes credentials without creating a user', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const state = {
    pendingCredentials: { username: 'shop.owner', password_hash: 'bcrypt-hash' },
    user: null,
    shop: { id: 8, approval_status: 'pending', status: 'pending' }
  };
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      if (sql.includes('SELECT id, approval_status FROM gold_shops')) return [[state.shop], []];
      if (sql.includes("SET approval_status = 'rejected'")) {
        state.shop.approval_status = 'rejected';
        state.shop.status = 'inactive';
        state.shop.updated_by = values[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('DELETE FROM gold_shop_pending_credentials')) {
        state.pendingCredentials = null;
      }
      return [{ affectedRows: 1 }, []];
    }
  };
  pool.getConnection = async () => connection;
  pool.execute = async () => [[], []];

  try {
    await rejectGoldShop(state.shop.id, 3, 'admin-user-uuid');
    assert.equal(state.shop.approval_status, 'rejected');
    assert.equal(state.shop.status, 'inactive');
    assert.equal(state.shop.updated_by, 'admin-user-uuid');
    assert.equal(state.pendingCredentials, null);
    assert.equal(state.user, null);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});
