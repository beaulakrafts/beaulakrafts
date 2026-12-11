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
