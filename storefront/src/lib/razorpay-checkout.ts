import { fetchCheckoutJson } from "./checkout-fetch.ts";

type PaymentResult = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RazorpayWidget = { open: () => void };
type RazorpayWindow = Window & { Razorpay?: new (options: Record<string, unknown>) => RazorpayWidget };
export type PaymentContact = { name?: string; email?: string; contact?: string };

// Set once Razorpay reports success, so the order page waits for confirmation
// instead of offering to pay again.
export const PAYMENT_SUBMITTED_KEY = "beaulakrafts-payment-submitted";

export class PaymentStartError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function loadRazorpay() {
  const page = window as RazorpayWindow;
  if (page.Razorpay) return page.Razorpay;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("The payment window could not be loaded. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  if (!page.Razorpay) throw new Error("The payment window could not be loaded. Please try again.");
  return page.Razorpay;
}

// Opens Razorpay for a saved order. Resolves "submitted" when Razorpay reports a
// payment, or "closed" when the customer leaves without one. The server decides
// whether the order is paid; this result only chooses what to show.
export async function payForOrder(token: string, contact: PaymentContact = {}): Promise<"submitted" | "closed"> {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const Checkout = await loadRazorpay();
  const response = await fetchCheckoutJson("/api/public/checkout/payment", {
    method: "POST", cache: "no-store", headers, body: JSON.stringify({ action: "initiate" }),
  }, new AbortController().signal, 25_000);
  const order = response.data as {
    error?: string; keyId: string; providerOrderId: string; amount: number; currency: string;
    secondsLeft?: number | null;
  };
  if (!response.ok) throw new PaymentStartError(order.error || "Payment could not be started.", response.status);
  return new Promise((resolve) => {
    new Checkout({
      key: order.keyId, order_id: order.providerOrderId, amount: order.amount, currency: order.currency,
      name: "BeaulaKrafts", prefill: contact, theme: { color: "#321b2b" },
      ...(order.secondsLeft ? { timeout: Math.max(60, order.secondsLeft - 30) } : {}),
      handler: (payment: PaymentResult) => {
        void fetchCheckoutJson("/api/public/checkout/payment", {
          method: "POST", cache: "no-store", headers,
          body: JSON.stringify({ action: "verify", paymentId: payment.razorpay_payment_id,
            providerOrderId: payment.razorpay_order_id, signature: payment.razorpay_signature }),
        }, new AbortController().signal).catch(() => undefined).finally(() => resolve("submitted"));
      },
      // Razorpay keeps its window open after a failed try so the customer can retry there.
      modal: { ondismiss: () => resolve("closed") },
    }).open();
  });
}
