import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changeOrderStatus,
  deductReservedStock,
  expireOrderReservation,
  releaseOrderStock,
  reserveOrderStock,
} from "../src/lib/order-fulfilment-core.ts";
import { finaliseShippingQuote } from "../src/lib/checkout-quote.ts";
import { formatAdminMoney } from "../src/lib/admin-money.ts";
import { allowedTransitions, parseOrderFilters } from "../src/lib/order-validation.ts";

function fixture(overrides = {}) {
  return {
    order: { id: "order", status: "paid", order_number: "O1", items_subtotal: "100.00", shipping_amount: "10.00", total_amount: "110.00" },
    attempt: { id: "payment", order_id: "order", status: "captured", amount: "110.00", provider_order_id: null, provider_payment_id: null, checkout_signature_verified_at: null, captured_at: null },
    otherAttempts: [],
    reservation: { id: "reservation", status: "active", payment_attempt_id: "payment", is_expired: false },
    items: [{ id: "item", product_id: "product", quantity: 5 }],
    lines: [
      { order_item_id: "item", product_id: "product", location_id: "a", quantity: 2 },
      { order_item_id: "item", product_id: "product", location_id: "b", quantity: 3 },
    ],
    balances: { a: { onHand: 10, reserved: 2 }, b: { onHand: 10, reserved: 3 } },
    movements: [],
    history: [],
    ...overrides,
  };
}

// Models transaction serialization and rollback; it is not PostgreSQL.
class MockPool {
  constructor(state) {
    this.state = state;
    this.queue = Promise.resolve();
    this.locks = [];
  }

  async connect() {
    let unlock;
    let snapshot;
    return {
      release() {},
      query: async (sql, params = []) => {
        const q = sql.replace(/\s+/g, " ").trim();
        if (q === "BEGIN") {
          const previous = this.queue;
          this.queue = new Promise((resolve) => { unlock = resolve; });
          await previous;
          snapshot = structuredClone(this.state);
          return { rows: [] };
        }
        if (q === "COMMIT") { unlock(); return { rows: [] }; }
        if (q === "ROLLBACK") { this.state = snapshot; unlock(); return { rows: [] }; }
        const s = this.state;
        if (q.startsWith("SELECT id, status, order_number, paid_at FROM orders")) return { rows: [s.order] };
        if (q.startsWith("SELECT 1 FROM provider_refund_events")) return { rows: [] };
        if (q.startsWith("SELECT status, items_subtotal::text")) return { rows: [s.order] };
        if (q.startsWith("SELECT status FROM shipments")) return { rows: [] };
        if (q.startsWith("SELECT id, status, payment_attempt_id, expires_at <= clock_timestamp() AS is_expired FROM inventory_reservations WHERE order_id = $1 ORDER BY")) {
          return { rows: s.reservation ? [s.reservation] : [] };
        }
        if (q.startsWith("SELECT status, payment_attempt_id, expires_at <= clock_timestamp()")) {
          return { rows: s.reservation?.id === params[0] ? [s.reservation] : [] };
        }
        if (q.startsWith("SELECT id, status, expires_at <= clock_timestamp() AS is_expired FROM inventory_reservations WHERE order_id = $1 AND payment_attempt_id")) {
          return { rows: s.reservation?.payment_attempt_id === params[1] ? [s.reservation] : [] };
        }
        if (q.startsWith("SELECT 1 FROM inventory_reservations")) {
          return { rows: s.reservation?.status === "active" && !s.reservation.is_expired ? [{}] : [] };
        }
        if (q.startsWith("SELECT 1 FROM razorpay_order_initiations")) return { rows: [] };
        if (q.startsWith("SELECT id, status, amount::text, provider_order_id") ||
            q.startsWith("SELECT id, status, provider_order_id, provider_payment_id")) {
          return { rows: [...(s.attempt ? [s.attempt] : []), ...s.otherAttempts] };
        }
        if (q.startsWith("SELECT status, provider_order_id, provider_payment_id")) {
          return { rows: [...(s.attempt ? [s.attempt] : []), ...s.otherAttempts] };
        }
        if (q.startsWith("SELECT id, product_id, quantity FROM order_items")) return { rows: s.items };
        if (q.startsWith("SELECT order_item_id, location_id, product_id, quantity")) {
          assert.match(q, /ORDER BY product_id, location_id, order_item_id/);
          return { rows: [...s.lines].sort((a, b) => a.product_id.localeCompare(b.product_id) || a.location_id.localeCompare(b.location_id)) };
        }
        if (q.startsWith("SELECT quantity_on_hand, quantity_reserved FROM inventory_balances")) {
          this.locks.push(params[0]);
          const balance = s.balances[params[0]];
          return { rows: balance ? [{ quantity_on_hand: balance.onHand, quantity_reserved: balance.reserved }] : [] };
        }
        if (q.startsWith("SELECT 1 FROM inventory_movements")) {
          return { rows: s.movements.some((m) => m.type === "order_deduction") ? [{}] : [] };
        }
        if (q.startsWith("SELECT d.location_id, d.product_id, d.order_item_id")) {
          const groups = new Map();
          for (const movement of s.movements.filter((m) => m.type === "order_deduction")) {
            const key = `${movement.item}:${movement.location}:${movement.product}`;
            const group = groups.get(key) ?? { order_item_id: movement.item, location_id: movement.location, product_id: movement.product, deducted: 0, invalid_deduction: false, returned: 0, invalid_returns: 0 };
            group.deducted -= movement.quantity;
            group.invalid_deduction ||= movement.quantity >= 0;
            groups.set(key, group);
          }
          for (const movement of s.movements.filter((m) => m.type === "return")) {
            const group = groups.get(`${movement.item}:${movement.location}:${movement.product}`);
            if (group) {
              group.returned += movement.quantity;
              if (movement.quantity <= 0) group.invalid_returns++;
            }
          }
          return { rows: [...groups.values()].sort((a, b) => a.product_id.localeCompare(b.product_id) || a.location_id.localeCompare(b.location_id)) };
        }
        if (q.startsWith("INSERT INTO inventory_movements")) {
          const deduction = q.includes("'order_deduction'");
          const movement = deduction
            ? { type: "order_deduction", location: params[0], product: params[1], quantity: params[2], item: params[5], key: params[7] }
            : { type: "return", location: params[0], product: params[1], quantity: params[2], item: params[5], key: params[6] };
          if (s.movements.some((m) => m.key === movement.key)) throw new Error("duplicate movement");
          s.movements.push(movement);
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_on_hand = $3, quantity_reserved")) {
          s.balances[params[0]].onHand = params[2];
          s.balances[params[0]].reserved -= params[3];
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_reserved = quantity_reserved -")) {
          s.balances[params[0]].reserved -= params[2];
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_on_hand = $3")) {
          s.balances[params[0]].onHand = params[2];
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_reservations SET status =")) {
          if (q.includes("expires_at > clock_timestamp()") && this.expireBeforeConfirm) {
            s.reservation.is_expired = true;
          }
          if (q.includes("expires_at > clock_timestamp()") && s.reservation.is_expired) return { rows: [] };
          s.reservation.status = q.includes("'confirmed'") ? "confirmed" : q.includes("'released'") ? "released" : params[1];
          return { rows: q.includes("RETURNING id") ? [{ id: s.reservation.id }] : [] };
        }
        if (q.startsWith("UPDATE payment_attempts SET status = 'expired'")) {
          if (s.attempt.status === "awaiting_shipping" || s.attempt.status === "created") s.attempt.status = "expired";
          return { rows: [] };
        }
        if (q.startsWith("UPDATE payment_attempts SET status = 'created'")) {
          if (this.failPaymentUpdate) throw new Error("Payment update failed");
          s.attempt.status = "created";
          s.attempt.amount = params[1];
          if (this.expireDuringQuote) s.reservation.is_expired = true;
          return { rows: [] };
        }
        if (q.startsWith("UPDATE orders SET status = 'pending_payment'")) {
          Object.assign(s.order, { status: "pending_payment", shipping_amount: params[1], total_amount: params[2] });
          return { rows: [] };
        }
        if (q.startsWith("UPDATE orders SET status = $2")) { s.order.status = params[1]; return { rows: [] }; }
        if (q.startsWith("INSERT INTO order_status_history")) { s.history.push(params); return { rows: [] }; }
        throw new Error(`Unexpected SQL: ${q}`);
      },
    };
  }

  async tx(work) {
    const client = await this.connect();
    await client.query("BEGIN");
    try {
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}

test("split deductions and returns occur once per location in deterministic order", async () => {
  const pool = new MockPool(fixture());
  pool.state.lines.reverse();
  await pool.tx((client) => deductReservedStock(client, "order", "admin"));
  assert.deepEqual(pool.locks, ["a", "b"]);
  assert.deepEqual(pool.state.balances, { a: { onHand: 8, reserved: 0 }, b: { onHand: 7, reserved: 0 } });
  assert.notEqual(pool.state.movements[0].key, pool.state.movements[1].key);
  assert.deepEqual(await pool.tx((client) => deductReservedStock(client, "order", "admin")), { deducted: false });
  await pool.tx((client) => releaseOrderStock(client, "order", "admin", "Cancelled"));
  assert.deepEqual(pool.state.balances, { a: { onHand: 10, reserved: 0 }, b: { onHand: 10, reserved: 0 } });
  assert.equal((await pool.tx((client) => releaseOrderStock(client, "order", "admin", "Again"))).returned, 0);
});

test("partial returns only restore each location's remaining deduction", async () => {
  const pool = new MockPool(fixture());
  await pool.tx((client) => deductReservedStock(client, "order", "admin"));
  pool.state.movements.push({ type: "return", item: "item", location: "a", product: "product", quantity: 1, key: "legacy" });
  pool.state.balances.a.onHand++;
  assert.equal((await pool.tx((client) => releaseOrderStock(client, "order", "admin", "Cancel"))).returned, 4);
  assert.deepEqual(pool.state.balances, { a: { onHand: 10, reserved: 0 }, b: { onHand: 10, reserved: 0 } });
  assert.equal((await pool.tx((client) => releaseOrderStock(client, "order", "admin", "Again"))).returned, 0);
});

test("incomplete, excessive, invalid and already-deducted allocations fail before deduction", async () => {
  for (const lines of [
    [{ order_item_id: "item", product_id: "product", location_id: "a", quantity: 2 }],
    [{ order_item_id: "item", product_id: "product", location_id: "a", quantity: 6 }],
    [{ order_item_id: "item", product_id: "wrong", location_id: "a", quantity: 5 }],
    [{ order_item_id: "item", product_id: "product", location_id: "a", quantity: 0 }],
  ]) {
    const pool = new MockPool(fixture({ lines }));
    await assert.rejects(pool.tx((client) => deductReservedStock(client, "order", "admin")), /reservation/i);
    assert.equal(pool.state.movements.length, 0);
  }
  const pool = new MockPool(fixture());
  pool.state.movements.push({ type: "order_deduction", item: "item", location: "a", product: "product", quantity: -2, key: "legacy" });
  await assert.rejects(pool.tx((client) => deductReservedStock(client, "order", "admin")), /already has stock deductions/i);
});

test("only complete, active reservations can be reused", async () => {
  const pool = new MockPool(fixture());
  assert.deepEqual(await pool.tx((client) => reserveOrderStock(client, "order")), { reservationId: "reservation", created: false });
  pool.state.lines.pop();
  await assert.rejects(pool.tx((client) => reserveOrderStock(client, "order")), /reservation/i);
});

test("over-returned stock is rejected instead of increasing a balance", async () => {
  const pool = new MockPool(fixture());
  await pool.tx((client) => deductReservedStock(client, "order", "admin"));
  pool.state.movements.push({ type: "return", item: "item", location: "a", product: "product", quantity: 3, key: "bad" });
  const balances = structuredClone(pool.state.balances);
  await assert.rejects(pool.tx((client) => releaseOrderStock(client, "order", "admin", "Cancel")), /inconsistent/i);
  assert.deepEqual(pool.state.balances, balances);
});

test("expired reservations cannot be reused or deducted", async () => {
  const pool = new MockPool(fixture());
  pool.state.reservation.is_expired = true;
  await assert.rejects(pool.tx((client) => reserveOrderStock(client, "order")), /expired/i);
  await assert.rejects(pool.tx((client) => deductReservedStock(client, "order", "admin")), /expired/i);
  assert.equal(pool.state.movements.length, 0);
});

test("expiry during deduction rolls back stock movements and balances", async () => {
  const pool = new MockPool(fixture());
  pool.expireBeforeConfirm = true;
  await assert.rejects(pool.tx((client) => deductReservedStock(client, "order", "admin")), /expired/i);
  assert.equal(pool.state.movements.length, 0);
  assert.deepEqual(pool.state.balances, { a: { onHand: 10, reserved: 2 }, b: { onHand: 10, reserved: 3 } });
  assert.equal(pool.state.reservation.status, "active");
});

test("expiry releases once, updates pending status and refuses unreconciled provider payments", async () => {
  const pool = new MockPool(fixture());
  pool.state.order.status = "pending_shipping";
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  pool.state.reservation.is_expired = true;
  assert.deepEqual(await expireOrderReservation(pool, "order", "reservation"), { released: true });
  assert.deepEqual(await expireOrderReservation(pool, "order", "reservation"), { released: false });
  assert.equal(pool.state.order.status, "expired_payment");
  assert.equal(pool.state.attempt.status, "expired");
  assert.equal(pool.state.reservation.status, "expired");
  assert.deepEqual(pool.state.balances, { a: { onHand: 10, reserved: 0 }, b: { onHand: 10, reserved: 0 } });
  const provider = new MockPool(fixture());
  provider.state.order.status = "pending_payment";
  Object.assign(provider.state.attempt, { status: "created", provider_order_id: "provider-order" });
  provider.state.reservation.is_expired = true;
  await assert.rejects(expireOrderReservation(provider, "order", "reservation"), /reconciled/i);
  assert.equal(provider.state.reservation.status, "active");
});

test("a failed payment releases its reservation without waiting for the deadline", async () => {
  const pool = new MockPool(fixture());
  pool.state.order.status = "pending_payment";
  pool.state.attempt.status = "failed";
  assert.deepEqual(await expireOrderReservation(pool, "order", "reservation"), { released: true });
  assert.equal(pool.state.order.status, "payment_failed");
  assert.equal(pool.state.reservation.status, "released");
  const pending = new MockPool(fixture());
  pending.state.order.status = "pending_payment";
  pending.state.attempt.status = "created";
  assert.deepEqual(await expireOrderReservation(pending, "order", "reservation"), { released: false });
  assert.equal(pending.state.reservation.status, "active");
});

test("expiry refuses to release stock when another payment may have captured", async () => {
  const pool = new MockPool(fixture());
  pool.state.order.status = "pending_payment";
  pool.state.attempt.status = "failed";
  pool.state.otherAttempts.push({
    id: "other", status: "captured", provider_order_id: "provider",
    provider_payment_id: "payment", captured_at: "2026-01-01",
  });
  await assert.rejects(expireOrderReservation(pool, "order", "reservation"), /reconciled/i);
  assert.equal(pool.state.reservation.status, "active");
  assert.equal(pool.state.balances.a.reserved, 2);
});

test("mocked concurrent failed-payment expiry and deduction cannot both consume stock", async () => {
  for (const expiryFirst of [true, false]) {
    const pool = new MockPool(fixture());
    pool.state.order.status = "pending_payment";
    pool.state.attempt.status = "failed";
    const expire = () => expireOrderReservation(pool, "order", "reservation");
    const deduct = () => pool.tx((client) => deductReservedStock(client, "order", "admin"));
    const results = await Promise.allSettled(expiryFirst ? [expire(), deduct()] : [deduct(), expire()]);
    assert.ok(results.some((result) => result.status === "fulfilled"));
    const deducted = pool.state.movements.some((movement) => movement.type === "order_deduction");
    assert.equal(pool.state.reservation.status, deducted ? "confirmed" : "released");
    assert.deepEqual(pool.state.balances, deducted
      ? { a: { onHand: 8, reserved: 0 }, b: { onHand: 7, reserved: 0 } }
      : { a: { onHand: 10, reserved: 0 }, b: { onHand: 10, reserved: 0 } });
  }
});

test("pending shipping cancellation releases stock and expires unstarted attempts", async () => {
  const pool = new MockPool(fixture());
  pool.state.order.status = "pending_shipping";
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  assert.deepEqual(allowedTransitions("pending_shipping"), ["cancelled"]);
  assert.equal(parseOrderFilters({ fulfilment: "pending_shipping", payment: "awaiting_shipping" }).payment, "awaiting_shipping");
  await pool.tx((client) => changeOrderStatus(client, {
    orderId: "order", status: "cancelled", expectedStatus: "pending_shipping", reason: "Customer request", adminUserId: "admin",
  }));
  assert.equal(pool.state.order.status, "cancelled");
  assert.equal(pool.state.attempt.status, "expired");
  assert.equal(pool.state.reservation.status, "released");
  assert.equal(pool.state.history.length, 1);
});

test("pending shipping cancellation refuses a payment that needs reconciliation", async () => {
  const pool = new MockPool(fixture());
  pool.state.order.status = "pending_shipping";
  Object.assign(pool.state.attempt, { status: "created", provider_order_id: "provider-order" });
  await assert.rejects(pool.tx((client) => changeOrderStatus(client, {
    orderId: "order", status: "cancelled", expectedStatus: "pending_shipping", reason: "Customer request", adminUserId: "admin",
  })), /reconciled/i);
  assert.equal(pool.state.reservation.status, "active");
});

test("quote finalization atomically matches amounts and rejects conflicting or expired replays", async () => {
  const pool = new MockPool(fixture());
  Object.assign(pool.state.order, { status: "pending_shipping", shipping_amount: null, total_amount: null });
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  assert.deepEqual(await finaliseShippingQuote(pool, "order", "payment", "25.50"), { total: "125.50", replayed: false });
  assert.equal(pool.state.order.total_amount, pool.state.attempt.amount);
  assert.deepEqual(await finaliseShippingQuote(pool, "order", "payment", "25.50"), { total: "125.50", replayed: true });
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "26.00"), /changed/i);
  pool.state.reservation.is_expired = true;
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "25.50"), /reservation/i);
});

test("quote finalization rolls back an order update when payment update fails", async () => {
  const pool = new MockPool(fixture());
  Object.assign(pool.state.order, { status: "pending_shipping", shipping_amount: null, total_amount: null });
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  pool.failPaymentUpdate = true;
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "25.50"), /Payment update failed/);
  assert.equal(pool.state.order.status, "pending_shipping");
  assert.equal(pool.state.order.total_amount, null);
  assert.equal(pool.state.attempt.amount, null);
  assert.equal(pool.state.history.length, 0);
});

test("quote finalization rejects incomplete allocation or a different payment attempt", async () => {
  const pool = new MockPool(fixture());
  Object.assign(pool.state.order, { status: "pending_shipping", shipping_amount: null, total_amount: null });
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  pool.state.lines.pop();
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "25.50"), /reservation/i);
  await assert.rejects(finaliseShippingQuote(pool, "order", "other", "25.50"), /not found/i);
  assert.equal(pool.state.order.total_amount, null);
});

test("quote finalization refuses another live or captured payment", async () => {
  const pool = new MockPool(fixture());
  Object.assign(pool.state.order, { status: "pending_shipping", shipping_amount: null, total_amount: null });
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  pool.state.otherAttempts.push({ id: "other", status: "captured", captured_at: "2026-01-01" });
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "25.50"), /another payment/i);
  assert.equal(pool.state.order.total_amount, null);
});

test("an expiry during quote finalization rolls back both amount updates", async () => {
  const pool = new MockPool(fixture());
  Object.assign(pool.state.order, { status: "pending_shipping", shipping_amount: null, total_amount: null });
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  pool.expireDuringQuote = true;
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "25.50"), /reservation/i);
  assert.equal(pool.state.order.total_amount, null);
  assert.equal(pool.state.attempt.amount, null);
});

test("concurrent quote replays agree and conflicting quotes do not overwrite amounts", async () => {
  const pool = new MockPool(fixture());
  Object.assign(pool.state.order, { status: "pending_shipping", shipping_amount: null, total_amount: null });
  Object.assign(pool.state.attempt, { status: "awaiting_shipping", amount: null });
  const results = await Promise.all([
    finaliseShippingQuote(pool, "order", "payment", "25.50"),
    finaliseShippingQuote(pool, "order", "payment", "25.50"),
  ]);
  assert.deepEqual(results.map((result) => result.replayed), [false, true]);
  await assert.rejects(finaliseShippingQuote(pool, "order", "payment", "40.00"), /changed/i);
  assert.equal(pool.state.order.total_amount, "125.50");
  assert.equal(pool.state.attempt.amount, "125.50");
});

test("nullable admin amounts show Pending rather than zero", () => {
  assert.equal(formatAdminMoney(null), "Pending");
  assert.match(formatAdminMoney("0.00"), /0/);
  assert.notEqual(formatAdminMoney("0.00"), "Pending");
});
