UPDATE users
SET role = 'user'
WHERE role = 'dealer';

DROP TABLE IF EXISTS dealer_payment_reversals;
DROP TABLE IF EXISTS dealer_payment_allocations;
DROP TABLE IF EXISTS dealer_job_reconciliations;
DROP TABLE IF EXISTS dealer_job_receipts;
DROP TABLE IF EXISTS dealer_job_issues;
DROP TABLE IF EXISTS dealer_refining_receipts;
DROP TABLE IF EXISTS dealer_purchase_lines;
DROP TABLE IF EXISTS dealer_old_gold_receipts;
DROP TABLE IF EXISTS dealer_documents;
DROP TABLE IF EXISTS dealer_audit_log;
DROP TABLE IF EXISTS dealer_metal_ledger;
DROP TABLE IF EXISTS dealer_financial_ledger;
DROP TABLE IF EXISTS dealer_payments;
DROP TABLE IF EXISTS dealer_purchases;
DROP TABLE IF EXISTS dealer_jobs;
DROP TABLE IF EXISTS dealers;
DROP TABLE IF EXISTS dealer_categories;
DROP TABLE IF EXISTS dealer_sequences;
