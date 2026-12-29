# Backend configuration

## Google sign-in

To enable Google sign-in on the login page, create a Google OAuth 2.0 Web
application client ID. Configure its authorized JavaScript origins for the
frontend domains (including local development), then set the same client ID in
both environments:

```env
# Backend/.env
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com

# Frontend/.env
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

Google ID tokens are verified by the backend, including their signature,
audience, issuer, expiry, and verified email claim. Google sign-in only works
for an existing admin or superadmin account whose email matches the verified
Google email; it does not create accounts or link by phone number. Keep the
normal password login available as a fallback.

In Google Cloud Console, add `http://localhost:5173` to this OAuth client's
authorized JavaScript origins for local development, and add the deployed
frontend origin before production use. The Vite development proxy now targets
the local backend at `http://localhost:5000`; set `VITE_DEV_API_TARGET` in
`Frontend/.env` only when intentionally proxying to a different backend.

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
`type=all|active|pending|overdue|billing|completed` with optional `search`,
`shopId`, `startDate`, `endDate`, `status`, `paymentMethod`, `page`, and
`pageSize` query parameters. Responses include filtered summary values, paginated
rows, authorized shop options, and pagination metadata.

Shop admins are always scoped to their own shop. Superadmins can omit `shopId`
for a combined report or select an authorized shop. Loan collections and
interest use `loan_renewals`; billing transactions use `billings` and
`billing_payments`. Overdue balances use each loan's due date, stored principal,
and existing interest rules. A loan is reported as completed only after its
gold-release record confirms settlement.

## Removing the dealer module

The dealer feature has been removed from the application. Before deploying this
version, run `migrations/002_drop_dealer_module.sql` once against the application
database. It changes existing dealer-role users to regular users and permanently
drops all dealer-module tables and their data. The migration does not remove
uploaded dealer documents from the private uploads directory.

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
