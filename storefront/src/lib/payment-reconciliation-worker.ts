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
