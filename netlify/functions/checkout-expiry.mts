import { Pool } from "pg";
import { strictDatabaseUrl } from "../../src/lib/database-url.ts";
import { warnOwner } from "../../src/lib/owner-warning.ts";
import { runCheckoutExpiryBatch } from "../../src/lib/checkout-expiry-worker.ts";

async function checkoutExpiry() {
  if (process.env.CHECKOUT_EXPIRY_ENABLED !== "true") return;
  const connectionString = process.env.DATABASE_APP_URL;
  if (!connectionString) {
    throw new Error("Restricted checkout database credentials are required.");
  }
  let url: URL;
  let username: string;
  try {
    url = new URL(connectionString);
    username = decodeURIComponent(url.username);
    decodeURIComponent(url.password);
    decodeURIComponent(url.hostname);
    decodeURI(url.pathname);
  } catch (error) {
    if (!(error instanceof TypeError) && !(error instanceof URIError)) throw error;
    throw new Error("Restricted checkout database credentials are required.");
  }
  if ((url.protocol !== "postgres:" && url.protocol !== "postgresql:") || !url.hostname ||
      username !== "beaulakrafts_app" ||
      url.searchParams.getAll("user").some((user) => user !== "" && user !== "beaulakrafts_app")) {
    throw new Error("Restricted checkout database credentials are required.");
  }
  const pool = new Pool({ connectionString: strictDatabaseUrl(connectionString), max: 1, connectionTimeoutMillis: 20_000, statement_timeout: 3000 });
  try {
    const result = await runCheckoutExpiryBatch(pool, 150);
    await pool.query(
      `DELETE FROM checkout_rate_limits WHERE (scope, subject_hash) IN (
         SELECT scope, subject_hash FROM checkout_rate_limits
         WHERE window_started_at < clock_timestamp() - interval '1 day'
         ORDER BY window_started_at LIMIT 500
       )`,
    );
    await pool.query("DELETE FROM customer_login_codes WHERE created_at < clock_timestamp() - interval '1 day'");
    await pool.query("DELETE FROM customer_sessions WHERE expires_at < clock_timestamp()");
    console.log("Checkout expiry run.", result);
  } catch (error) {
    await warnOwner("scheduledJob");
    throw error;
  } finally {
    await pool.end();
  }
}

export default checkoutExpiry;
