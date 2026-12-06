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
