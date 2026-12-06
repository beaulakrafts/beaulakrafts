import "server-only";

import { Pool } from "pg";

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
  globalForPg.beaulakraftsAppPgPool ?? new Pool({ connectionString });

globalForPg.beaulakraftsAppPgPool = db;
