import { REFUND_RECONCILIATION_READY } from "./razorpay.ts";

// Online checkout is shown only when every server gate for paying is open,
// matching the payment route; otherwise customers order by WhatsApp.
export function isOnlineCheckoutEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return REFUND_RECONCILIATION_READY &&
    env.CHECKOUT_ORDER_CREATION_ENABLED === "true" &&
    env.CHECKOUT_PAYMENT_ENABLED === "true" &&
    env.RAZORPAY_WEBHOOK_ENABLED === "true";
}
