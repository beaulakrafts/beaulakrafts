import { Pool } from "pg";
import { strictDatabaseUrl } from "../../src/lib/database-url.ts";
import { warnOwner } from "../../src/lib/owner-warning.ts";
import { sendOrderEmails } from "../../src/lib/customer-emails.ts";
import { runPaymentReconciliationBatch } from "../../src/lib/payment-reconciliation-worker.ts";
import { RazorpayClient, REFUND_RECONCILIATION_READY } from "../../src/lib/razorpay.ts";

async function paymentReconciliation() {
  if (process.env.PAYMENT_RECONCILIATION_ENABLED !== "true") return;
  if (!REFUND_RECONCILIATION_READY) throw new Error("Refund reconciliation is not ready.");
  const connectionString = process.env.DATABASE_APP_URL;
  if (!connectionString || decodeURIComponent(new URL(connectionString).username) === "neondb_owner") {
    throw new Error("Restricted checkout database credentials are required.");
  }
  const provider = new RazorpayClient(process.env.RAZORPAY_KEY_ID ?? "", process.env.RAZORPAY_KEY_SECRET ?? "");
  const pool = new Pool({ connectionString: strictDatabaseUrl(connectionString), max: 1, connectionTimeoutMillis: 20_000, statement_timeout: 3000 });
  try {
    const result = await runPaymentReconciliationBatch(pool, provider);
    console.log("Payment reconciliation run.", result);
  } catch (error) {
    await warnOwner("scheduledJob");
    throw error;
  } finally {
    // Also after a failed run: a paid order must still reach the owner.
    console.log("Order emails run.", await sendOrderEmails(pool));
    await pool.end();
  }
}

export default paymentReconciliation;
