import { createHmac, timingSafeEqual } from "node:crypto";

// Refund webhooks are recorded (provider_refund_events) and every refund sends the
// order to manual payment review, so provider payments may be enabled. Payments
// still require CHECKOUT_ORDER_CREATION_ENABLED, CHECKOUT_PAYMENT_ENABLED and
// RAZORPAY_WEBHOOK_ENABLED to be "true".
export const REFUND_RECONCILIATION_READY: boolean = true;

export class RazorpayUnavailable extends Error {
  constructor() {
    super("Payment is temporarily unavailable. Please try again or contact support.");
  }
}

export class RazorpayConflict extends RazorpayUnavailable {}

function matchesHmac(secret: string, value: string | Buffer, signature: unknown) {
  if (!secret || typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(value).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function verifyCheckoutSignature(secret: string, orderId: string, paymentId: string, signature: unknown) {
  return matchesHmac(secret, `${orderId}|${paymentId}`, signature);
}

export function verifyWebhookSignature(secret: string, body: Buffer, signature: unknown) {
  return matchesHmac(secret, body, signature);
}

export type ProviderOrder = { id: string; receipt: string; amount: number; currency: string; status?: string };
export type ProviderPayment = { id: string; orderId: string; amount: number; currency: string; status: string };

function isProviderOrder(value: unknown): value is ProviderOrder {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && /^order_[A-Za-z0-9]+$/.test(row.id) &&
    typeof row.receipt === "string" && Number.isSafeInteger(row.amount) &&
    typeof row.currency === "string";
}

export type RazorpayProvider = {
  createOrder: (receipt: string, amount: number) => Promise<ProviderOrder>;
  findOrder: (receipt: string, amount: number, knownId?: string | null) => Promise<ProviderOrder | null>;
  orderPayments: (orderId: string) => Promise<ProviderPayment[]>;
};
export type RazorpayReconciliationProvider = Pick<RazorpayProvider, "findOrder" | "orderPayments">;

export class RazorpayClient implements RazorpayProvider {
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly fetcher: typeof fetch;

  constructor(keyId: string, keySecret: string, fetcher = fetch) {
    if (!keyId.trim() || !keySecret.trim() || /[\r\n:]/.test(keyId) || /[\r\n]/.test(keySecret)) {
      throw new RazorpayUnavailable();
    }
    this.keyId = keyId;
    this.keySecret = keySecret;
    this.fetcher = fetcher;
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new RazorpayUnavailable()); }, 10_000);
    });
    try {
      return await Promise.race([timeout, (async () => {
        const response = await this.fetcher(`https://api.razorpay.com/v1/${path}`, {
          ...init, signal: controller.signal, cache: "no-store", redirect: "error",
          headers: {
            Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`,
            "Content-Type": "application/json",
          },
        });
        if (!response.ok || !response.body) throw new RazorpayUnavailable();
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 65536) {
            await reader.cancel();
            throw new RazorpayUnavailable();
          }
          chunks.push(value);
        }
        return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
      })()]);
    } catch {
      throw new RazorpayUnavailable();
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async createOrder(receipt: string, amount: number) {
    const result = await this.request("orders", {
      method: "POST", body: JSON.stringify({ receipt, amount, currency: "INR", partial_payment: false }),
    });
    if (!isProviderOrder(result) || result.receipt !== receipt || result.amount !== amount ||
        result.currency !== "INR" || result.status !== "created") {
      throw new RazorpayUnavailable();
    }
    return result;
  }

  // Razorpay's receipt search can miss an order for many seconds after it is created,
  // so an order whose ID is already saved is read directly.
  async findOrder(receipt: string, amount: number, knownId?: string | null) {
    if (knownId) {
      if (!/^order_[A-Za-z0-9]+$/.test(knownId)) throw new RazorpayUnavailable();
      const order = await this.request(`orders/${knownId}`);
      if (!isProviderOrder(order) || !["created", "attempted", "paid"].includes(order.status ?? "")) {
        throw new RazorpayUnavailable();
      }
      if (order.id !== knownId || order.receipt !== receipt || order.amount !== amount || order.currency !== "INR") {
        throw new RazorpayConflict();
      }
      return order;
    }
    const result = await this.request(`orders?${new URLSearchParams({ receipt, count: "100" })}`);
    if (!result || typeof result !== "object" || !Array.isArray((result as { items?: unknown }).items)) {
      throw new RazorpayUnavailable();
    }
    const collection = result as { count?: unknown; items: unknown[] };
    const items = collection.items;
    if (collection.count !== items.length || items.length >= 100) throw new RazorpayUnavailable();
    if (items.some((item) => !isProviderOrder(item))) throw new RazorpayUnavailable();
    const matches = items.filter(isProviderOrder).filter((item) => item.receipt === receipt);
    if (matches.length > 1 || (matches[0] && (matches[0].amount !== amount || matches[0].currency !== "INR"))) {
      throw new RazorpayConflict();
    }
    if (matches[0] && !["created", "attempted", "paid"].includes(matches[0].status ?? "")) {
      throw new RazorpayUnavailable();
    }
    return matches[0] ?? null;
  }

  async orderPayments(orderId: string): Promise<ProviderPayment[]> {
    if (!/^order_[A-Za-z0-9]+$/.test(orderId)) throw new RazorpayUnavailable();
    const result = await this.request(`orders/${orderId}/payments`);
    if (!result || typeof result !== "object") throw new RazorpayUnavailable();
    const collection = result as { count?: unknown; items?: unknown };
    if (!Array.isArray(collection.items) || collection.count !== collection.items.length) throw new RazorpayUnavailable();
    return collection.items.map((item: unknown) => {
      if (!item || typeof item !== "object") throw new RazorpayUnavailable();
      const payment = item as Record<string, unknown>;
      if (typeof payment.id !== "string" || !/^pay_[A-Za-z0-9]+$/.test(payment.id) ||
          payment.order_id !== orderId || !Number.isSafeInteger(payment.amount) ||
          typeof payment.currency !== "string" ||
          typeof payment.status !== "string" ||
          !["created", "authorized", "captured", "refunded", "failed"].includes(payment.status) ||
          (payment.status === "captured" &&
            (!Number.isSafeInteger(payment.amount_refunded) || payment.amount_refunded !== 0))) {
        throw new RazorpayUnavailable();
      }
      return { id: payment.id, orderId, amount: payment.amount as number,
        currency: payment.currency, status: payment.status };
    });
  }
}
