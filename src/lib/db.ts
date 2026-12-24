import "server-only";

import { Pool } from "pg";
import { strictDatabaseUrl } from "./database-url.ts";

const connectionString = process.env.DATABASE_APP_URL;

if (!connectionString) {
  throw new Error("DATABASE_APP_URL is required for server-side database access.");
}

if (decodeURIComponent(new URL(connectionString).username) === "neondb_owner") {
  throw new Error("The runtime database connection must not use neondb_owner.");
}

const globalForPg = globalThis as typeof globalThis & {
  beaulakraftsAppPgPool?: Pool;
};

export const db =
  globalForPg.beaulakraftsAppPgPool ?? new Pool({
    connectionString: strictDatabaseUrl(connectionString),
    // A stuck request gives up instead of holding the shop. Neon's pooler ignores
    // statement_timeout, so the limit is kept on this side.
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });

globalForPg.beaulakraftsAppPgPool = db;
