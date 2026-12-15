import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { RazorpayClient, RazorpayConflict, REFUND_RECONCILIATION_READY, verifyCheckoutSignature, verifyWebhookSignature } from "../src/lib/razorpay.ts";
import { handleGatedRazorpayWebhook, handleRazorpayWebhook } from "../src/lib/razorpay-request.ts";

test("checkout and webhook signatures require the correct secret and exact payload", () => {
  const checkout = createHmac("sha256", "secret").update("order_abc|pay_abc").digest("hex");
  assert.equal(verifyCheckoutSignature("secret", "order_abc", "pay_abc", checkout), true);
  assert.equal(verifyCheckoutSignature("secret", "order_other", "pay_abc", checkout), false);
  assert.equal(verifyCheckoutSignature("secret", "order_abc", "pay_abc", "bad"), false);
  const body = Buffer.from('{"event":"payment.captured"}');
  const webhook = createHmac("sha256", "webhook").update(body).digest("hex");
  assert.equal(verifyWebhookSignature("webhook", body, webhook), true);
  assert.equal(verifyWebhookSignature("webhook", Buffer.from(`${body} `), webhook), false);
  assert.equal(verifyWebhookSignature("wrong", body, webhook), false);
});

test("webhook rejects invalid signatures before accessing the database", async () => {
  const request = new Request("https://store.example.test/webhook", {
    method: "POST", headers: { "x-razorpay-signature": "0".repeat(64) }, body: "{}",
  });
  const result = await handleRazorpayWebhook(request, { connect: () => { throw new Error("unexpected database access"); } }, "secret");
  assert.equal(result.status, 401);
});

test("disabled webhook returns retryable failure before reading the body or accessing the database", async () => {
  const request = new Request("https://store.example.test/webhook", {
    method: "POST", body: "{}",
  });
  const result = await handleGatedRazorpayWebhook(
    request, { connect: () => { throw new Error("unexpected database access"); } }, "secret", false,
  );
  assert.equal(result.status, 503);
  assert.equal(request.bodyUsed, false);
  const enabled = await handleGatedRazorpayWebhook(
    new Request("https://store.example.test/webhook", { method: "POST", body: "{}" }),
    { connect: () => { throw new Error("unexpected database access"); } }, "secret", true,
  );
  assert.equal(enabled.status, 401);
});

test("malformed signed refund events are rejected", async () => {
  const body = JSON.stringify({ event: "refund.processed" });
  const signature = createHmac("sha256", "webhook-secret").update(body).digest("hex");
  const request = new Request("https://store.example.test/webhook", {
    method: "POST", headers: {
      "x-razorpay-event-id": "evt_refund",
      "x-razorpay-signature": signature,
    }, body,
  });
  const response = await handleRazorpayWebhook(
    request, { connect: () => { throw new Error("unexpected database access"); } }, "webhook-secret",
  );
  assert.equal(response.status, 400);
});

test("payment route requires refund readiness and all feature gates before provider access", async () => {
  const source = readFileSync(new URL("../src/app/api/public/checkout/payment/route.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  for (const flags of [
    {},
    { CHECKOUT_ORDER_CREATION_ENABLED: "true", CHECKOUT_PAYMENT_ENABLED: "true" },
    { CHECKOUT_ORDER_CREATION_ENABLED: "true", CHECKOUT_PAYMENT_ENABLED: "TRUE", RAZORPAY_WEBHOOK_ENABLED: "true" },
    { CHECKOUT_ORDER_CREATION_ENABLED: "true", CHECKOUT_PAYMENT_ENABLED: "true", RAZORPAY_WEBHOOK_ENABLED: "true" },
  ]) for (const refundReady of [false, true]) {
    let providerCalls = 0;
    const mocks = {
      "@/lib/db": { db: {} },
      "@/lib/admin-api": { isSameOrigin: () => true, originRejected: () => new Response(null, { status: 403 }) },
      "@/lib/checkout-rate-limit-response": { checkoutRateLimitResponse: async () => null },
      "@/lib/razorpay": {
        RazorpayClient: class { constructor() { providerCalls++; } },
        RazorpayUnavailable: class extends Error {},
        REFUND_RECONCILIATION_READY: refundReady,
      },
      "@/lib/razorpay-request": { handleRazorpayGuestRequest: async () => new Response(null, { status: 204 }) },
    };
    const exports = {};
    vm.runInNewContext(code, {
      exports, require: (name) => mocks[name], process: { env: flags }, Response,
    });
    const response = await exports.POST(new Request("https://store.example.test/payment", { method: "POST" }));
    const enabled = refundReady && flags.CHECKOUT_ORDER_CREATION_ENABLED === "true" &&
      flags.CHECKOUT_PAYMENT_ENABLED === "true" && flags.RAZORPAY_WEBHOOK_ENABLED === "true";
    assert.equal(response.status, enabled ? 204 : 503);
    assert.equal(providerCalls, enabled ? 1 : 0);
  }
  assert.equal(REFUND_RECONCILIATION_READY, true);
});

test("webhook route stays disabled when refund reconciliation is not ready", async () => {
  const source = readFileSync(new URL("../src/app/api/public/checkout/payment/webhook/route.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  const mocks = {
    "@/lib/db": { db: {} },
    "@/lib/razorpay": { REFUND_RECONCILIATION_READY: false },
    "@/lib/razorpay-request": { handleGatedRazorpayWebhook: (_request, _pool, _secret, enabled) => new Response(null, { status: enabled ? 200 : 503 }) },
  };
  vm.runInNewContext(code, {
    exports, require: (name) => mocks[name], process: { env: { RAZORPAY_WEBHOOK_ENABLED: "true" } }, Response,
  });
  assert.equal((await exports.POST(new Request("https://store.example.test/webhook", { method: "POST" }))).status, 503);
});

test("admin and automated reconciliation cannot bypass refund readiness", async () => {
  const compile = (path) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const admin = {};
  const permissions = [];
  const adminMocks = {
    "@/lib/admin-api": { isSameOrigin: () => true, originRejected: () => new Response(null, { status: 403 }) },
    "@/lib/admin-auth": { requirePermission: async (name) => { permissions.push(name); return { adminUserId: "admin" }; } },
    "@/lib/db": { db: {} },
    "@/lib/order-catalog": {},
    "@/lib/payment-reconciliation": { reconcilePayment: () => { throw new Error("Unexpected reconciliation."); } },
    "@/lib/razorpay": { REFUND_RECONCILIATION_READY: false, RazorpayClient: class { constructor() { throw new Error("Unexpected provider."); } } },
  };
  vm.runInNewContext(compile("../src/app/api/admin/orders/[id]/payment-reconciliation/route.ts"), {
    exports: admin, require: (name) => adminMocks[name], Response,
  });
  const response = await admin.POST(new Request("https://store.example.test/admin", { method: "POST" }),
    { params: Promise.resolve({ id: "order" }) });
  assert.equal(response.status, 503);
  assert.deepEqual(permissions, ["orders.view", "payments.review"]);
  const worker = {};
  const workerMocks = {
    pg: { Pool: class { constructor() { throw new Error("Unexpected database."); } } },
    "../../src/lib/payment-reconciliation-worker.ts": {},
    "../../src/lib/razorpay.ts": { REFUND_RECONCILIATION_READY: false },
  };
  vm.runInNewContext(compile("../netlify/functions/payment-reconciliation.mts"), {
    exports: worker, require: (name) => workerMocks[name],
    process: { env: { PAYMENT_RECONCILIATION_ENABLED: "true" } },
  });
  await assert.rejects(worker.default(), /Refund reconciliation is not ready/);
});

test("provider creates an INR order with the server amount and verifies the returned order", async () => {
  let sent;
  const client = new RazorpayClient("key_test", "secret", async (_url, init) => {
    sent = JSON.parse(init.body);
    return Response.json({ id: "order_123", receipt: "receipt-1", amount: 34720, currency: "INR", status: "created" });
  });

  assert.equal((await client.createOrder("receipt-1", 34720)).id, "order_123");
  assert.deepEqual(sent, { receipt: "receipt-1", amount: 34720, currency: "INR", partial_payment: false });
  await assert.rejects(client.createOrder("receipt-1", 1));
});

test("reconciliation accepts only complete payments for the requested provider order", async () => {
  let url;
  const payment = { id: "pay_123", order_id: "order_123", amount: 34720, amount_refunded: 0, currency: "INR", status: "captured", email: "private@example.test" };
  let result = { count: 1, items: [payment] };
  const client = new RazorpayClient("key_test", "secret", async (requested) => {
    url = requested;
    return Response.json(result);
  });

  assert.deepEqual(await client.orderPayments("order_123"), [
    { id: "pay_123", orderId: "order_123", amount: 34720, currency: "INR", status: "captured" },
  ]);
  assert.equal(url, "https://api.razorpay.com/v1/orders/order_123/payments");
  result = { count: 2, items: [payment] };
  await assert.rejects(client.orderPayments("order_123"));
  result = { count: 1, items: [{ ...payment, order_id: "order_other" }] };
  await assert.rejects(client.orderPayments("order_123"));
  result = { count: 1, items: [{ ...payment, amount_refunded: 100 }] };
  await assert.rejects(client.orderPayments("order_123"));
  result = { count: 1, items: [{ ...payment, amount_refunded: undefined }] };
  await assert.rejects(client.orderPayments("order_123"));
});

test("a newly created provider order must not already be paid", async () => {
  const client = new RazorpayClient("key_test", "secret", async () => Response.json({
    id: "order_123", receipt: "receipt-1", amount: 34720, currency: "INR", status: "paid",
  }));
  await assert.rejects(client.createOrder("receipt-1", 34720));
});

test("conflicting receipt matches are distinguished from provider outages", async () => {
  const order = { id: "order_123", receipt: "receipt-1", amount: 34720, currency: "INR", status: "created" };
  let items = [order, { ...order, id: "order_456" }];
  const client = new RazorpayClient("key_test", "secret", async () => Response.json({ count: items.length, items }));
  await assert.rejects(client.findOrder("receipt-1", 34720), RazorpayConflict);
  items = [{ ...order, amount: 1 }];
  await assert.rejects(client.findOrder("receipt-1", 34720), RazorpayConflict);
  items = [order];
  assert.equal((await client.findOrder("receipt-1", 34720)).status, "created");
  items = [{ ...order, status: "unknown" }];
  await assert.rejects(client.findOrder("receipt-1", 34720));
  items = Array.from({ length: 100 }, (_, index) => ({ ...order, id: `order_${index}`, receipt: `other-${index}` }));
  await assert.rejects(client.findOrder("receipt-1", 34720));
});

test("an order with a saved ID is read directly, not through the delayed receipt search", async () => {
  let order = { id: "order_123", receipt: "receipt-1", amount: 34720, currency: "INR", status: "attempted" };
  const urls = [];
  const client = new RazorpayClient("key_test", "secret", async (url) => {
    urls.push(String(url));
    return Response.json(order);
  });
  assert.equal((await client.findOrder("receipt-1", 34720, "order_123")).id, "order_123");
  assert.deepEqual(urls, ["https://api.razorpay.com/v1/orders/order_123"]);
  for (const change of [{ id: "order_456" }, { receipt: "other" }, { amount: 1 }, { currency: "USD" }]) {
    const saved = order;
    order = { ...order, ...change };
    await assert.rejects(client.findOrder("receipt-1", 34720, "order_123"), RazorpayConflict);
    order = saved;
  }
  order = { ...order, status: "unknown" };
  await assert.rejects(client.findOrder("receipt-1", 34720, "order_123"));
  await assert.rejects(client.findOrder("receipt-1", 34720, "../payments"));
  assert.equal(urls.length, 6);
});

function webhookPool(active = true) {
  const state = {
    order: { status: "pending_payment", paid_at: null },
    attempt: { id: "attempt", status: "created", amount: "347.20", currency: "INR",
      provider_payment_id: null, captured_at: null },
    events: new Map(), reviews: [], history: [], active, stockWrites: 0,
    balance: { onHand: 8, reserved: 3 }, reservationStatus: "active",
  };
  const client = {
    release() {},
    async query(sql, params = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(q)) return { rows: [] };
      if (q.startsWith("SELECT payload FROM payment_webhook_events")) {
        const event = state.events.get(params[0]);
        return { rows: event ? [{ payload: event.payload }] : [] };
      }
      if (q.startsWith("SELECT order_id FROM payment_attempts")) return { rows: [{ order_id: "order" }] };
      if (q.startsWith("SELECT status, paid_at FROM orders")) return { rows: [{ ...state.order }] };
      if (q.startsWith("SELECT id, status, amount::text, currency")) return { rows: [{ ...state.attempt }] };
      if (q.startsWith("SELECT 1 FROM provider_refund_events")) return { rows: [] };
      if (q.startsWith("INSERT INTO payment_webhook_events")) {
        const event = { id: `event-${state.events.size}`, status: params[3], payload: JSON.parse(params[4]) };
        state.events.set(params[0], event);
        return { rows: [{ id: event.id }] };
      }
      if (q.startsWith("UPDATE orders SET status = 'manual_payment_review'")) {
        state.order.status = "manual_payment_review";
      } else if (q.startsWith("UPDATE payment_attempts SET manual_review_reason")) {
        state.attempt.manual_review_reason = params[1];
      } else if (q.startsWith("SELECT status, expires_at > clock_timestamp()")) {
        return { rows: [{ status: state.reservationStatus, active: state.active }] };
      } else if (q.startsWith("SELECT id, status, payment_attempt_id, expires_at")) {
        return { rows: [{ id: "reservation", status: state.reservationStatus,
          payment_attempt_id: "attempt", is_expired: !state.active }] };
      } else if (q.startsWith("SELECT id, product_id, quantity FROM order_items")) {
        return { rows: [{ id: "item", product_id: "product", quantity: 3 }] };
      } else if (q.startsWith("SELECT order_item_id, location_id, product_id, quantity")) {
        return { rows: [{ order_item_id: "item", location_id: "location", product_id: "product", quantity: 3 }] };
      } else if (q.startsWith("SELECT 1 FROM inventory_movements")) {
        return { rows: [] };
      } else if (q.startsWith("SELECT quantity_on_hand, quantity_reserved FROM inventory_balances")) {
        return { rows: [{ quantity_on_hand: state.balance.onHand, quantity_reserved: state.balance.reserved }] };
      } else if (q.startsWith("INSERT INTO inventory_movements")) {
        state.stockWrites++;
      } else if (q.startsWith("UPDATE inventory_balances SET quantity_on_hand")) {
        state.balance.onHand = params[2];
        state.balance.reserved -= params[3];
        state.stockWrites++;
      } else if (q.startsWith("UPDATE inventory_reservations SET status = 'confirmed'")) {
        state.reservationStatus = "confirmed";
        return { rows: [{ id: "reservation" }] };
      } else if (q.startsWith("SAVEPOINT")) {
        return { rows: [] };
      } else if (q.startsWith("UPDATE payment_attempts SET provider_payment_id")) {
        Object.assign(state.attempt, {
          provider_payment_id: params[1], captured_at: "captured", status: params[2], manual_review_reason: params[3],
        });
      } else if (q.startsWith("INSERT INTO manual_payment_reviews")) {
        state.reviews.push(params);
      } else if (q.startsWith("UPDATE orders SET status = $2")) {
        state.order.status = params[1];
        if (params[2]) state.order.paid_at = "paid";
      } else if (q.startsWith("INSERT INTO order_status_history")) {
        state.history.push(params);
      } else {
        throw new Error(`Unexpected SQL: ${q}`);
      }
      return { rows: [] };
    },
  };
  return { state, pool: { connect: async () => client } };
}

function signedWebhook(id, amount = 34720, currency = "INR", event = "payment.captured") {
  const body = JSON.stringify({ event, payload: { payment: { entity: {
    id: "pay_123", order_id: "order_123", status: event === "payment.failed" ? "failed" : "captured",
    amount, currency,
  } } } });
  const signature = createHmac("sha256", "webhook-secret").update(body).digest("hex");
  return new Request("https://store.example.test/webhook", {
    method: "POST", headers: { "x-razorpay-event-id": id, "x-razorpay-signature": signature }, body,
  });
}

test("mismatched captured webhooks quarantine the order and do not allow a later event to fulfil it", async (t) => {
  t.mock.method(console, "error", () => {});
  const { pool, state } = webhookPool();
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_bad", 1), pool, "webhook-secret")).status, 200);
  assert.equal(state.events.get("evt_bad").status, "rejected");
  assert.equal(state.order.status, "manual_payment_review");
  assert.match(state.attempt.manual_review_reason, /do not match/);
  assert.equal(state.stockWrites, 0);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_bad", 1), pool, "webhook-secret")).status, 200);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_bad"), pool, "webhook-secret")).status, 409);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_good"), pool, "webhook-secret")).status, 200);
  assert.equal(state.order.status, "manual_payment_review");
  assert.equal(state.attempt.status, "manual_review");
  assert.equal(state.reviews.length, 1);
  assert.equal(state.stockWrites, 0);
});

test("a captured payment in the wrong currency is quarantined", async (t) => {
  t.mock.method(console, "error", () => {});
  const { pool, state } = webhookPool();
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_currency", 34720, "USD"), pool, "webhook-secret")).status, 200);
  assert.equal(state.events.get("evt_currency").status, "rejected");
  assert.equal(state.order.status, "manual_payment_review");
  assert.equal(state.stockWrites, 0);
});

test("a captured payment after reservation expiry goes to manual review without stock deduction", async () => {
  const { pool, state } = webhookPool(false);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_late"), pool, "webhook-secret")).status, 200);
  assert.equal(state.order.status, "manual_payment_review");
  assert.equal(state.attempt.status, "manual_review");
  assert.equal(state.reviews.length, 1);
  assert.equal(state.stockWrites, 0);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_failed", 34720, "INR", "payment.failed"), pool, "webhook-secret")).status, 200);
  assert.equal(state.attempt.status, "manual_review");
  assert.equal(state.reviews.length, 1);
});

test("verified capture commits reserved stock once despite duplicate and out-of-order events", async () => {
  const { pool, state } = webhookPool();
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_first"), pool, "webhook-secret")).status, 200);
  assert.equal(state.order.status, "paid");
  assert.equal(state.attempt.status, "captured");
  assert.equal(state.reservationStatus, "confirmed");
  assert.deepEqual(state.balance, { onHand: 5, reserved: 0 });
  assert.equal(state.stockWrites, 2);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_first"), pool, "webhook-secret")).status, 200);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_second"), pool, "webhook-secret")).status, 200);
  assert.equal((await handleRazorpayWebhook(signedWebhook("evt_failed", 34720, "INR", "payment.failed"), pool, "webhook-secret")).status, 200);
  assert.equal(state.order.status, "paid");
  assert.deepEqual(state.balance, { onHand: 5, reserved: 0 });
  assert.equal(state.stockWrites, 2);
});
