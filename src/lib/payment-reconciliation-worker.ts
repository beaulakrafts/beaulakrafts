import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { OrderValidationError } from "./order-validation.ts";
import { nextAutomaticPayment, reconcilePaymentAutomatically } from "./payment-reconciliation.ts";
import { RazorpayUnavailable, type RazorpayReconciliationProvider } from "./razorpay.ts";

// Runs every 30 minutes, so each run works through several payments but stops
// well inside Netlify's 30-second limit for scheduled functions.
export async function runPaymentReconciliationBatch(
  pool: CheckoutPool, provider: RazorpayReconciliationProvider, limit = 10, budgetMs = 12_000,
) {
  const started = Date.now();
  let processed = 0;
  let failed = 0;
  for (let i = 0; i < limit && Date.now() - started < budgetMs; i++) {
    const candidate = await checkoutTransaction(pool, (client) => nextAutomaticPayment(client));
    if (!candidate) break;
    try {
      const result = await reconcilePaymentAutomatically(pool, candidate.orderId, provider);
      if (!result) break;
      processed++;
    } catch (error) {
      if (!(error instanceof RazorpayUnavailable) && !(error instanceof OrderValidationError)) throw error;
      console.error("Automated payment reconciliation requires retry or manual review.");
      processed++;
      failed++;
      break;
    }
  }
  return { processed, failed };
}

// Only payments whose stock hold ended over five minutes ago, so one check can free
// the stock. Newest first: the oldest may be waiting for the owner to review them.
export async function releaseAbandonedPayments(
  pool: CheckoutPool, provider: RazorpayReconciliationProvider, limit = 10, budgetMs = 8_000,
) {
  const started = Date.now();
  const { rows } = await checkoutTransaction(pool, (client) => client.query(
    `SELECT r.order_id FROM inventory_reservations r
     JOIN razorpay_order_initiations i ON i.payment_attempt_id = r.payment_attempt_id
     WHERE r.status = 'active' AND r.expires_at <= clock_timestamp() - interval '5 minutes'
     ORDER BY r.expires_at DESC LIMIT $1`, [limit],
  ));
  let checked = 0;
  for (const { order_id: orderId } of rows) {
    if (Date.now() - started >= budgetMs) break;
    try {
      if (await reconcilePaymentAutomatically(pool, orderId as string, provider)) checked++;
    } catch (error) {
      // Razorpay is down, or another check has this payment. The half-hourly job tries again.
      if (error instanceof RazorpayUnavailable) break;
      if (!(error instanceof OrderValidationError)) throw error;
    }
  }
  return { checked };
}
