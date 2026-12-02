const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  canAccessLoanGoldImage,
  deleteLoan,
  getLoanById,
  listGoldReleaseEligible,
  listLoans,
  listLoansForCustomer,
  recordLoanReviewAction,
  releaseGold,
  renewLoan,
  updateLoan
} = require('../src/modules/loanModule');

test('filters loan lists and release queues by shop', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    return [[]];
  };
  context.after(() => { pool.execute = originalExecute; });

  await listLoans({}, 'admin-user-uuid');
  await listGoldReleaseEligible('admin-user-uuid');

  assert.equal(statements.length, 2);
  for (const statement of statements) {
    assert.match(statement.sql, /l\.gold_shop_id = \?/);
    assert.deepEqual(statement.values, ['admin-user-uuid']);
  }
});

test('leaves loan visibility unrestricted when no admin owner is requested', async (context) => {
  const originalExecute = pool.execute;
  let statement;
  pool.execute = async (sql, values) => {
    statement = { sql, values };
    return [[]];
  };
  context.after(() => { pool.execute = originalExecute; });

  await listLoans({});

  assert.doesNotMatch(statement.sql, /l\.gold_shop_id = \?/);
  assert.deepEqual(statement.values, []);
});

test('includes zero-balance loans with a null release status in the release queue', async (context) => {
  const originalExecute = pool.execute;
  let statement;
  pool.execute = async (sql, values) => {
    statement = { sql, values };
    return [[{ id: 42, outstanding_principal: '0.00', release_status: null }]];
  };
  context.after(() => { pool.execute = originalExecute; });

  const loans = await listGoldReleaseEligible('admin-user-uuid');

  assert.equal(loans.length, 1);
  assert.match(statement.sql, /COALESCE\(l\.outstanding_principal, l\.principal_amount\) = 0/);
  assert.match(statement.sql, /COALESCE\(l\.release_status, 'Not Ready'\) <> 'Released'/);
  assert.deepEqual(statement.values, ['admin-user-uuid']);
});

test('includes maturity interest for renewal-list loans', async (context) => {
  const originalExecute = pool.execute;
  pool.execute = async () => [[{
    id: 42,
    principal_amount: '100000.00',
    interest_type: 'simple',
    interest_rate: '3.0000',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2025-01-01',
    maturity_date: '2025-02-01',
    grace_period_days: 0,
    interest_free_days: 0
  }]];
  context.after(() => { pool.execute = originalExecute; });

  const loans = await listLoans({});

  assert.equal(loans[0].maturity_interest_amount, 3000);
});

test('returns complete customer loan records within the requested shop', async (context) => {
  const originalExecute = pool.execute;
  let statement;
  pool.execute = async (sql, values) => {
    statement = { sql, values };
    return [[{ id: 42, gross_weight: '10.000', gold_valuation: '50000.00', paid_amount: '1250.00' }]];
  };
  context.after(() => { pool.execute = originalExecute; });

  const loans = await listLoansForCustomer(7, 'admin-user-uuid');

  assert.equal(loans[0].gross_weight, '10.000');
  assert.equal(loans[0].gold_valuation, '50000.00');
  assert.equal(loans[0].paid_amount, '1250.00');
  assert.match(statement.sql, /SELECT l\.\*, COALESCE\(payments\.paid_amount, 0\) AS paid_amount/);
  assert.match(statement.sql, /SUM\(payment_amount\) AS paid_amount/);
  assert.match(statement.sql, /payments\.loan_id = l\.id/);
  assert.match(statement.sql, /l\.gold_shop_id = \?/);
  assert.deepEqual(statement.values, [7, 'admin-user-uuid']);
});

test('scopes direct loan and gold-image lookups to the requesting admin', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    return [[]];
  };
  context.after(() => { pool.execute = originalExecute; });

  assert.equal(await getLoanById(42, 'admin-user-uuid'), null);
  assert.equal(
    await canAccessLoanGoldImage('/api/loans/gold-images/example.jpg', 'admin-user-uuid'),
    false
  );

  assert.equal(statements.length, 2);
  for (const statement of statements) {
    assert.match(statement.sql, /l\.gold_shop_id = \?/);
    assert.equal(statement.values[statement.values.length - 1], 'admin-user-uuid');
  }
});

test('rejects loan mutations for loans owned by another admin', async (context) => {
  const originalGetConnection = pool.getConnection;
  const lockStatements = [];
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      lockStatements.push({ sql, values });
      return [[]];
    }
  });
  context.after(() => { pool.getConnection = originalGetConnection; });

  const ownerUserId = 'admin-user-uuid';
  const attempts = [
    () => renewLoan(42, 100, 7, { created_by_user_id: ownerUserId }, ownerUserId),
    () => recordLoanReviewAction(42, 'notice_sent', {}, 7, ownerUserId),
    () => releaseGold(42, 'Recipient', '', '/release.pdf', 7, ownerUserId)
  ];

  for (const attempt of attempts) {
    await assert.rejects(attempt(), { code: 'LOAN_NOT_FOUND' });
  }

  assert.equal(lockStatements.length, 3);
  for (const statement of lockStatements) {
    assert.match(statement.sql, /l\.gold_shop_id = \?/);
    assert.deepEqual(statement.values, [42, ownerUserId]);
  }
});

test('applies owner scope atomically to loan updates and deletes', async (context) => {
  const originalExecute = pool.execute;
  const statements = [];
  let loanReads = 0;
  pool.execute = async (sql, values) => {
    statements.push({ sql, values });
    if (sql.startsWith('SELECT l.*')) {
      loanReads += 1;
      return [[{ id: 42, principal_amount: '50.00', outstanding_principal: '50.00' }]];
    }
    if (sql.startsWith('UPDATE loans l')) return [{ affectedRows: 1 }];
    if (sql.startsWith('DELETE l FROM loans')) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected statement: ${sql}`);
  };
  context.after(() => { pool.execute = originalExecute; });

  const ownerUserId = 'admin-user-uuid';
  await updateLoan(42, {
    principal_amount: '60.00',
    updated_by: ownerUserId
  }, ownerUserId);
  assert.equal(await deleteLoan(42, ownerUserId), true);

  const updateStatement = statements.find((statement) => statement.sql.startsWith('UPDATE loans l'));
  const deleteStatement = statements.find((statement) => statement.sql.startsWith('DELETE l FROM loans'));
  assert.match(updateStatement.sql, /l\.gold_shop_id = \?/);
  assert.match(updateStatement.sql, /l\.`updated_by` = \?/);
  assert.ok(updateStatement.values.includes(ownerUserId));
  assert.equal(updateStatement.values.at(-1), ownerUserId);
  assert.match(deleteStatement.sql, /l\.gold_shop_id = \?/);
  assert.deepEqual(deleteStatement.values, [42, ownerUserId]);
  assert.equal(loanReads, 2);
});
