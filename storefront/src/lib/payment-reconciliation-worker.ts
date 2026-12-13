import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { OrderValidationError } from "./order-validation.ts";
import { nextAutomaticPayment, reconcilePaymentAutomatically } from "./payment-reconciliation.ts";
import { RazorpayUnavailable, type RazorpayReconciliationProvider } from "./razorpay.ts";

export async function runPaymentReconciliationBatch(
  pool: CheckoutPool, provider: RazorpayReconciliationProvider,
) {
  const candidate = await checkoutTransaction(pool, (client) => nextAutomaticPayment(client));
  if (!candidate) return { processed: 0, failed: 0 };
  try {
    const result = await reconcilePaymentAutomatically(pool, candidate.orderId, provider);
    return { processed: result ? 1 : 0, failed: 0 };
  } catch (error) {
    if (!(error instanceof RazorpayUnavailable) && !(error instanceof OrderValidationError)) throw error;
    console.error("Automated payment reconciliation requires retry or manual review.");
    return { processed: 1, failed: 1 };
  }
}
