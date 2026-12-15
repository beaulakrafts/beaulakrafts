import { readCartState, writeCart, type CartCustomisation } from "./cart.ts";

export type CheckoutItem = { productId: string; quantity: number; customisation?: CartCustomisation };
type PendingAttempt = {
  state: "pending";
  key: string;
  fingerprint: string;
  items: CheckoutItem[];
  expectedPrices: Record<string, string>;
  uncertain: boolean;
  accessToken?: string;
};
type ConfirmedAttempt = {
  state: "confirmed";
  orderNumber: string;
  status: string;
  paymentStatus: string;
  cartCleared: boolean;
  accessToken?: string;
  items?: CheckoutItem[];
};
export type CheckoutAttempt = PendingAttempt | ConfirmedAttempt;

export const CHECKOUT_ATTEMPT_KEY = "beaulakrafts-checkout-attempt";
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function readCheckoutAttempt(): CheckoutAttempt | null {
  const raw = window.localStorage.getItem(CHECKOUT_ATTEMPT_KEY);
  if (raw === null) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("Saved checkout information is unreadable. Contact us before placing another order."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Saved checkout information is invalid. Contact us before placing another order.");
  }
  const attempt = value as Record<string, unknown>;
  if (attempt.state === "confirmed" && typeof attempt.orderNumber === "string" && attempt.orderNumber.length > 0 &&
      typeof attempt.status === "string" && typeof attempt.paymentStatus === "string" && typeof attempt.cartCleared === "boolean" &&
      (attempt.items === undefined || Array.isArray(attempt.items)) &&
      (attempt.accessToken === undefined ||
       (typeof attempt.accessToken === "string" && /^[0-9a-f]{64}$/.test(attempt.accessToken)))) {
    return attempt as ConfirmedAttempt;
  }
  if (attempt.state === "pending" && typeof attempt.key === "string" && uuidV4.test(attempt.key) &&
      typeof attempt.fingerprint === "string" && /^[0-9a-f]{64}$/.test(attempt.fingerprint) &&
      attempt.expectedPrices !== null && typeof attempt.expectedPrices === "object" && !Array.isArray(attempt.expectedPrices) &&
      Object.entries(attempt.expectedPrices).every(([id, price]) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) &&
        typeof price === "string" && /^\d+\.\d{2}$/.test(price)) &&
      typeof attempt.uncertain === "boolean" && Array.isArray(attempt.items) && attempt.items.length > 0 &&
      (attempt.accessToken === undefined || (typeof attempt.accessToken === "string" && /^[0-9a-f]{64}$/.test(attempt.accessToken))) &&
      attempt.items.every((item: unknown) => item && typeof item === "object" &&
        typeof (item as CheckoutItem).productId === "string" &&
        Number.isSafeInteger((item as CheckoutItem).quantity) && (item as CheckoutItem).quantity > 0)) {
    return attempt as PendingAttempt;
  }
  throw new Error("Saved checkout information is invalid. Contact us before placing another order.");
}

export function saveCheckoutAttempt(attempt: CheckoutAttempt) {
  window.localStorage.setItem(CHECKOUT_ATTEMPT_KEY, JSON.stringify(attempt));
}

export function clearCheckoutAttempt() {
  window.localStorage.removeItem(CHECKOUT_ATTEMPT_KEY);
}

export async function checkoutFingerprint(body: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function withCheckoutLock<T>(work: () => Promise<T>): Promise<T> {
  if (!navigator.locks || !crypto.subtle || !crypto.randomUUID) {
    throw new Error("Your browser cannot safely submit checkout. Please use an up-to-date browser over HTTPS.");
  }
  return navigator.locks.request("beaulakrafts-guest-checkout", { ifAvailable: true }, (lock) => {
    if (!lock) throw new Error("Checkout is already in progress in another tab.");
    return work();
  });
}

export function removePurchasedItems(purchased: CheckoutItem[]): boolean {
  const current = readCartState();
  if (current.integrity) throw new Error("Your cart needs review; purchased items could not be removed.");
  const next = current.items.filter((item) => {
    const matches = purchased.filter((entry) => entry.productId.toLowerCase() === item.productId.toLowerCase());
    const currentCount = current.items.filter((entry) => entry.productId.toLowerCase() === item.productId.toLowerCase()).length;
    return matches.length !== 1 || currentCount !== 1 || matches[0].quantity !== item.quantity ||
      JSON.stringify(matches[0].customisation ?? {}) !== JSON.stringify(item.customisation ?? {});
  });
  if (next.length !== current.items.length) writeCart(next);
  const remaining = new Set(purchased.map((item) => item.productId.toLowerCase()));
  return !next.some((item) => remaining.has(item.productId.toLowerCase()));
}
