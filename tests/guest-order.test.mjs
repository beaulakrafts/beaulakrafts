import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { handleGuestOrderRequest } from "../src/lib/guest-order-request.ts";
import { readGuestOrder } from "../src/lib/guest-access.ts";

const pool = { connect: async () => { throw new Error("Invalid input must not connect."); } };
const details = {
  name: "Guest", mobile: "9876543210", email: "guest@example.test",
  deliveryLine1: "Street", deliveryCity: "Pune", deliveryState: "Maharashtra",
  deliveryPin: "411001", billingSame: true,
};
const item = { productId: "a1561f37-f273-4a43-91d2-8ebd67352e3b", quantity: 2 };
const request = (body, key = randomUUID(), contentType = "application/json") => new Request(
  "https://store.example.test/api/public/checkout/orders",
  { method: "POST", headers: { "content-type": contentType, "idempotency-key": key }, body },
);

test("order creation fails closed unless explicitly enabled", async () => {
  const response = await handleGuestOrderRequest(request("{}"), pool, false);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "checkout_disabled");
});

test("rejects malformed, oversized, invalid-key and non-JSON requests", async () => {
  assert.equal((await handleGuestOrderRequest(request("{"), pool, true)).status, 400);
  assert.equal((await handleGuestOrderRequest(request(" ".repeat(256 * 1024 + 1)), pool, true)).status, 413);
  assert.equal((await handleGuestOrderRequest(request("{}", "not-a-uuid"), pool, true)).status, 400);
  assert.equal((await handleGuestOrderRequest(request("{}", randomUUID(), "text/plain"), pool, true)).status, 415);
});

test("rejects invalid addresses, carts and customisation before connecting", async () => {
  for (const body of [
    { details: { ...details, deliveryPin: "12" }, items: [item] },
    { details: { ...details, deliveryLine1: "x\0y" }, items: [item] },
    { details, items: [] },
    { details, items: [item, item] },
    { details, items: [{ ...item, customisation: { colour: "\0" } }] },
    { details, items: [{ ...item, customisation: { invented: "x" } }] },
  ]) {
    assert.equal((await handleGuestOrderRequest(request(JSON.stringify(body)), pool, true)).status, 400);
  }
});

test("guest order snapshots server prices and replays its idempotency key without reserving twice", async () => {
  const state = { order: null, attempt: null, accessHash: null, reservation: null, lines: [], reserved: 0 };
  const client = {
    release() {},
    async query(sql, params = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(q) || q.startsWith("SELECT pg_advisory_xact_lock")) {
        return { rows: [] };
      }
      if (q.startsWith("SELECT value FROM store_settings")) return { rows: [] };
      if (q.startsWith("SELECT content FROM website_content")) return { rows: [{ content: { version: 2 } }] };
      if (q.startsWith("SELECT public.lock_checkout_catalog")) return { rows: [] };
      if (q.startsWith("SELECT o.id, o.order_number, o.status")) {
        return { rows: state.order ? [{ ...state.order, payment_status: "awaiting_shipping",
          request_hash: state.order.requestHash }] : [] };
      }
      if (q.startsWith("WITH tiers AS MATERIALIZED")) {
        return { rows: [{
          id: item.productId, name: "Candle", sku: "CANDLE", slug: "candle",
          category_id: "category", category_name: "Candles", category_slug: "candles",
          price: "99.95", unit: "Piece", minimum_order_quantity: 1, available_quantity: 8,
          fragrances: [], customisations: {}, images: [], bulk_pricing_tiers: [],
        }] };
      }
      if (q.startsWith("INSERT INTO orders ")) {
        state.order = { id: "order", order_number: params[0], status: "pending_shipping", subtotal: params[4],
          policyVersion: params[5] };
        return { rows: [{ id: "order" }] };
      }
      if (q.startsWith("INSERT INTO guest_order_access")) {
        if (state.accessHash) return { rows: [] };
        state.accessHash = params[1];
        return { rows: [{ token_hash: state.accessHash }] };
      }
      if (q.startsWith("SELECT token_hash FROM guest_order_access")) return { rows: [{ token_hash: state.accessHash }] };
      if (q.startsWith("INSERT INTO order_addresses") || q.startsWith("INSERT INTO order_status_history")) return { rows: [] };
      if (q.startsWith("INSERT INTO order_items")) {
        state.order.unitPrice = params[7];
        state.order.lineTotal = params[8];
        state.order.requestHash = JSON.parse(params[9]).checkoutRequestHash;
        return { rows: [] };
      }
      if (q.startsWith("INSERT INTO payment_attempts")) {
        state.attempt = { id: "attempt" };
        return { rows: [state.attempt] };
      }
      if (q.startsWith("SELECT id, status, order_number, paid_at FROM orders")) {
        return { rows: [{ id: "order", status: "pending_shipping", order_number: state.order.order_number }] };
      }
      if (q.startsWith("SELECT id, status, payment_attempt_id, expires_at")) {
        return { rows: state.reservation ? [state.reservation] : [] };
      }
      if (q.startsWith("SELECT id, product_id, quantity FROM order_items")) {
        return { rows: [{ id: "item", product_id: item.productId, quantity: item.quantity }] };
      }
      if (q.startsWith("SELECT b.product_id, b.location_id FROM inventory_balances")) {
        return { rows: [{ product_id: item.productId, location_id: "location" }] };
      }
      if (q.startsWith("SELECT public.lock_active_inventory_locations")) return { rows: [{ id: "location" }] };
      if (q.startsWith("SELECT b.quantity_on_hand, b.quantity_reserved")) {
        return { rows: [{ quantity_on_hand: 8, quantity_reserved: state.reserved }] };
      }
      if (q.startsWith("INSERT INTO inventory_reservations")) {
        state.reservation = { id: "reservation", status: "active", payment_attempt_id: "attempt" };
        return { rows: [state.reservation] };
      }
      if (q.startsWith("INSERT INTO inventory_reservation_items")) {
        state.lines.push(params);
        return { rows: [] };
      }
      if (q.startsWith("UPDATE inventory_balances SET quantity_reserved")) {
        state.reserved += params[2];
        return { rows: [] };
      }
      if (q.startsWith("SELECT value->>'deliveryFee'")) return { rows: [] };
      if (q.startsWith("INSERT INTO order_upfront_shipping")) { state.fee = params[1]; return { rows: [] }; }
      if (q.startsWith("SELECT status, items_subtotal::text")) {
        return { rows: [{ status: "pending_shipping", items_subtotal: state.order.subtotal, shipping_amount: null, total_amount: null }] };
      }
      if (q.startsWith("SELECT id, status, amount::text, provider_order_id")) {
        return { rows: [{ id: "attempt", status: "awaiting_shipping", amount: null, provider_order_id: null,
          provider_payment_id: null, checkout_signature_verified_at: null, captured_at: null }] };
      }
      if (q.startsWith("SELECT id, status, expires_at <= clock_timestamp()")) {
        return { rows: [{ id: "reservation", status: "active", is_expired: false }] };
      }
      if (q.startsWith("SELECT 1 FROM inventory_reservations")) return { rows: [{}] };
      if (q.startsWith("UPDATE orders SET status = 'pending_payment'")) { state.total = params[2]; return { rows: [] }; }
      if (q.startsWith("UPDATE payment_attempts SET status = 'created'")) return { rows: [] };
      if (q.includes("inventory_reservation_items")) {
        return { rows: [{ order_item_id: "item", product_id: item.productId, location_id: "location", quantity: item.quantity }] };
      }
      throw new Error(`Unexpected SQL: ${q}`);
    },
  };
  const orderPool = { connect: async () => client };
  const key = randomUUID();
  const body = { details, items: [{ ...item, price: "0.01" }], subtotal: "0.02",
    accessToken: "a".repeat(64), expectedPrices: { [item.productId]: "99.95" }, expectedShipping: "79.00", policyVersion: 1 };
  const tampered = await handleGuestOrderRequest(
    request(JSON.stringify({ ...body, expectedShipping: "1.00" })), orderPool, true);
  assert.equal(tampered.status, 409);
  assert.match((await tampered.json()).error, /delivery charge has changed/);
  const missing = await handleGuestOrderRequest(
    request(JSON.stringify({ ...body, policyVersion: undefined })), orderPool, true);
  assert.equal(missing.status, 400);
  const unknown = await handleGuestOrderRequest(
    request(JSON.stringify({ ...body, policyVersion: 3 })), orderPool, true);
  assert.equal(unknown.status, 400);
  assert.equal(state.order, null);
  const first = await handleGuestOrderRequest(request(JSON.stringify(body), key), orderPool, true);
  assert.equal(first.status, 201);
  assert.equal(Object.hasOwn(await first.json(), "id"), false);
  assert.equal(state.order.policyVersion, 1);
  assert.equal(state.order.subtotal, "199.90");
  assert.equal(state.order.unitPrice, "99.95");
  assert.equal(state.order.lineTotal, "199.90");
  assert.equal(state.reserved, 2);
  assert.equal(state.fee, "79.00");
  assert.equal(state.total, "278.90");
  const replay = await handleGuestOrderRequest(request(JSON.stringify(body), key), orderPool, true);
  assert.equal(replay.status, 200);
  const replayBody = await replay.json();
  assert.equal(replayBody.replayed, true);
  assert.equal(Object.hasOwn(replayBody, "id"), false);
  assert.equal(state.reserved, 2);
  assert.equal(state.lines.length, 1);
  const conflict = await handleGuestOrderRequest(request(JSON.stringify({
    ...body, items: [{ ...item, quantity: 3 }],
  }), key), orderPool, true);
  assert.equal(conflict.status, 409);
  assert.equal(state.reserved, 2);
});

test("private order summary uses saved item prices and the server shipping quote", async () => {
  const queries = [];
  let allowed = true;
  const client = {
    release() {},
    async query(sql) {
      const q = sql.replace(/\s+/g, " ").trim();
      queries.push(q);
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(q)) return { rows: [] };
      if (q.startsWith("SELECT o.status, o.order_number")) {
        return { rows: allowed ? [{ status: "pending_payment", order_number: "BK1", items_subtotal: "199.90", total_amount: "278.90" }] : [] };
      }
      if (q.startsWith("SELECT amount::text FROM order_upfront_shipping")) return { rows: [{ amount: "79.00" }] };
      if (q.startsWith("SELECT product_name_snapshot")) {
        return { rows: [{ id: "line", product_name_snapshot: "Candle", quantity: 2,
          unit_price_snapshot: "99.95", line_total_snapshot: "199.90" }] };
      }
      if (q.startsWith("SELECT expires_at FROM inventory_reservations")) return { rows: [{ expires_at: "later" }] };
      throw new Error(`Unexpected SQL: ${q}`);
    },
  };
  const summaryPool = { connect: async () => client };
  const summary = await readGuestOrder(summaryPool, item.productId, "a".repeat(64));
  assert.equal(summary.subtotal, "199.90");
  assert.deepEqual(summary.items, [{ name: "Candle", quantity: 2, unitPrice: "99.95", lineTotal: "199.90" }]);
  assert.equal(summary.quote.amount, "79.00");
  assert.equal(summary.quote.total, "278.90");
  queries.length = 0;
  allowed = false;
  await assert.rejects(readGuestOrder(summaryPool, item.productId, "b".repeat(64)), /access is unavailable/i);
  assert.equal(queries.some((q) => q.includes("FROM order_items")), false);
});
