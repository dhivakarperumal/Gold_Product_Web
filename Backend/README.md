# Backend configuration

## Razorpay checkout

Set these backend environment variables for the Admin subscription checkout:

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`

Admin checkout uses one-time Razorpay orders for all billing periods. The backend
verifies the checkout signature and confirms the captured payment with Razorpay;
a webhook secret is not required. These payments do not auto-renew, so the shop
must pay again when the selected term ends. An existing active trial is preserved
and the paid term begins after it. New-customer free-trial offers that depend on
recurring authorization are not available with one-time checkout.

The webhook endpoint remains available for existing recurring subscriptions.
To keep processing those subscriptions, set `RAZORPAY_WEBHOOK_SECRET` and
configure a Razorpay webhook at `/api/webhooks/razorpay` with
`subscription.authenticated`, `subscription.activated`, `subscription.charged`,
`subscription.halted`, `subscription.cancelled`, and `subscription.completed`.
The webhook secret must match the value configured in the Razorpay Dashboard.
Keep all Razorpay credentials private and out of source control.

## Admin reports

`GET /api/reports` is available to authenticated admins and superadmins. Use
`type=all|active|pending|overdue|billing|completed|dealer` with optional `search`,
`shopId`, `startDate`, `endDate`, `status`, `paymentMethod`, `page`, and
`pageSize` query parameters. Responses include filtered summary values, paginated
rows, authorized shop options, and pagination metadata.

Shop admins are always scoped to their own shop. Superadmins can omit `shopId`
for a combined report or select an authorized shop. Loan collections and
interest use `loan_renewals`; billing transactions use `billings` and
`billing_payments`. Overdue balances use each loan's due date, stored principal,
and existing interest rules. A loan is reported as completed only after its
gold-release record confirms settlement.

The dealer report summarizes invoice and payment activity by dealer, plus
current payable/receivable ledger balances. Date filters apply to invoice and
payment dates; reversed payments are excluded. Shop admins are scoped to dealers
created by an admin belonging to their shop, and superadmins may select a shop
or view the combined dealer report.

## Billing history backup

Authenticated shop admins can export billing history with
`GET /api/billings/export` and restore a version 1 `gold-shop-billing-backup`
workbook with `POST /api/billings/import`. Export is scoped to the current
shop and may be filtered by `startDate` and `endDate`. Import restores invoices,
recorded payment events, and their matching Funds entries in one transaction;
invoice-number conflicts reject the entire restore. Source tack-order IDs are
preserved only as workbook references and are not relinked. Bills without
recorded payment events retain their paid and balance totals without
fabricating payment events.
