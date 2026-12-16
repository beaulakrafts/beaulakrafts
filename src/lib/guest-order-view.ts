import { fetchCheckoutJson } from "./checkout-fetch.ts";

export type GuestOrderItem = { name: string; quantity: number; unitPrice: string; lineTotal: string };
export type GuestOrder = {
  orderNumber: string; status: string; subtotal: string;
  items: GuestOrderItem[];
  quote: { id: string; amount: string; total: string; expiresAt: string; accepted: boolean } | null;
};
export type GuestConfirmation = {
  orderNumber: string; status: string; paymentStatus: string; total: string | null; paid: boolean;
  items: GuestOrderItem[];
  shipments: { carrier: string; number: string | null; url: string | null }[];
};

// The steps a customer sees, and how far along their order is.
export const ORDER_STEPS = ["Paid", "Being packed", "Shipped", "Delivered"];
export const orderStep = (status: string) =>
  ({ paid: 0, processing: 1, partially_shipped: 1, shipped: 2, delivered: 3 })[status] ?? -1;

export async function deriveConfirmationToken(token: string) {
  const bytes = new TextEncoder().encode(`beaulakrafts-confirmation-v1:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function requestConfirmation(readToken: string, signal: AbortSignal) {
  return fetchCheckoutJson("/api/public/checkout/payment/confirmation", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${readToken}` },
    body: JSON.stringify({}),
  }, signal);
}

export function requestGuestOrder(token: string, signal: AbortSignal) {
  return fetchCheckoutJson("/api/public/checkout/order-access", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "view" }),
  }, signal);
}

export const needsReview = (confirmation: GuestConfirmation) =>
  !confirmation.paid && (confirmation.paymentStatus === "manual_review" || confirmation.status === "manual_payment_review");
