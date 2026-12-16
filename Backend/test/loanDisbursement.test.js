const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { createLoan } = require('../src/modules/loanModule');

function fakeConnection({
  balance = '100.00',
  failOnFundInsert = false,
  replayLoanId = null,
  activeLoan = null,
  existingManualBill = false,
  loanSequences = new Map(),
  goldShopId = 1
} = {}) {
  const state = {
    committed: false,
    rolledBack: false,
    released: false,
    fundInserts: [],
    loanNumbers: [],
    loanInsertParams: null,
    statements: []
  };
  let ownerUserId;
  const loan = {
    id: replayLoanId || 25,
    loan_number: 'GL-20261020-000025',
    principal_amount: '50.00'
  };
  const connection = {
    async beginTransaction() {},
    async commit() { state.committed = true; },
    async rollback() { state.rolledBack = true; },
    release() { state.released = true; },
    async query(sql) {
      state.statements.push(sql);
      if (sql.includes('CURRENT_TIMESTAMP()')) return [[{ transaction_date: '2026-10-20 10:00:00' }]];
      throw new Error(`Unexpected query: ${sql}`);
    },
    async execute(sql, params = []) {
      state.statements.push(sql);
      if (sql.includes('FROM loan_customers WHERE id = ?')) {
        return [[{ id: Number(params[0]), full_name: 'Test Customer', canonical_id: Number(params[0]) }]];
      }
      if (sql.includes('FROM gold_shops WHERE id = ?')) return [[{ id: Number(params[0]) }]];
      if (sql.includes('FROM loans') && sql.includes('manual_bill_no = ?')) {
        return [existingManualBill ? [{ id: 99 }] : []];
      }
      if (sql.includes('FROM customer_shops WHERE customer_id = ?')) return [[{ customer_id: params[0] }]];
      if (sql.includes('FROM interest_types WHERE type_key = ?')) return [[{ enabled: 1 }]];
      if (sql.includes('FROM users WHERE user_id = ?')) {
        ownerUserId = params[0];
        return [[{ user_id: params[0], gold_shop_id: goldShopId }]];
      }
      if (sql.includes('SELECT gold_shop.shop_name')) return [[{ shop_name: 'Sri Gold' }]];
      if (sql.includes('admin_code_settings')) return [[]];
      if (sql.startsWith('INSERT IGNORE INTO admin_code_sequences')) return [{ affectedRows: 1 }];
      if (sql.includes('SELECT next_number FROM admin_code_sequences')) {
        return [[{ next_number: loanSequences.get(ownerUserId) || 0 }]];
      }
      if (sql.startsWith('UPDATE admin_code_sequences')) {
        loanSequences.set(params[1], Number(params[0]));
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('AS balance')) return [[{ balance }]];
      if (sql.includes('FROM funds') && sql.includes('idempotency_key = ?')) {
        return [replayLoanId ? [{ related_reference: String(replayLoanId) }] : []];
      }
      if (sql.includes('FROM loans existing_loan')) {
        return [activeLoan ? [activeLoan] : []];
      }
      if (sql.includes('REGEXP') && sql.includes('loan_number')) {
        return [[{ max_number: loanSequences.get(params[0]) || 0 }]];
      }
      if (sql.startsWith('INSERT INTO loans')) {
        state.loanInsertParams = params;
        return [{ insertId: loan.id }];
      }
      if (sql.startsWith('UPDATE loans SET loan_number')) {
        state.loanNumbers.push(params[0]);
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO funds')) {
        if (failOnFundInsert) throw new Error('Simulated fund ledger failure');
        state.fundInserts.push({ sql, params });
        return [{ insertId: state.fundInserts.length }];
      }
      if (sql.includes('FROM loans l JOIN loan_customers c')) return [[loan]];
      throw new Error(`Unexpected statement: ${sql}`);
    }
  };
  return { connection, state };
}

function createConcurrentPool(shared) {
  return {
    async getConnection() {
      const local = { fundEntries: [], loan: null, unlock: null };
      return {
        async beginTransaction() {},
        async commit() {
          shared.balance -= local.fundEntries.reduce((sum, entry) => sum + entry.amount, 0);
          shared.fundEntries.push(...local.fundEntries);
          if (local.loan) {
            shared.loans.set(local.loan.id, local.loan);
            if (local.codeSequence != null) {
              shared.loanSequences.set(local.ownerUserId, local.codeSequence);
            }
          }
          local.unlock?.();
        },
        async rollback() { local.unlock?.(); },
        release() {},
        async query(sql) {
          if (sql.includes('CURRENT_TIMESTAMP()')) return [[{ transaction_date: '2026-10-20 10:00:00' }]];
          throw new Error(`Unexpected query: ${sql}`);
        },
        async execute(sql, params = []) {
          if (sql.includes('FROM loan_customers WHERE id = ?')) {
            return [[{ id: Number(params[0]), full_name: 'Test Customer', canonical_id: Number(params[0]) }]];
          }
          if (sql.includes('FROM customer_shops WHERE customer_id = ?')) return [[{ customer_id: params[0] }]];
          if (sql.includes('FROM interest_types WHERE type_key = ?')) return [[{ enabled: 1 }]];
          if (sql.includes('FROM users WHERE user_id = ? AND role =')) {
            local.ownerUserId = params[0];
            const previous = shared.adminLock;
            shared.adminLock = new Promise((resolve) => { local.unlock = resolve; });
            await previous;
            return [[{ user_id: params[0] }]];
          }
          if (sql.includes('FROM users WHERE user_id = ?')) {
            return [[{ user_id: params[0], gold_shop_id: 1 }]];
          }
          if (sql.includes('SELECT gold_shop.shop_name')) return [[{ shop_name: 'Sri Gold' }]];
          if (sql.includes('admin_code_settings')) return [[]];
          if (sql.startsWith('INSERT IGNORE INTO admin_code_sequences')) return [{ affectedRows: 1 }];
          if (sql.includes('SELECT next_number FROM admin_code_sequences')) {
            return [[{ next_number: shared.loanSequences.get(params[0]) || 0 }]];
          }
          if (sql.startsWith('UPDATE admin_code_sequences')) {
            local.codeSequence = Number(params[0]);
            return [{ affectedRows: 1 }];
          }
          if (sql.includes('AS balance')) return [[{ balance: shared.balance.toFixed(2) }]];
          if (sql.includes('FROM funds') && sql.includes('idempotency_key = ?')) {
            const transaction = shared.fundEntries.find((entry) => entry.idempotency_key === params[1]);
            return [transaction ? [{ related_reference: transaction.related_reference }] : []];
          }
          if (sql.includes('FROM loans existing_loan')) {
            const existingLoan = [...shared.loans.values()].find((loan) => (
              String(loan.customer_id) === String(params[0])
            ));
            return [existingLoan ? [existingLoan] : []];
          }
          if (sql.includes('REGEXP') && sql.includes('loan_number')) return [[{ max_number: 0 }]];
          if (sql.startsWith('INSERT INTO loans')) {
            local.loan = {
              id: ++shared.nextLoanId,
              customer_id: params[2],
              loan_number: '',
              principal_amount: params[0],
              loan_status: 'Active'
            };
            return [{ insertId: local.loan.id }];
          }
          if (sql.startsWith('UPDATE loans SET loan_number')) {
            local.loan.loan_number = params[0];
            return [{ affectedRows: 1 }];
          }
          if (sql.startsWith('INSERT INTO funds')) {
            local.fundEntries.push({
              amount: Number(params[4]),
              related_reference: params[8],
              idempotency_key: params[9]
            });
            return [{ insertId: local.fundEntries.length }];
          }
          if (sql.includes('FROM loans l JOIN loan_customers c')) {
            const loanId = Number(params[0]);
            return [[local.loan?.id === loanId ? local.loan : shared.loans.get(loanId)].filter(Boolean)];
          }
          throw new Error(`Unexpected statement: ${sql}`);
        }
      };
    }
  };
}

function loanDetails(principalAmount = '50.00') {
  return {
    customer_id: '1',
    interest_type: 'simple',
    loan_date: '2026-10-20',
    principal_amount: principalAmount,
    created_by: 'admin-user-uuid',
    updated_by: 'admin-user-uuid'
  };
}

test('records the loan disbursement as one owner-scoped fund debit', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection();
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-1',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  assert.equal(state.fundInserts.length, 1);
  assert.match(state.fundInserts[0].sql, /INSERT INTO funds/);
  assert.deepEqual(state.fundInserts[0].params.slice(0, 3), [
    'admin-user-uuid', 'admin-user-uuid', 'DEBIT'
  ]);
  assert.equal(state.fundInserts[0].params[4], '50.00');
  assert.equal(state.fundInserts[0].params[7], 'Admin One');
  assert.equal(state.fundInserts[0].params[9], 'loan-disbursement:loan-request-1');
  assert.equal(state.loanInsertParams[6], 'admin-user-uuid');
  assert.equal(state.loanInsertParams[7], 'admin-user-uuid');
  assert.equal(state.loanInsertParams[8], 1);
  assert.equal(state.loanNumbers[0], 'SR-LOAN-001');
  assert.equal(state.committed, true);
});

test('persists the manual bill number with the loan record', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection();
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await createLoan({
    ...loanDetails(),
    manual_bill_no: 'MB-2026-001'
  }, {
    idempotencyKey: 'loan-manual-bill',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  const insertStatement = state.statements.find((statement) => statement.startsWith('INSERT INTO loans'));
  const columns = insertStatement.match(/^INSERT INTO loans \(([^)]+)\)/)[1].split(', ');
  const manualBillIndex = columns.indexOf('`manual_bill_no`');

  assert.notEqual(manualBillIndex, -1);
  assert.equal(state.loanInsertParams[manualBillIndex], 'MB-2026-001');
});

test('rejects a manual bill number already used in the same shop', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({ existingManualBill: true });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await assert.rejects(
    createLoan({ ...loanDetails(), manual_bill_no: 'MB-2026-001' }, {
      idempotencyKey: 'duplicate-manual-bill',
      fundCreatedByUserId: 'admin-user-uuid'
    }),
    { code: 'DUPLICATE_MANUAL_BILL_NO' }
  );

  assert.equal(state.loanInsertParams, null);
  assert.equal(state.rolledBack, true);
});

test('stores simple-interest maturity amount in fixed_interest_amount at loan creation', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({ balance: '50000.00' });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await createLoan({
    ...loanDetails('33000.00'),
    interest_type: 'simple',
    interest_rate: '3.0000',
    interest_frequency: 'monthly',
    fixed_interest_amount: null,
    loan_date: '2026-12-01',
    interest_calculation_start_date: '2026-12-01',
    maturity_date: '2027-11-01',
    grace_period_days: 0,
    interest_free_days: 0,
    minimum_interest_amount: null,
    maximum_interest_amount: null
  }, {
    idempotencyKey: 'loan-interest-snapshot',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  const insert = state.statements.find((sql) => sql.startsWith('INSERT INTO loans'));
  const columns = insert.slice(insert.indexOf('(') + 1, insert.indexOf(')'))
    .split(',')
    .map((column) => column.replaceAll('`', '').trim());
  assert.equal(state.loanInsertParams[columns.indexOf('fixed_interest_amount')], '10890.00');
});

test('stores an independent gold shop ID on loans created by Shops A-D', async (context) => {
  const originalGetConnection = pool.getConnection;
  const states = [];
  pool.getConnection = async () => {
    const shopId = states.length + 1;
    const { connection, state } = fakeConnection({ goldShopId: shopId });
    states.push(state);
    return connection;
  };
  context.after(() => { pool.getConnection = originalGetConnection; });

  for (const [index, shopId] of ['admin-a', 'admin-b', 'admin-c', 'admin-d'].entries()) {
    await createLoan({
      ...loanDetails(),
      created_by: shopId,
      updated_by: shopId
    }, {
      idempotencyKey: `shop-${shopId}`,
      fundCreatedByUserId: shopId,
      fundAdminName: `Shop ${String.fromCharCode(65 + index)}`
    });
  }

  assert.deepEqual(states.map((state) => state.loanInsertParams[2]), [1, 1, 1, 1]);
  assert.deepEqual(states.map((state) => state.loanInsertParams[8]), [1, 2, 3, 4]);
  assert.deepEqual(states.map((state) => state.loanNumbers[0]), [
    'SR-LOAN-001',
    'SR-LOAN-001',
    'SR-LOAN-001',
    'SR-LOAN-001'
  ]);
});

test('numbers loans independently for each admin', async (context) => {
  const originalGetConnection = pool.getConnection;
  const loanSequences = new Map();
  const { connection, state } = fakeConnection({ loanSequences });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await createLoan(loanDetails(), {
    idempotencyKey: 'loan-sequence-admin-one-1',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });
  await createLoan({
    ...loanDetails(),
    created_by: 'other-admin-uuid',
    updated_by: 'other-admin-uuid'
  }, {
    idempotencyKey: 'loan-sequence-admin-two-1',
    fundCreatedByUserId: 'other-admin-uuid',
    fundAdminName: 'Admin Two'
  });
  await createLoan(loanDetails(), {
    idempotencyKey: 'loan-sequence-admin-one-2',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  assert.deepEqual(state.loanNumbers, [
    'SR-LOAN-001',
    'SR-LOAN-001',
    'SR-LOAN-002'
  ]);
});

test('rolls back a loan when its disbursement exceeds the admin balance', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({ balance: '49.99' });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await assert.rejects(createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-2',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  }), { code: 'INSUFFICIENT_FUNDS', available_balance: '49.99' });

  assert.equal(state.fundInserts.length, 0);
  assert.equal(state.committed, false);
  assert.equal(state.rolledBack, true);
  assert.equal(state.released, true);
});

test('rejects a second loan until the customer loan is completed', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({
    activeLoan: { id: 24, loan_number: 'GL-20261001-000024', loan_status: 'Active' }
  });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await assert.rejects(createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-active-customer',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  }), {
    code: 'CUSTOMER_HAS_UNFINISHED_LOAN',
    message: /Complete and release it/
  });

  assert.equal(state.loanInsertParams, null);
  assert.equal(state.fundInserts.length, 0);
  assert.equal(state.rolledBack, true);
  assert.ok(state.statements.some((sql) => sql.includes(
    'COALESCE(existing_customer.canonical_customer_id, existing_customer.id) = ?'
  )));
});

test('allows an admin-confirmed second loan for a customer with an unfinished loan', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({
    activeLoan: { id: 24, loan_number: 'GL-20261001-000024', loan_status: 'Active' }
  });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  const result = await createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-confirmed-active-customer',
    allowExistingUnfinishedLoan: true,
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  assert.equal(result.id, 25);
  assert.ok(state.loanInsertParams);
  assert.equal(state.fundInserts.length, 1);
  assert.equal(state.committed, true);
  assert.equal(state.rolledBack, false);
});

test('allows a customer with completed loan history to receive a new loan', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({
    activeLoan: { id: 24, loan_number: 'GL-20261001-000024', loan_status: 'Completed' }
  });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  const result = await createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-completed-customer',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  assert.equal(result.id, 25);
  assert.ok(state.loanInsertParams);
  assert.equal(state.fundInserts.length, 1);
  assert.equal(state.committed, true);
  assert.equal(state.rolledBack, false);
});

test('rolls back loan creation if the fund ledger write fails', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({ failOnFundInsert: true });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  await assert.rejects(createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-3',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  }), /Simulated fund ledger failure/);

  assert.equal(state.committed, false);
  assert.equal(state.rolledBack, true);
  assert.equal(state.released, true);
});

test('returns the original loan for a repeated disbursement key', async (context) => {
  const originalGetConnection = pool.getConnection;
  const { connection, state } = fakeConnection({
    replayLoanId: 25,
    activeLoan: { id: 25, loan_number: 'GL-20261020-000025', loan_status: 'Active' }
  });
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  const result = await createLoan(loanDetails(), {
    idempotencyKey: 'loan-request-4',
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  });

  assert.equal(result.id, 25);
  assert.equal(state.fundInserts.length, 0);
  assert.equal(state.committed, true);
});

test('serializes concurrent loans so they cannot spend the same admin balance', async (context) => {
  const originalGetConnection = pool.getConnection;
  const shared = {
    adminLock: Promise.resolve(),
    balance: 100,
    fundEntries: [],
    loans: new Map(),
    loanSequences: new Map(),
    nextLoanId: 0
  };
  pool.getConnection = createConcurrentPool(shared).getConnection;
  context.after(() => { pool.getConnection = originalGetConnection; });
  const options = {
    fundCreatedByUserId: 'admin-user-uuid',
    fundAdminName: 'Admin One'
  };

  const results = await Promise.allSettled([
    createLoan({ ...loanDetails('60.00'), customer_id: '1' }, { ...options, idempotencyKey: 'loan-request-5a' }),
    createLoan({ ...loanDetails('60.00'), customer_id: '2' }, { ...options, idempotencyKey: 'loan-request-5b' })
  ]);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.code === 'INSUFFICIENT_FUNDS').length, 1);
  assert.equal(shared.balance, 40);
  assert.equal(shared.loans.size, 1);
  assert.equal(shared.fundEntries.reduce((sum, entry) => sum + entry.amount, 0), 60);
});
