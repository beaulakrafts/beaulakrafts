# Database migrations

Migrations use `node-pg-migrate` and the `DATABASE_URL` value in the ignored
`.env.local` file. This tool version requires Node.js 22.12 or later.

The approved initial schema is split into timestamp-ordered migration files in
this directory. These files are prepared for review only; they have not been
applied. Create future migrations after their schema changes have been reviewed
and approved:

```powershell
npm run db:migrate:create -- add-descriptive-name
```

Apply pending migrations only after explicit approval:

```powershell
npm run db:migrate:up
```

The migration template is in `templates/migration.js`. It is not itself a
migration and is not executed by the migration tool. Running `db:migrate:up`
connects to Neon and creates `public.pgmigrations`, the migration-history
table, if it does not exist—even when there are no pending migrations. Do not
run it before review and explicit approval.

The schema rollback functions drop the objects created by their matching
migrations. Rolling them back after data has been written will delete that
data, so they are not safe production rollbacks without a reviewed backup and
explicit approval. The `btree_gist` migration intentionally has a no-op
rollback: because it uses `IF NOT EXISTS`, the migration cannot know whether
the extension pre-existed or is used by other objects, so it must not remove
it automatically.

No database command has been run while preparing these migrations.

## Preview checkout development

Use `npm run dev:preview -- --verify` to validate the saved preview environment
without starting a server, or `npm run dev:preview` to start Next.js with
`.env.preview.local`. The command verifies the rate-limit secret, the saved
preview application database URL, and disabled checkout and worker gates.
Ordinary `npm run dev` does not load that file.

The local `20261212190000_lock_checkout_catalog.js` migration adds a restricted
catalog locking function. Payment setup holds catalog locks during provider
order creation and revalidates the stored pricing snapshot afterwards. This
can block catalog edits during the provider request and requires concurrent
PostgreSQL testing before use.

The local `20261212200000_record_provider_refund_events.js` migration adds an
append-only provider refund event ledger. Provider refunds are quarantined for
manual reconciliation and do not release inventory. The administrative
resolution workflow and out-of-order provider reconciliation are not yet
complete. Both migrations require separate review and explicit approval
before applying to preview; do not enable checkout or payment in the meantime.

## Bulk pricing tier versioning

`20261210021000_version_bulk_pricing_tiers.js` keeps historical tiers by marking
them inactive. The exclusion constraint and minimum-order trigger apply only to
active tiers. Admin tier reads and any future pricing lookup must filter on
`is_active`; tier snapshots on existing orders remain unchanged. Bulk tiers do
not apply automatic discounts to the current cart. Products with more than 20
existing active tiers can be saved after reducing the submitted tiers to 20 or
fewer.

The migration takes an `ACCESS EXCLUSIVE` lock on the tier table inside its
transaction, revokes `DELETE` from `beaulakrafts_app` (idempotent) and grants it
only `UPDATE (is_active)` on the tier table. It does not touch the existing
`SELECT`/`INSERT` grants, which are managed outside the migrations. It requires the migration role to own the table or otherwise be
authorized to grant this privilege. Do not apply it until the role and
privileges have been reviewed.

Coordinate the rollout: stop old product writers before the new application
retires tiers, and ensure all application instances use active-only reads.
Older versions delete tiers and read inactive rows. A rollback is blocked once
any retired tier exists; restoring the old exclusion constraint could otherwise
lose historical rows or fail on overlapping ranges. Use a reviewed recovery
plan instead of deleting historical tiers.

Run `npm run test:bulk-pricing` for isolated in-memory PostgreSQL migration and
transaction tests. These tests do not connect to Neon.

## Guest checkout compatibility

The prepared guest checkout migration is not sufficient to expose checkout.
The Netlify scheduled function `checkout-expiry` does nothing unless
`CHECKOUT_EXPIRY_ENABLED=true`; missing or other values leave it disabled,
independently of `CHECKOUT_ORDER_CREATION_ENABLED`. While disabled, it neither
releases reservations nor cleans up old rate-limit rows. When enabled, it
scans overdue active reservations every 30 minutes, locking orders before
reservations and inventory.
It processes up to 20 per invocation; overlapping workers skip locked orders.
Failed releases are recorded in `checkout_expiry_failures` and retried after
five minutes. An unsuccessful invocation leaves unprocessed reservations in
the database for a later invocation. Configure alerts for function failures,
old active reservations and rows in `checkout_expiry_failures`; a scheduler or
database outage otherwise leaves inventory reserved. Netlify schedules run
automatically only for published deployments and have a 30-second limit.
Configure the Netlify site base directory as `storefront` and use Node.js
22.12 or later for the Netlify functions dependency.

The worker refuses provider-associated or otherwise uncertain payments.
Provider capture can occur outside PostgreSQL; no database lock alone can
prevent it. Late captures and uncertain provider orders require reconciliation.

## Automated payment reconciliation

The prepared `20261212170000_automate_payment_reconciliation.js` migration
depends on the preceding Razorpay and reconciliation migrations. It adds
system-attributed reconciliation checks and a run history; rollback is refused
once that history exists. It requires the PostgreSQL `pgcrypto` extension.
The runtime role can read audit records but cannot write them directly.
Review and approve the migration before applying it. If this migration has
already been applied to a database, changing its file does not update that
database: a separately reviewed corrective migration is required.

Before using either admin or automated reconciliation, provision a dedicated
32-byte cryptographically random audit key in the owner-only
`public.payment_reconciliation_audit_key` table and set the same key as
64 lowercase hexadecimal characters in the server-only
`PAYMENT_RECONCILIATION_AUDIT_KEY` environment variable. Use a secure
parameterized owner connection to insert the decoded bytes; never put the key
in migration files, SQL history, logs or source control. The application role
must not be able to read or change the table or inherit owner privileges.
Provision different keys for each database environment. Coordinate rotation
across the owner and all reconciliation instances; mismatches fail closed.
Restrict database operator access and protect backups and query logs.

The trusted application process signs each audit operation, and signs a captured
outcome only after provider verification. The owner-owned function verifies the
signature and active lease before recording it. This prevents a compromised
database role alone from fabricating audit records, not a compromised application
process, stolen key,
database owner or malicious provider response. Existing runtime payment-state
write privileges are unchanged and are not independently secured by this
audit mechanism. Webhook capture continues on its existing path.

`payment-reconciliation` is scheduled every 30 minutes and does nothing unless
`PAYMENT_RECONCILIATION_ENABLED=true`. It uses the restricted
`DATABASE_APP_URL` and server-side Razorpay credentials; do not enable it or
checkout until their environment and deployment have been reviewed. Netlify
scheduled functions run automatically only on published deployments, so
Deploy Preview scheduling must be verified separately.

The worker checks at most one initiated, uncaptured payment per invocation.
The first check is due five minutes after initiation; subsequent checks wait
5, 10, 20, 40 and 60 minutes, with a maximum of six started checks. A crashed
check counts toward the limit and remains visible as `started`. Provider
conflicts or exhausted retries appear in the admin reconciliation queue for
manual review, without asserting a capture or releasing inventory. Manual
provider checks remain available. Schedule alerts for failed invocations,
unresolved/escalated orders, old started runs and queue backlog. A stopped
worker, database outage or provider outage can leave stock reserved.
Run history records the provider order and payment statuses, without storing
credentials or provider response bodies. A receipt lookup returning a full
100-order page fails closed rather than assuming it found every match.

Automated and admin checks atomically claim a 60-second per-order lease, then
close the database transaction before contacting Razorpay. Concurrent checks
return a retryable conflict. Expired claims can be replaced; the final database
transaction locks and rechecks the claim token and deadline before committing
any result. A stale response cannot overwrite a newer claim. A stalled request
can overlap a later provider lookup after its lease expires; these lookups are
read-only, and the stale result is fenced off. Webhooks still use the existing
order locks and verified capture path. The lease does not prevent an external
capture or replace provider verification, and verified late captures still
require the existing stock reconciliation workflow.

The shared PostgreSQL checkout limiter uses HMAC-hashed Netlify request-context
IP addresses (IPv6 grouped by /64) and, for orders, idempotency keys. Limits
are 40 validation requests per IP per one-minute fixed window and 10 order
requests per IP and per key per window. Set a randomly generated `CHECKOUT_RATE_LIMIT_SECRET` of
at least 32 bytes, identically on every instance; never expose or log it.
Checkout fails closed if Netlify request context, the secret, or PostgreSQL is
unavailable. The scheduled job deletes old limiter rows in bounded batches.
Use Netlify edge-level DDoS/abuse protection as well: an application/database
limiter cannot prevent an attack from exhausting infrastructure upstream.
The limiter relies on Netlify's trusted `context.ip`, not forwarded headers.
Confirm the deployed Next.js adapter supplies this context before rollout.

`reserveOrderStock` must run inside a transaction. It locks the order, then
acquires a shared transaction-level advisory lock and shared location-row locks
in location ID order, followed by balance locks in product/location ID order.
The prepared `20261212080000_guard_inventory_location_deactivation.js` migration
provides the location lock through a security-definer function and grants the
runtime role only EXECUTE, not location UPDATE. Its owner must be authorized to
lock the location and balance tables.

The migration also serializes `is_active` updates with allocation and refuses
deactivation while a location has reserved stock. Deactivation requires READ
COMMITTED isolation so its guard sees reservations committed while it waited.
Location-management
transactions must not take balance or order locks before updating locations;
this avoids reversing the allocator's lock order. Existing reservations,
including MAIN reservations, retain their original locations. A caller creating
a guest reservation must pass its payment attempt ID. Both prepared checkout
migrations must be reviewed and applied before deploying this allocator; split
lines require the earlier migration. Rollback of the location-guard migration
must be coordinated with an application rollback.
Stop older reservation writers during rollout: they do not acquire the new
lock and cannot safely overlap location deactivation. Apply the reviewed guard
before starting the new allocator.

The prepared checkout catalog migration exposes only published, available
product fields, active fragrance options, enabled customisations, public image
metadata and aggregate stock through a security-definer function. The runtime
role receives only EXECUTE on that function. The function owner must be able to
read those catalog objects. This replaces checkout's direct catalog reads; it
does not establish which separate grants exist on any deployed database.
The function reads:

- `products`: id, name, sku, seo_slug, description, category_id, product_price,
  unit, product_weight, product_weight_unit, minimum_order_quantity,
  publication_status, sales_status and updated_at.
- `categories`: id, name, slug and is_active; `product_availability`:
  product_id and available_quantity.
- `fragrances`: id, name and is_active; `product_fragrances`: product_id,
  fragrance_id and display_order.
- `product_customisation_options`: product_id, fragrance, colour,
  personalised_labels, packaging and custom_quantities.
- `product_images`: id, product_id, media_asset_id, alt_text and display_order;
  `media_assets`: id, original_filename and object_key.

The application uses `DATABASE_APP_URL`; repository migrations target the
intended `beaulakrafts_app` role, but the connection code does not verify that
the configured username is that role. General catalog pages still use direct
reads and require their independently provisioned permissions.

`POST /api/public/checkout/orders` is disabled unless
`CHECKOUT_ORDER_CREATION_ENABLED=true`. Do not enable it until the reviewed
`20261212100000_checkout_operations.js` migration, scheduled function and
shared limiter have been deployed and monitored, and provider/late-payment
reconciliation is designed. The migration grants the runtime role
SELECT/INSERT/UPDATE/DELETE only on the two new operational tables. Stop the
worker and roll back the application before rolling back that migration; doing
so deletes its limiter and retry records. The endpoint accepts a
version-4 UUID `Idempotency-Key` header and validated checkout details/items;
it creates an unquoted order, not a payment or shipping quote. The page submits
the prices it displayed only as expectations; the server rejects changed
prices and always calculates snapshots and totals from the database. The checkout
also rechecks the saved item prices, tier snapshots and order arithmetic before
initiating payment; changed pricing requires support review. The page submits to
this endpoint without enabling it. It keeps an attempt key,
request fingerprint and purchased cart selections in browser local storage,
but not contact or address details. Browser Web Locks serialize submissions
between tabs. After an uncertain response, customers must retry the same
details and cart or contact support; starting a different order is blocked.
The confirmation remains available after refresh until the customer explicitly
starts a new order. Modern HTTPS browsers with local storage and Web Locks
are required.

The browser-to-PostgreSQL checkout integration test runs against a disposable
local cluster and a local test HTTP server, not a deployed Netlify site:

```powershell
$env:TEST_POSTGRES_BIN = 'C:\path\to\postgresql\bin'
$env:TEST_CHECKOUT_BROWSER = 'C:\path\to\chrome.exe'
node --experimental-strip-types --test --test-name-pattern='browser guest checkout' tests\postgres-checkout-integration.test.mjs
```

Run the PostgreSQL integration suite with a local PostgreSQL binary directory:

```powershell
$env:TEST_POSTGRES_BIN = 'C:\path\to\postgresql\bin'
npm run test:postgres-checkout
```

The suite creates and removes its own password-protected local cluster. It does
not use an application database URL. Its grants reflect migrations alone, not
any permissions provisioned separately on an existing database.

`20261212110000_prepare_packing_shipping.js` prepares central pickup settings,
order packing, measured parcels, hashed guest access tokens, shipping quotes
and a separate carrier invoice and business adjustment. It grants the runtime
role only the operations used by this workflow, including the amount columns
needed for quote acceptance and reservation expiry updates. Its rollback refuses
to discard packing, access, invoice or pickup records. Review the migration and
its grants before deploying it; it has not been applied to production.

Admins with shipping permissions must confirm physical consolidation at the
central pickup, start packing and record actual parcel measurements. Starting
packing records a one-time reservation extension; configure
`PACKING_RESERVATION_EXTENSION_MINUTES` between 1 and 120 (default 120).
The prepared `20261212120000_guard_packing_extension.js` migration removes
direct runtime-role reservation-expiry updates and packing inserts. Its
restricted security-definer function creates the packing record and performs
the single extension atomically, after checking payment evidence. Initial
reservations are limited to 15 minutes; an existing guest order cannot acquire
a replacement reservation after expiry. Apply the reviewed guard before deploying
the updated application. Roll back the application before
rolling back this guard, because its rollback restores the earlier direct grants.
Reservations with uncertain provider payment evidence require reconciliation.
The expiry trigger marks packed stock for revalidation after release; staff
must physically reconcile that stock. No stock ownership is transferred.

Configure the active Delhivery One pickup in admin settings and provide
`DELHIVERY_ENVIRONMENT` (`staging` or `production`) and
`DELHIVERY_API_TOKEN` server-side. The configured pickup's active state is an
admin attestation, not a live Delhivery warehouse-state check. Only one measured
parcel can be quoted; multiple parcels remain recorded but cannot yet be
quoted. Delhivery describes the returned charge as an estimate, not the final
carrier invoice:
https://delhivery-express-api-doc.readme.io/reference/invoice-shipping-charge-api

The guest's private order link contains a secret in its URL fragment. Keep it
private: anyone with it can access the order. The server stores only its hash;
`GUEST_ORDER_ACCESS_TTL_HOURS` sets its lifetime (1–720 hours, default 24).
Configure proxies, analytics and error reporting not to log checkout request
bodies, authorization headers or full private links.
The customer must revisit the link and accept a current quote before order and
payment amounts are finalized. No email notification is sent.
The separate carrier invoice never changes the customer's accepted charge.

Guests can refresh an expired quote while the reservation and packing remain
valid. After acceptance, a changed carrier estimate requires review rather than
changing the immutable order amount. Payment requires an unexpired accepted
quote whose recorded carrier estimate matches the customer charge.
The existing `created` payment-attempt status alone is not proof of a current
accepted quote. Payment initiation locks the order and checks the latest quote,
reservation, packing and pickup. Provider-associated or uncertain payments
require reconciliation instead.
Verify Delhivery's account-specific rates, credentials, pickup and multi-parcel
behavior and the remaining deployment requirements before enabling checkout.

## Razorpay checkout

The prepared `20261212130000_prepare_razorpay_checkout.js` migration records a
durable provider-initiation receipt before an external request and grants the
runtime role only the required marker and webhook-event access. Review and
apply it before deploying the matching application and expiry worker. Its
rollback refuses to discard existing initiation or webhook records. Keep
`CHECKOUT_ORDER_CREATION_ENABLED` disabled until migrations, scheduled expiry,
rate limiting and reconciliation have been verified.

Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` on
the server. Only the key ID is returned to the browser. Configure the Razorpay
webhook at `/api/public/checkout/payment/webhook` for `payment.authorized`,
`payment.failed`, `payment.captured` and `order.paid`. Configure monitoring
for webhook failures, rejected `payment_webhook_events`, and overdue
`checkout_expiry_failures`. Never log webhook bodies, private guest links or
credentials. During secret rotation, account for Razorpay retries signed with
the previous secret; this application accepts only the configured secret.

Capture is processed from a verified webhook or an authenticated admin's
server-side Razorpay reconciliation; the browser callback signature does not
prove capture. Capture deducts an unexpired reservation
once, or records manual review without releasing stock. Browser cancellation
and failure never release stock. An initiation marker retains stock even if
Razorpay's response is lost. An authenticated payment-initiation API retry
looks up the existing receipt and checks the provider's payments before reusing
the same order; pending, captured or inconsistent payments block retry and
require reconciliation. It can recover a provider ID after reservation expiry,
but cannot reopen checkout after expiry. Webhooks for an order whose provider
ID has not yet been recovered return 503 for retry.

The prepared `20261212160000_guard_payment_window.js` migration depends on the
packing guard and Razorpay initiation migrations. Its owner must be the same
non-runtime role that owns `begin_order_packing`. When a guest accepts a quote,
the restricted security-definer function records one payment window per order,
extending the existing reservation to at least 30 minutes after acceptance
without shortening a longer packing reservation. Repeated acceptance or retry
cannot extend it again. The runtime role still has no direct expiry-update or
payment-window insert privilege. Review and apply the migration before the
matching application; rollback refuses to remove recorded windows.
Previously accepted orders are not extended retroactively. A missing provider
order after an uncertain creation response remains blocked for manual
reconciliation; the application does not create a replacement automatically.
Confirm the deployment function timeout accommodates two provider requests;
the browser allows 25 seconds for payment initiation and reconciliation.

The prepared `20261212140000_payment_confirmation_reconciliation.js` migration
adds hashed, 30-day read-only guest confirmation capabilities and an audit
record for admin provider checks. Review and apply it before the matching
application; rollback refuses to remove existing records. The read-only link
is derived from the guest's original 256-bit capability and cannot authorize
shipping or payment changes. It is registered when payment is initiated and
works after the write-capability is revoked. Neither token is stored in
plaintext by the server; guests must save their private links. Read-only
confirmation remains available when the order-creation gate is disabled,
provided the database and shared checkout limiter are configured. It includes
the saved item names, quantities and prices without internal order or item IDs.
Orders whose payment initiation predates this migration do not have a
confirmation capability and require a separately verified support process.

Admins with `orders.view` and `payments.review` can filter orders needing
reconciliation and check Razorpay using the saved receipt. A verified capture
is processed once under the same order lock as webhooks. No capture request is
sent. An absent, failed, authorized or mismatched provider result remains
unresolved and never releases inventory, because a later capture may still
arrive. Razorpay documents that a failed payment can become authorized later:
https://razorpay.com/docs/payments/payments/late-authorisation/
Its documented Orders API does not provide an order-cancellation endpoint:
https://razorpay.com/docs/api/orders/
There is no verified terminal-state release action for an uncertain order;
establish a provider-supported closure and escalation procedure before
enabling checkout. Do not treat a failed payment or an empty lookup as proof
that payment cannot complete.

The prepared `20261212150000_paid_stock_reconciliation.js` migration adds
immutable reconciliation markers and must be applied before the matching
application; rollback refuses to remove existing records. In the order
reconciliation queue, staff with `orders.view`, `orders.update`,
`payments.review` and `inventory.adjust` can recheck stock for a verified
captured payment. They must first confirm physical consolidation at the
configured pickup and that the recorded parcel measurements remain valid.
If an expired reservation still holds stock, it is validated and deducted
without extending its expiry. Otherwise available stock is allocated across
active locations and deducted atomically. The review decision and location
movements are audited; repeated requests cannot deduct twice. Insufficient
stock or inconsistent packing leaves the order in manual review without a
deduction or refund. No automatic refund, paid-order cancellation, or
re-reservation of an expired guest reservation is performed. When a recorded
parcel no longer matches, do not confirm it; resolve packing and shipping
manually before fulfilment.

Provider responses in the automated tests are mocked. Verify Razorpay test-mode
credentials, receipts and order lookup, checkout callbacks, webhook payloads,
redelivery, capture behavior, refund/reconciliation procedures and live-account
configuration with the provider before any production rollout.
Payment initiation, webhook processing, and admin and automated payment
reconciliation also have a code-level readiness guard: refund-event
reconciliation and ordering must be implemented and verified before this guard
can be removed. Environment flags alone cannot enable them.

## Checkout bulk pricing

The prepared `20261212180000_checkout_bulk_pricing.js` migration exposes active
tiers for published products through a restricted function and permits the
runtime role to insert tier IDs and snapshots on order items. The checkout
catalog requires this function; deploy the migration before the matching
application. Rollback removes the function and those column grants but retains
existing order snapshots. Review and approve it before applying it.

## Paying at checkout

`20261216090000_pay_at_checkout.js` adds packed measurements to products and
`order_upfront_shipping`. Checkout asks Delhivery for a price from those
measurements and the delivery PIN, then creates the order ready to pay. The
server asks Delhivery again when the order is placed and rejects a different
amount. A product without all four measurements cannot be bought online.

Stock is held for 15 minutes while the customer pays. After that, the
half-hourly payment reconciliation job asks Razorpay; if there is no live
payment it expires the order and releases the stock. A payment captured later
goes to manual review. The earlier pack-then-quote flow remains only for orders
created without a carrier.

## Flat delivery fee (replaces the courier integration)

`20261216150000_flat_delivery_fee.js` lets `order_upfront_shipping` hold only
an amount. Checkout charges the `deliveryFee` from the `storefront` store
setting (default ₹79.00, set in admin Settings) and the server rejects an order
whose total was shown with a different fee. The site no longer contacts
Delhivery: packing, parcel measurement and pickup screens are gone, the owner
books the courier and records its tracking number on the order. 

`20261216160000_remove_delhivery.js` then deletes the packing, parcel, quote,
carrier-invoice and pickup tables, their functions and the packed product
measurements. Apply it only once the matching application is live: older
deploys read those columns. It has no rollback; restore from a backup. Sections
above about packing and Delhivery quotes describe the removed flow.

## Removing products and new-order alerts

`20261216120000_remove_products_and_order_alerts.js` adds `products.removed_at`.
Removing a product in admin sets it and unpublishes the product; the row stays
because orders and stock movements refer to it. To bring one back, clear
`removed_at` and `removed_by` as the owner role (its SKU and slug must be free).

`order_alerts` records the email and WhatsApp alert for each paid order, or
payment needing review. The Razorpay webhook sends them and the half-hourly
payment job retries failures, up to 10 times within 3 days. A channel is off
until its variables are set: `RESEND_API_KEY` and `ORDER_ALERT_EMAIL_TO` for
email; `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
`ORDER_ALERT_WHATSAPP_TO` and an approved `new_paid_order` template (language
`en`, two body values: order number, total) for WhatsApp. Alerts contain no
customer name, address, phone or email.
