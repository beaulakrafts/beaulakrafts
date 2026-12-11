# BeaulaKrafts RBAC Integrity Migration Design

**Status:** Design only. This is not migration SQL and is not approved for deployment.
No database connection or SQL execution was performed.

## 1. Evidence and current state

The 12 numbered migration files are the schema evidence for this design. The
[database schema review](./database-schema-review.md) is explicitly labelled a
review draft, not an applied migration; where it differs from migration files,
the migration files take precedence. The supplied operational context says the
12 migrations are applied and the database has 34 public tables. Repository
documentation has previously described the migrations as unapplied. Confirm the
live migration ledger and database before planning DDL.

The existing RBAC tables are `admin_users`, `admin_identities`, `admin_roles`,
`admin_permissions`, `admin_user_roles`, and `admin_role_permissions`. The
current schema provides unique role and permission keys and many-to-many role
assignments/mappings. `admin_user_roles` has only `granted_at`; there is no
primary-role marker, role class, system-role flag, or grant/revocation actor.
The migrations do not seed roles or permissions. Do not infer that seed data
exists in Neon.

The existing authorization helper reads identity, active-user, role, and
permission data from PostgreSQL. Permission checks use the current database
assignment graph, so the intended union of permissions across assigned roles
can be preserved. The application now expects `DATABASE_APP_URL`; the migration
script expects `DATABASE_MIGRATOR_URL`. These variable names do not prove that
the credentials behind them are separate or least-privileged.

### Migration inventory

The migration-defined application schema has 33 tables, one view, and the
`btree_gist` extension. The separately managed `public.pgmigrations` ledger
brings the supplied public-table count to 34.

The 33 tables are:

- Admin and catalogue: `admin_users`, `admin_identities`, `admin_roles`,
  `admin_permissions`, `admin_user_roles`, `admin_role_permissions`,
  `categories`, `media_assets`.
- Products and options: `products`, `product_images`, `bulk_pricing_tiers`,
  `fragrances`, `product_fragrances`, `product_customisation_options`.
- Inventory: `inventory_locations`, `inventory_balances`,
  `inventory_reservations`, `inventory_reservation_items`,
  `inventory_movements`.
- Orders and payments: `orders`, `order_addresses`, `order_items`,
  `payment_attempts`, `manual_payment_reviews`, `payment_webhook_events`,
  `order_status_history`, `refunds`.
- Fulfilment and content: `shipments`, `shipment_tracking_events`,
  `bulk_enquiries`, `bulk_enquiry_items`, `website_content`,
  `website_content_media`.

The view is `product_availability`. The extension is created in
[20261205225000_enable_btree_gist.js](../migrations/20261205225000_enable_btree_gist.js).
The other migration sources are
[20261205225100_admin_catalog_foundation.js](../migrations/20261205225100_admin_catalog_foundation.js),
[20261205225200_products_images_main_image.js](../migrations/20261205225200_products_images_main_image.js),
[20261205225300_pricing_fragrances_customisation.js](../migrations/20261205225300_pricing_fragrances_customisation.js),
[20261205225400_inventory_foundation.js](../migrations/20261205225400_inventory_foundation.js),
[20261205225500_orders_payment_core.js](../migrations/20261205225500_orders_payment_core.js),
[20261205225600_reservations_stock_movements.js](../migrations/20261205225600_reservations_stock_movements.js),
[20261205225700_webhooks_history_refunds.js](../migrations/20261205225700_webhooks_history_refunds.js),
[20261205225800_shipments_tracking.js](../migrations/20261205225800_shipments_tracking.js),
[20261205225900_bulk_enquiries.js](../migrations/20261205225900_bulk_enquiries.js),
[20261205230000_website_content.js](../migrations/20261205230000_website_content.js), and
[20261205230100_history_protection.js](../migrations/20261205230100_history_protection.js).

Existing business-history protections must remain intact. These include the
order, payment-attempt, webhook, and refund protection functions, plus
append-only or deletion-protection triggers on orders, order snapshots,
reservations, inventory movements, payment reviews, history, refunds,
shipments, and tracking events. `inventory_movements` permits receipt,
adjustment, order deduction, return, and correction types; its current
nonzero-delta constraint does not enforce a sign per movement type. This RBAC
design must not change stock transaction semantics.

## 2. Data model and authorization decisions

| Decision | Design | Reason and dependency |
|---|---|---|
| Classify roles | Add a constrained role class distinguishing primary roles, Staff job roles, and custom roles; add `is_system` for built-in role protection. | The existing role table has no classification. Existing rows must be explicitly classified before enforcement. |
| Built-in roles | Treat Owner, Admin, Staff, Inventory Staff, Order Staff, Fulfilment Staff, and Content Staff as built-in system roles. Keep the approved role keys in migration-controlled code. | Prevent role definitions or mappings from being silently changed in the admin UI. The keys must be confirmed against any live rows before migration. |
| Exactly one primary role | Add a non-null primary marker to role assignments; enforce at most one primary assignment per user with a partial unique index. Add a deferred constraint trigger that verifies exactly one primary assignment at transaction commit. | A unique index alone only enforces “at most one.” Deferred checking permits an atomic replacement or user-plus-role bootstrap within one transaction. |
| Staff job roles | Enforce at commit that a Staff job role is assigned only alongside the Staff primary role. Reject job roles for Owner or Admin. | Prevents incompatible assignments, including changes made through multi-row transactions. |
| Multiple roles | Preserve `admin_user_roles` and the existing permission-union behavior. A user’s effective permissions remain the union from all current role mappings. | Keeps the current authorization query model and supports a primary role plus secondary Staff or custom roles. |
| Permission definitions | Keep permission keys and descriptions migration-managed. The application role receives no direct insert, update, or delete access to `admin_permissions`. | No permission-definition seeds were found in migrations; this migration must not assume or invent them. |
| Custom roles | Permit custom role definitions only through Owner-authorized operations. Custom roles may use existing permission keys only and never count as a primary role. | Allows future specialization without creating permissions at runtime or displacing a required primary role. |
| Self-escalation | A grant/revoke operation must validate the actor’s active status and authority, prevent self-granting additional authority, and ensure the actor cannot grant permissions beyond the actor’s authority. | Frontend checks are insufficient. The operation must run transactionally on the server and be audited. Owner remains the only role administrator under the approved policy. |
| Assignment audit | Add an append-only audit table for role grants, revocations, and role-permission changes. Record actor, subject, role/permission, action, timestamp, reason/request reference, and before/after details where applicable. Write the audit row in the same transaction as the change. | Existing `granted_at` does not identify a grantor, and revocation deletes the assignment. Audit failure must roll back the mutation. |

Use a migration-controlled registry of the built-in role identifiers as the
stable reference for Owner, Admin, and Staff. Owner protection must not depend
solely on mutable display names or role keys. Application users must not be
able to edit the registry. A reviewed migration may alter it only while holding
the Owner guard and proving that the final state retains an active Owner.

### Legacy classification

Before adding non-null classification constraints, enumerate every existing
role key. Recognize only the approved built-in keys. Any other key is
unclassified and must stop the migration. An operator must explicitly classify
each such legacy role as custom or map it to an approved built-in role in a
separately reviewed data-reconciliation step. Do not automatically classify
unknown keys as custom. Also report all existing user-role assignments and
permission mappings for review; do not silently discard or replace them.

If existing users have zero or multiple proposed primary assignments, an
operator must select the intended primary role for each account before
constraints are enabled. If the deployed database has no active Owner, the
bootstrap must be completed through a separately reviewed, controlled
transaction before strict last-Owner enforcement is enabled. This integrity
migration does not create an Owner, any other role, or any permission.

## 3. Last-active-Owner protection and transactions

Protect the Owner invariant across all operations that could invalidate the
last active Owner:

- Disable, delete, or demote an active Owner; remove or replace that user’s
  primary Owner assignment; delete the Owner assignment or Owner role.
- Change the Owner role’s key, role class, system flag, or registry mapping.
- Change or delete system-role permission mappings in a way that removes Owner
  authority; delete or alter the permission definitions on which it depends.
- Truncate users, roles, assignments, permission mappings, or the built-in-role
  registry.
- Remove or change an Owner’s last usable sign-in identity. This is an
  availability safeguard, separate from the formal active-owner count.

Use a single guard row for global Owner-sensitive changes. Every authorized
operation must acquire/update that row **before** locking or mutating user,
role, assignment, or registry rows. Use a consistent lock order: guard row
first, then affected user and role rows in deterministic identifier order.
Database triggers provide a second line of defense for direct DML; the
application role must not have direct DML on these tables.

The final Owner check is performed after the proposed changes, in the same
transaction. It must reject a commit that leaves no active user whose primary
role matches the stable Owner role identifier. Owner replacement is one
transaction: establish the replacement’s active status and primary Owner
assignment, then demote or disable the outgoing Owner, and commit only if the
final state still has an active Owner. Deferred primary-role validation must
inspect final transaction state.

The guard must be a row update, not only an advisory lock. A shared row update
causes concurrent Owner-changing transactions to contend even under
Repeatable Read, where a stale snapshot after waiting on an advisory lock could
otherwise make a check unsafe. Expected behavior:

- **Read Committed:** the second transaction waits on the guard; its
  post-acquisition check observes the first transaction’s committed result and
  rejects an invalid removal.
- **Repeatable Read:** if the guard row changed after the transaction snapshot,
  PostgreSQL must abort the stale transaction with a serialization failure.
  The caller retries the complete operation; it must not catch the error and
  continue.
- **Serializable:** serialization failures are expected under conflicts and
  must likewise cause a full transaction retry. Test this behavior on
  PostgreSQL 18.

Never bypass the guard in migration-managed role changes. The schema owner and
migration principal are trusted DDL authorities and can ultimately alter or
disable triggers; that residual power is controlled operationally, not by a
trigger against the object owner.

## 4. Database role separation and ownership

| Role | Login and ownership model | Intended privileges |
|---|---|---|
| `beaulakrafts_schema_owner` | `NOLOGIN`; owns application tables, views, schemas created for trusted functions, and `SECURITY DEFINER` functions. No application session authenticates as this role. | Object ownership only; no need for role administration, database creation, or `BYPASSRLS`. |
| `beaulakrafts_rbac_migrator` | `NOLOGIN`; controlled migration group role. A separate, protected migration login is required to connect and assume this role. If migrations must alter schema-owner objects, migration membership must explicitly permit the reviewed `SET ROLE` path to the schema owner. | DDL only during reviewed migration sessions. This role is privileged: once it can assume the schema owner, it can change or disable protections. Limit membership, credential lifetime, and use. |
| `beaulakrafts_app` | Restricted `LOGIN` runtime role; owns no schema, table, function, or extension and is not a member of either owner/migrator role or `neon_superuser`. | Read only the authorization data required by current checks. Execute only approved authorization/assignment functions when implemented. No direct writes to role definitions, permission definitions, system mappings, or role-permission mappings; no DDL, `TRUNCATE`, trigger control, role administration, or ownership. |

Because `beaulakrafts_rbac_migrator` is `NOLOGIN`, `DATABASE_MIGRATOR_URL`
must authenticate as a separate login principal, not as that group role. That
login must not be used by the app. `DATABASE_APP_URL` must authenticate as
`beaulakrafts_app`. The runtime code’s username check is a useful guard against
reusing `neondb_owner`, but it cannot verify role memberships or other elevated
attributes; those require database-side inspection.

Transfer ownership of the 33 application tables listed above and
`product_availability` to `beaulakrafts_schema_owner`, plus existing
application trigger functions and newly created integrity/audit functions.
Keep `public.pgmigrations` owned by the controlled migration/schema-owner
principal. Inventory any additional objects from the live catalogs before
changing ownership. Do not transfer extension-owned objects or change the
`btree_gist` extension owner without a separate Neon-specific review. Inspect
the owner and privileges of the `public` schema; do not assume it can or should
be transferred from a Neon-managed role.

Current code needs read access to `admin_identities`, `admin_users`,
`admin_roles`, `admin_permissions`, `admin_user_roles`, and
`admin_role_permissions` for identity and permission checks. It does not
currently need to update `last_login_at` or mutate RBAC records. Grant only
additional table or function privileges required by implemented features.
Public product reads and future admin mutations are not a reason to grant broad
access preemptively.

Neon-specific dependencies to verify in the project:

- Neon documents SQL-created roles and role management, but this does not
  establish the current project’s memberships or permissions. Inspect all
  role attributes and membership options, including who may `SET ROLE`.
  [Neon role management](https://neon.com/docs/manage/roles) and
  [database access](https://neon.com/docs/manage/database-access).
- The supplied context says `neondb_owner` is a member of Neon’s internal
  `neon_superuser` role. Treat it as a controlled provisioning credential only;
  never place it in runtime or migration configuration after cutover. Confirm
  this state from the target branch before changing ownership.
- The direct Neon endpoint is appropriate for migration work; endpoint choice
  does not reduce a role’s privileges. Neon documents pooled connections as
  transaction-mode pooling:
  [connection pooling](https://neon.com/docs/connect/connection-pooling).
- Confirm the deployed PostgreSQL major version is 18 and inspect extension
  ownership/version. Neon’s supported extension list is
  [here](https://neon.com/docs/extensions/pg-extensions).

These are documented product capabilities, not proof that the proposed role
membership or ownership transfer succeeds on the current project/plan. Test
role creation, membership, `SET ROLE`, and ownership changes on a disposable
branch before production.

## 5. Safe function and trigger design

Use `SECURITY DEFINER` only for narrowly scoped operations that need to mutate
protected tables on behalf of the runtime. Every such function must:

- Be owned by `beaulakrafts_schema_owner`, which cannot log in.
- Use a fixed `search_path` containing only `pg_catalog` and a dedicated
  trusted private schema. Fully qualify references to application tables and
  sensitive functions. The app role must not create objects in the private
  schema or any schema on the function search path.
- Have default execution revoked from `PUBLIC`; grant execution only to the
  intended application or migration role. Do not grant the app execution on
  internal trigger/helper functions.
- Validate the actor is active and has current authority, validate target
  role/permission compatibility, acquire the Owner guard when relevant, write
  the audit event, and mutate assignments in one transaction.
- Reject invalid operations explicitly; never use exception handling that
  turns a failed check into success.

Trigger coverage must include row INSERT/UPDATE/DELETE paths and statement
TRUNCATE paths where relevant. Application privileges must deny `TRUNCATE` and
DDL regardless; triggers are defense in depth, not a substitute for grants.
Constraint triggers for exactly-one-primary and job-role compatibility should
be deferred to transaction commit so legitimate role replacement can finish in
a valid final state.

**Actor-authenticity limitation:** all app requests currently share one
PostgreSQL login. A function argument or session setting containing an admin
UUID is not cryptographic proof of the caller; a holder of the app credential
could forge it. The application must derive the actor from its authenticated
server session, never from client input, and is part of the trusted computing
base. If the database must independently prove actor identity, design and test
a verifiable signed actor assertion or a different database identity model
before claiming that audit attribution is tamper-proof.

## 6. Preflight and migration sequence

### Required preflight

1. Confirm target Neon project, branch, database, PostgreSQL version, migration
   ledger, and the discrepancy between repository migration documentation and
   the supplied applied-migration state.
2. Inventory every public object: table, view, sequence, routine, trigger,
   extension, schema, owner, ACL, default ACL, and migration-ledger object.
   Record all role attributes, membership grants/options, schema privileges,
   and any elevated-role membership. Verify the app login cannot assume
   owner/migrator roles.
3. Inventory all admin users, statuses, identities, role keys/classes,
   assignments, permissions, and role-permission mappings. Report unknown role
   keys and permission keys. Require an operator-approved mapping for every
   unclassified role; fail closed on unresolved rows.
4. Confirm each existing admin can be given exactly one intended primary
   role and that Staff job-role assignments match Staff primary status. Do not
   infer primary role from role names or grant dates.
5. Confirm the exact built-in Owner role and at least one active Owner. If
   roles or permissions are absent, bootstrap/seed them only through a
   separately reviewed procedure; this integrity migration does not seed them.
6. Confirm the target Owner’s sign-in identity remains usable and there is a
   documented recovery path that does not create public registration.
7. Check table sizes, locks, active traffic, extension state, and all existing
   history triggers. Validate that the planned data reconciliation will not
   violate current foreign keys or append-only protections.

### Recommended order

1. Create the restricted role model through a controlled Neon administrative
   session. Create a separate migration login; grant no elevated membership to
   the application login.
2. Test connection identity, role attributes, membership, and `SET ROLE` on a
   disposable branch. Populate `DATABASE_APP_URL` and `DATABASE_MIGRATOR_URL`
   with separate credentials without printing either URL.
3. Reconcile system roles, permission keys, and existing assignments using
   explicit operator decisions. Ensure an active Owner exists before enabling
   strict last-Owner enforcement.
4. Apply an additive expansion: role classification, primary markers, owner
   guard/registry, and append-only audit storage. Do not add seed rows here.
5. Backfill classifications and primary assignments from the approved
   reconciliation. Validate all rows before enforcing non-null/unique and
   deferred constraints.
6. Install protected mutation functions and triggers; preserve existing
   product-image, bulk-tier, order, payment, inventory, and shipment triggers.
7. Transfer ownership and apply least-privilege grants to all inventoried
   application objects. Keep extension ownership separate.
8. Test runtime and migration connections independently. Switch the app to the
   restricted runtime URL only after authorization reads and public storefront
   behavior pass. Remove the owner URL from application deployment settings.

Apply ownership, grant, and DDL changes in a reviewed maintenance window.
Metadata-only column additions may still take locks; backfills and constraint
validation can scan or lock populated tables. Choose index build strategy from
measured table sizes and migration-tool transaction behavior. Do not assume a
change is online merely because it is additive.

## 7. Verification checklist

Use read-only catalog/data checks after each phase. They should establish:

- Every remaining admin user has exactly one primary assignment; no user has
  multiple primaries.
- There is exactly one registry entry for each required built-in role, with
  expected system classification; no unclassified role remains.
- Staff job roles belong only to Staff-primary users; Owner/Admin users have
  none.
- At least one active user has the stable Owner primary role.
- Role-permission union behavior is unchanged and no mapping references a
  missing permission.
- The app login owns no objects, has no elevated role membership, cannot
  create/alter/drop objects, truncate protected tables, disable triggers, or
  directly write RBAC definitions/mappings.
- Only intended roles can execute privileged functions; no protected function
  remains executable by `PUBLIC`; every definer routine has the expected owner
  and fixed safe search path.
- All 33 app tables, the availability view, and migration ledger have approved
  owners and grants. Extension-owned objects remain under their approved
  owner.
- Existing history triggers remain enabled, and new integrity/audit triggers
  are enabled for their full operation scope.
- Each grant/revocation produces one immutable audit event in the same
  transaction; failed audit insertion rolls back the assignment change.
- Both connection URLs use distinct, intended login roles. The app URL is not
  `neondb_owner` and the app role has no membership in the migration or schema
  owner.

## 8. Required tests before production

Run on a disposable PostgreSQL 18 database or Neon branch with representative
data; no test in this document has been executed.

| Test | Expected result |
|---|---|
| Create Owner, Admin, and Staff with one primary role each | Commit succeeds. |
| Create a Staff user with Inventory Staff or another approved Staff job role | Commit succeeds. |
| Give an Admin or Owner a Staff job role | Rejected at commit. |
| Give a user zero or two primary roles | Rejected at commit; the transaction can replace a primary role atomically. |
| Add a custom role using an existing permission key | Owner-authorized operation succeeds; no new permission definition is created. |
| Assign an unknown permission key or let an unauthorized actor alter a mapping | Rejected. |
| App login directly inserts/updates/deletes RBAC definitions or mappings | Denied by privileges. |
| App login attempts DDL, `TRUNCATE`, trigger disable, or `SET ROLE` to owner/migrator | Denied. |
| Change/delete a built-in role or its permission mapping through the app | Denied. Reviewed migration changes remain possible only through the controlled migration path and still preserve an active Owner. |
| Disable, demote, delete, or remove the primary role from the last active Owner | Rejected. |
| Replace the current Owner with another active Owner in one transaction | Commit succeeds; the replacement remains active and primary Owner. |
| Remove the final usable identity from the last Owner | Rejected or requires a separately approved recovery path. |
| Run two sessions concurrently, each attempting to remove a different one of two active Owners | At most one removal commits; the other observes the new state or receives a retryable serialization failure. |
| Repeat the concurrent Owner test at Read Committed, Repeatable Read, and Serializable | No isolation level permits both transactions to leave zero active Owners; retry the entire aborted transaction. |
| Force audit insertion to fail during grant/revoke | The grant/revoke rolls back. Successful events are append-only and identify the acting admin and target. |
| Exercise product-image, bulk-tier, order, payment, inventory, and shipment integrity | Existing constraints and history protections continue to work. |

## 9. Rollback and stop conditions

Stop before enforcement if any preflight fails, an unknown role remains,
primary assignments are ambiguous, no active Owner exists, the Owner role
cannot be anchored, role membership/ownership cannot be verified, or the app
login can write protected tables or assume privileged roles.

Use a backup/restore or a reviewed forward-repair plan for production. A
destructive `down` that removes assignment/audit data is not an acceptable
rollback after role changes have been recorded. Before the application cutover,
new additive columns, tables, functions, and triggers may be removed only if
they have no live dependencies or audit records and the rollback is tested.
After cutover, prefer disabling the new application path and applying a
forward-fix; preserve audit records. Do not use the historical table-dropping
`down` migrations as a rollback strategy.

## 10. Unresolved assumptions and dependencies

- The live database contents, role keys, permission keys, memberships, object
  owners, ACLs, schema owner, extension owner, and migration ledger have not
  been independently inspected.
- The supplied `neondb_owner` membership in `neon_superuser` and the 34-table
  count require confirmation against the exact Neon branch.
- The approved built-in role keys, custom-role policy, permission catalogue,
  active Owner, and existing assignment backfill require operator confirmation.
- A separate login principal for migrations is required because the requested
  migrator role is `NOLOGIN`. Its membership and ability to assume the
  schema-owner role must be tested on Neon.
- A single shared application login cannot provide database-verified
  end-user identity by itself. Audit actor authenticity depends on the trusted
  application session unless a signed assertion or per-user database identity
  is adopted.
- Ownership of the `public` schema and extension-owned objects may be subject
  to Neon-managed privileges. Do not transfer them without a successful
  disposable-branch rehearsal.
- No migration SQL, seed data, role provisioning, or PostgreSQL test has been
  prepared or executed by this design.
