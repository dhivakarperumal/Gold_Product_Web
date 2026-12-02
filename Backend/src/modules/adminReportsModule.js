const { pool } = require('../config/db');
const { makeRenewalPreview } = require('./loanModule');

const PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Other']);
const LOAN_STATUSES = new Set(['Active', 'Pending', 'Inactive', 'Suspended', 'Completed', 'Overdue']);
const DEALER_STATUSES = new Set(['Active', 'Inactive', 'On Hold']);
const REPORT_TYPES = new Set(['all', 'active', 'pending', 'overdue', 'billing', 'completed', 'dealer']);
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function parseReportFilters(query, role) {
  const type = query.type || 'all';
  if (!REPORT_TYPES.has(type)) return { error: 'Select a valid report type' };

  const startDate = query.startDate || '';
  const endDate = query.endDate || '';
  if ((startDate && !isValidDate(startDate)) || (endDate && !isValidDate(endDate))) {
    return { error: 'Enter valid start and end dates' };
  }
  if (startDate && endDate && startDate > endDate) {
    return { error: 'Start date must be on or before end date' };
  }

  const search = query.search == null ? '' : String(query.search).trim();
  if (search.length > 100) return { error: 'Search must be 100 characters or fewer' };

  const status = query.status == null ? '' : String(query.status);
  const allowedStatuses = type === 'billing'
    ? new Set(['Paid', 'Partial', 'Pending'])
    : type === 'dealer' ? DEALER_STATUSES : LOAN_STATUSES;
  if (status && !allowedStatuses.has(status)) {
    return { error: 'Select a valid status' };
  }
  const paymentMethod = query.paymentMethod == null ? '' : String(query.paymentMethod);
  if (paymentMethod && (type !== 'billing' || !PAYMENT_METHODS.has(paymentMethod))) {
    return { error: 'Select a valid payment method' };
  }

  const page = query.page == null ? 1 : Number(query.page);
  const pageSize = query.pageSize == null ? DEFAULT_PAGE_SIZE : Number(query.pageSize);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) {
    return { error: 'Page must be a positive whole number' };
  }
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    return { error: `Page size must be between 1 and ${MAX_PAGE_SIZE}` };
  }

  let shopId = null;
  if (role === 'superadmin' && query.shopId && query.shopId !== 'all') {
    shopId = Number(query.shopId);
    if (!Number.isSafeInteger(shopId) || shopId < 1) return { error: 'Select a valid gold shop' };
  }

  return {
    value: {
      type,
      search,
      status,
      paymentMethod,
      startDate,
      endDate,
      page,
      pageSize,
      offset: (page - 1) * pageSize,
      shopId
    }
  };
}

function appendDateFilters(conditions, values, field, filters) {
  if (filters.startDate) {
    conditions.push(`${field} >= ?`);
    values.push(filters.startDate);
  }
  if (filters.endDate) {
    conditions.push(`${field} < DATE_ADD(?, INTERVAL 1 DAY)`);
    values.push(filters.endDate);
  }
}

function loanStatusCondition(status) {
  if (status === 'Overdue') {
    return "l.loan_status IN ('Active', 'Suspended') AND l.maturity_date < CURRENT_DATE() AND COALESCE(l.outstanding_principal, l.principal_amount) > 0";
  }
  if (status === 'Completed') {
    return "l.loan_status = 'Completed' AND l.release_status = 'Released' AND l.gold_released_at IS NOT NULL";
  }
  return 'l.loan_status = ?';
}

function buildLoanWhere(filters, adminUser) {
  const conditions = [];
  const values = [];
  if (adminUser.role === 'admin') {
    conditions.push('l.gold_shop_id = ?');
    values.push(adminUser.gold_shop_id || -1);
  } else if (filters.shopId) {
    conditions.push('l.gold_shop_id = ?');
    values.push(filters.shopId);
  }

  appendDateFilters(conditions, values, 'l.loan_date', filters);
  if (filters.search) {
    const term = `%${filters.search}%`;
    conditions.push('(c.full_name LIKE ? OR c.mobile LIKE ? OR l.loan_number LIKE ? OR CAST(l.id AS CHAR) LIKE ?)');
    values.push(term, term, term, term);
  }
  if (filters.type === 'active') conditions.push("l.loan_status = 'Active'");
  if (filters.type === 'pending') conditions.push("l.loan_status = 'Pending'");
  if (filters.type === 'overdue') {
    conditions.push("l.loan_status IN ('Active', 'Suspended')");
    conditions.push('l.maturity_date < CURRENT_DATE()');
    conditions.push('COALESCE(l.outstanding_principal, l.principal_amount) > 0');
  }
  if (filters.type === 'completed') {
    conditions.push("l.loan_status = 'Completed'");
    conditions.push("l.release_status = 'Released'");
    conditions.push('l.gold_released_at IS NOT NULL');
  }
  if (filters.status) {
    conditions.push(loanStatusCondition(filters.status));
    if (filters.status !== 'Overdue' && filters.status !== 'Completed') values.push(filters.status);
  }

  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

const LOAN_FROM = `
  FROM loans l
  JOIN loan_customers c ON c.id = l.customer_id
  LEFT JOIN gold_shops gs ON gs.id = l.gold_shop_id
  LEFT JOIN (
    SELECT loan_id,
      SUM(payment_amount) AS paid_amount,
      SUM(COALESCE(interest_paid, 0)) AS interest_collected,
      MAX(renewal_date) AS last_payment_date
    FROM loan_renewals
    GROUP BY loan_id
  ) payments ON payments.loan_id = l.id
`;

const LOAN_COLUMNS = `
  l.id, l.loan_number, c.full_name AS customer_name, c.mobile AS customer_mobile,
  gs.shop_name, l.loan_date, l.principal_amount,
  l.outstanding_principal,
  COALESCE(l.outstanding_principal, l.principal_amount) AS principal_balance,
  COALESCE(payments.paid_amount, 0) AS paid_amount,
  COALESCE(payments.interest_collected, 0) AS interest_amount,
  payments.last_payment_date, l.maturity_date, l.loan_status, l.release_status,
  l.gold_released_at, l.gold_shop_id,
  l.interest_type, l.interest_rate, l.fixed_interest_amount, l.interest_frequency,
  l.custom_period_days, l.interest_calculation_start_date, l.compounding_frequency,
  l.interest_free_days, l.grace_period_days, l.minimum_interest_amount,
  l.maximum_interest_amount, l.late_payment_interest_rate,
  CASE WHEN l.loan_status IN ('Active', 'Suspended')
    AND l.maturity_date < CURRENT_DATE()
    AND COALESCE(l.outstanding_principal, l.principal_amount) > 0
    THEN DATEDIFF(CURRENT_DATE(), l.maturity_date) ELSE 0 END AS overdue_days,
  CASE WHEN l.loan_status IN ('Active', 'Suspended')
    AND l.maturity_date < CURRENT_DATE()
    AND COALESCE(l.outstanding_principal, l.principal_amount) > 0
    THEN 'Overdue' ELSE l.loan_status END AS report_status
`;

async function getLoanReport(filters, adminUser) {
  const { where, values } = buildLoanWhere(filters, adminUser);
  const [summaryRows] = await pool.execute(`
    SELECT COUNT(*) AS total_loans,
      COALESCE(SUM(l.principal_amount), 0) AS total_loan_amount,
      COALESCE(SUM(COALESCE(payments.paid_amount, 0)), 0) AS total_paid_amount,
      COALESCE(SUM(COALESCE(l.outstanding_principal, l.principal_amount)), 0) AS total_outstanding_amount,
      COALESCE(SUM(COALESCE(payments.interest_collected, 0)), 0) AS total_interest_amount,
      SUM(CASE WHEN l.loan_status = 'Completed' AND l.release_status = 'Released'
        AND l.gold_released_at IS NOT NULL THEN 1 ELSE 0 END) AS completed_loans,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Completed' AND l.release_status = 'Released'
        AND l.gold_released_at IS NOT NULL THEN l.principal_amount ELSE 0 END), 0) AS completed_loan_amount,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Completed' AND l.release_status = 'Released'
        AND l.gold_released_at IS NOT NULL THEN COALESCE(payments.interest_collected, 0) ELSE 0 END), 0) AS completed_interest_amount,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Completed' AND l.release_status = 'Released'
        AND l.gold_released_at IS NOT NULL THEN COALESCE(payments.paid_amount, 0) ELSE 0 END), 0) AS completed_recovered_amount,
      SUM(CASE WHEN l.loan_status = 'Active' THEN 1 ELSE 0 END) AS active_loans,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Active' THEN l.principal_amount ELSE 0 END), 0) AS active_loan_amount,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Active'
        THEN COALESCE(l.outstanding_principal, l.principal_amount) ELSE 0 END), 0) AS active_outstanding_amount,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Active'
        THEN COALESCE(payments.paid_amount, 0) ELSE 0 END), 0) AS active_collections,
      SUM(CASE WHEN l.loan_status = 'Pending' THEN 1 ELSE 0 END) AS pending_loans,
      COALESCE(SUM(CASE WHEN l.loan_status = 'Pending' THEN l.principal_amount ELSE 0 END), 0) AS pending_loan_amount,
      SUM(CASE WHEN l.loan_status IN ('Active', 'Suspended')
        AND l.maturity_date < CURRENT_DATE()
        AND COALESCE(l.outstanding_principal, l.principal_amount) > 0 THEN 1 ELSE 0 END) AS overdue_loans,
      COALESCE(SUM(CASE WHEN l.loan_status IN ('Active', 'Suspended')
        AND l.maturity_date < CURRENT_DATE()
        AND COALESCE(l.outstanding_principal, l.principal_amount) > 0
        THEN COALESCE(l.outstanding_principal, l.principal_amount) ELSE 0 END), 0) AS overdue_amount
    ${LOAN_FROM}
    ${where}
  `, values);
  const summary = summaryRows[0] || {};
  const [dateRows] = await pool.execute(
    "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS report_date"
  );
  const reportDate = dateRows[0]?.report_date;
  if (!reportDate) throw new Error('The database did not return the current reporting date');
  const [allRows] = await pool.execute(`
    SELECT ${LOAN_COLUMNS}
    ${LOAN_FROM}
    ${where}
    ORDER BY l.loan_date DESC, l.id DESC
  `, values);
  const rows = allRows.map((row) => {
    const principal = Number(row.principal_balance || 0);
    const remainsActive = ['Active', 'Suspended'].includes(row.loan_status)
      && row.release_status !== 'Released'
      && principal > 0;
    const preview = remainsActive ? makeRenewalPreview(row, reportDate) : null;
    return {
      ...row,
      accrued_interest: preview?.accrued_interest || 0,
      outstanding_amount: preview?.total_due || 0
    };
  });
  const sumOutstanding = (records) => records.reduce(
    (total, row) => total + Number(row.outstanding_amount || 0),
    0
  );
  summary.total_outstanding_amount = sumOutstanding(rows);
  summary.active_outstanding_amount = sumOutstanding(rows.filter((row) => row.loan_status === 'Active'));
  summary.overdue_amount = sumOutstanding(rows.filter((row) => row.report_status === 'Overdue'));

  return {
    rows: rows.slice(filters.offset, filters.offset + filters.pageSize),
    summary,
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      totalRecords: rows.length,
      totalPages: Math.ceil(rows.length / filters.pageSize)
    }
  };
}

function buildBillingWhere(filters, adminUser) {
  const conditions = [];
  const values = [];
  if (adminUser.role === 'admin') {
    conditions.push('b.user_id = ?');
    values.push(adminUser.user_id);
  } else if (filters.shopId) {
    conditions.push('owner.gold_shop_id = ?');
    values.push(filters.shopId);
  }

  if (filters.search) {
    const term = `%${filters.search}%`;
    conditions.push('(b.invoice_no LIKE ? OR CAST(b.customers AS CHAR) LIKE ? OR CAST(b.id AS CHAR) LIKE ?)');
    values.push(term, term, term);
  }
  if (filters.status) {
    conditions.push(`CASE WHEN b.paid_amount >= b.total_amount THEN 'Paid'
      WHEN b.paid_amount > 0 THEN 'Partial' ELSE 'Pending' END = ?`);
    values.push(filters.status);
  }
  if (filters.paymentMethod) {
    conditions.push('p.payment_method = ?');
    values.push(filters.paymentMethod);
  }
  appendDateFilters(conditions, values, 'b.created_at', filters);
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

const BILLING_FROM = `
  FROM billings b
  LEFT JOIN users owner ON owner.user_id = b.user_id
  LEFT JOIN gold_shops gs ON gs.id = owner.gold_shop_id
  LEFT JOIN billing_payments p ON p.billing_id = b.id
`;

async function getBillingReport(filters, adminUser) {
  const { where, values } = buildBillingWhere(filters, adminUser);
  const [summaryRows] = await pool.execute(`
    SELECT COUNT(*) AS total_bills,
      COALESCE(SUM(bills.total_amount), 0) AS total_billing_amount,
      COALESCE(SUM(bills.net_received), 0) AS total_payments_received,
      COALESCE(SUM(GREATEST(bills.total_amount - bills.paid_amount, 0)), 0) AS pending_payments
    FROM (
      SELECT b.id, b.total_amount, b.paid_amount,
        SUM(CASE WHEN p.payment_kind = 'PAYMENT' THEN p.amount
          WHEN p.payment_kind = 'REFUND' THEN -p.amount ELSE 0 END) AS net_received
      ${BILLING_FROM}
      ${where}
      GROUP BY b.id, b.total_amount, b.paid_amount
    ) bills
  `, values);
  const countQuery = `
    SELECT COUNT(*) AS total FROM (
      SELECT b.id ${BILLING_FROM} ${where} GROUP BY b.id, p.id
    ) AS transactions
  `;
  const [[countRow]] = await pool.execute(countQuery, values);
  const [rows] = await pool.execute(`
    SELECT b.id, b.invoice_no, b.user_id,
      JSON_UNQUOTE(JSON_EXTRACT(b.customers, '$[0].name')) AS customer_name,
      JSON_UNQUOTE(JSON_EXTRACT(b.customers, '$[0].phone')) AS customer_mobile,
      COALESCE(gs.shop_name, 'Gold Shop') AS shop_name,
      NULL AS loan_id,
      b.created_at AS bill_date,
      p.payment_method,
      CASE WHEN p.payment_kind = 'REFUND' THEN -p.amount ELSE COALESCE(p.amount, 0) END AS payment_amount,
      CASE WHEN b.paid_amount >= b.total_amount THEN 'Paid'
        WHEN b.paid_amount > 0 THEN 'Partial' ELSE 'Pending' END AS payment_status,
      p.reference_number AS transaction_reference,
      b.total_amount, b.paid_amount, b.balance_due, p.id AS payment_id, p.payment_kind
    ${BILLING_FROM}
    ${where}
    ORDER BY b.created_at DESC, b.id DESC, p.id DESC
    LIMIT ? OFFSET ?
  `, [...values, filters.pageSize, filters.offset]);

  return {
    rows,
    summary: summaryRows[0] || {},
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      totalRecords: Number(countRow.total || 0),
      totalPages: Math.ceil(Number(countRow.total || 0) / filters.pageSize)
    }
  };
}

function buildDealerReportParts(filters, adminUser) {
  const purchaseConditions = ["p.document_type = 'invoice'"];
  const purchaseValues = [];
  appendDateFilters(purchaseConditions, purchaseValues, 'p.document_date', filters);
  const paymentConditions = ['reversal.payment_id IS NULL'];
  const paymentValues = [];
  appendDateFilters(paymentConditions, paymentValues, 'dp.payment_date', filters);
  const from = `
    FROM dealers d
    JOIN dealer_categories c ON c.id = d.category_id
    JOIN users dealer_owner ON dealer_owner.id = d.created_by
    LEFT JOIN gold_shops dealer_owner_shop ON dealer_owner_shop.id = dealer_owner.gold_shop_id
    LEFT JOIN (
      SELECT p.dealer_id, COUNT(*) AS invoice_count,
        SUM(p.total) AS purchase_amount,
        SUM(GREATEST(p.total - p.paid_amount, 0)) AS invoice_balance,
        SUM(CASE WHEN COALESCE(p.due_date, DATE_ADD(p.document_date, INTERVAL owner.payment_terms_days DAY)) < CURRENT_DATE()
          THEN GREATEST(p.total - p.paid_amount, 0) ELSE 0 END) AS overdue_amount,
        MAX(p.document_date) AS last_purchase_date
      FROM dealer_purchases p
      JOIN dealers owner ON owner.id = p.dealer_id
      WHERE ${purchaseConditions.join(' AND ')}
      GROUP BY p.dealer_id
    ) purchases ON purchases.dealer_id = d.id
    LEFT JOIN (
      SELECT dp.dealer_id, COUNT(*) AS payment_count,
        SUM(dp.amount) AS payment_amount,
        MAX(dp.payment_date) AS last_payment_date
      FROM dealer_payments dp
      LEFT JOIN dealer_payment_reversals reversal ON reversal.payment_id = dp.id
      WHERE ${paymentConditions.join(' AND ')}
      GROUP BY dp.dealer_id
    ) payments ON payments.dealer_id = d.id
    LEFT JOIN (
      SELECT dealer_id, SUM(payable_delta) AS payable_balance,
        SUM(receivable_delta) AS receivable_balance
      FROM dealer_financial_ledger
      GROUP BY dealer_id
    ) balances ON balances.dealer_id = d.id
  `;
  const conditions = [];
  const values = [];
  if (adminUser.role === 'admin') {
    conditions.push('dealer_owner.gold_shop_id = ? AND dealer_owner_shop.deleted_at IS NULL');
    values.push(adminUser.gold_shop_id || -1);
  } else if (filters.shopId) {
    conditions.push('dealer_owner.gold_shop_id = ? AND dealer_owner_shop.deleted_at IS NULL');
    values.push(filters.shopId);
  } else {
    conditions.push("(dealer_owner.role = 'superadmin' OR (dealer_owner_shop.id IS NOT NULL AND dealer_owner_shop.deleted_at IS NULL))");
  }
  if (filters.status) {
    conditions.push('d.status = ?');
    values.push(filters.status);
  }
  if (filters.search) {
    const term = `%${filters.search}%`;
    conditions.push(`(d.dealer_code LIKE ? OR d.name LIKE ? OR d.contact_person LIKE ?
      OR d.phone LIKE ? OR d.email LIKE ? OR CAST(d.id AS CHAR) LIKE ?)`);
    values.push(term, term, term, term, term, term);
  }
  return {
    from,
    where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    dateValues: [...purchaseValues, ...paymentValues],
    values
  };
}

async function getDealerReport(filters, adminUser) {
  const { from, where, dateValues, values } = buildDealerReportParts(filters, adminUser);
  const queryValues = [...dateValues, ...values];
  const [summaryRows] = await pool.execute(`
    SELECT COUNT(*) AS total_dealers,
      COALESCE(SUM(COALESCE(purchases.invoice_count, 0)), 0) AS purchase_invoices,
      COALESCE(SUM(COALESCE(purchases.purchase_amount, 0)), 0) AS purchase_amount,
      COALESCE(SUM(COALESCE(payments.payment_count, 0)), 0) AS payments_made,
      COALESCE(SUM(COALESCE(payments.payment_amount, 0)), 0) AS payment_amount,
      COALESCE(SUM(COALESCE(purchases.invoice_balance, 0)), 0) AS invoice_balance,
      COALESCE(SUM(COALESCE(purchases.overdue_amount, 0)), 0) AS overdue_amount,
      COALESCE(SUM(COALESCE(balances.payable_balance, 0)), 0) AS payable_balance,
      COALESCE(SUM(COALESCE(balances.receivable_balance, 0)), 0) AS receivable_balance
    ${from}
    ${where}
  `, queryValues);
  const [[countRow]] = await pool.execute(
    `SELECT COUNT(*) AS total ${from} ${where}`,
    queryValues
  );
  const [rows] = await pool.execute(`
    SELECT d.id, d.dealer_code, d.name AS dealer_name, c.name AS category_name,
      COALESCE(dealer_owner_shop.shop_name, 'Super Admin') AS shop_name,
      d.phone, d.status,
      COALESCE(purchases.invoice_count, 0) AS invoice_count,
      COALESCE(purchases.purchase_amount, 0) AS purchase_amount,
      COALESCE(purchases.invoice_balance, 0) AS invoice_balance,
      COALESCE(purchases.overdue_amount, 0) AS overdue_amount,
      COALESCE(payments.payment_count, 0) AS payment_count,
      COALESCE(payments.payment_amount, 0) AS payment_amount,
      COALESCE(balances.payable_balance, 0) AS payable_balance,
      COALESCE(balances.receivable_balance, 0) AS receivable_balance,
      purchases.last_purchase_date, payments.last_payment_date
    ${from}
    ${where}
    ORDER BY d.name, d.id
    LIMIT ? OFFSET ?
  `, [...queryValues, filters.pageSize, filters.offset]);
  const summary = Object.fromEntries(
    Object.entries(summaryRows[0] || {}).map(([key, value]) => [key, Number(value || 0)])
  );

  return {
    rows,
    summary,
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      totalRecords: Number(countRow.total || 0),
      totalPages: Math.ceil(Number(countRow.total || 0) / filters.pageSize)
    }
  };
}

async function listReportShops(adminUser) {
  if (adminUser.role === 'superadmin') {
    const [shops] = await pool.execute(
      'SELECT id, shop_name FROM gold_shops WHERE deleted_at IS NULL ORDER BY shop_name, id'
    );
    return shops;
  }
  if (!adminUser.gold_shop_id) return [];
  const [shops] = await pool.execute(
    'SELECT id, shop_name FROM gold_shops WHERE id = ? AND deleted_at IS NULL',
    [adminUser.gold_shop_id]
  );
  return shops;
}

async function getAdminReport(filters, adminUser) {
  const report = filters.type === 'billing'
    ? await getBillingReport(filters, adminUser)
    : filters.type === 'dealer'
      ? await getDealerReport(filters, adminUser)
      : await getLoanReport(filters, adminUser);
  const shops = await listReportShops(adminUser);
  const shop = filters.shopId ? shops.find((item) => Number(item.id) === filters.shopId) : null;

  return {
    type: filters.type,
    title: {
      all: 'All Loans',
      active: 'Active Loans',
      pending: 'Pending Loans',
      overdue: 'Overdue Loans',
      billing: 'Billing Reports',
      completed: 'Completed Loans',
      dealer: 'Dealer Reports'
    }[filters.type],
    shopName: filters.type === 'dealer'
      ? shop?.shop_name || (adminUser.role === 'admin' ? shops[0]?.shop_name || 'Dealer Reports' : 'All Authorized Dealers')
      : shop?.shop_name || (adminUser.role === 'admin'
      ? shops[0]?.shop_name || 'Gold Shop'
      : 'All Authorized Gold Shops'),
    ...report,
    shops
  };
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  PAYMENT_METHODS,
  REPORT_TYPES,
  LOAN_STATUSES,
  getAdminReport,
  parseReportFilters
};
