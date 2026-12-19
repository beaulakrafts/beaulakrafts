import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  addTrackingEvent,
  changeOrderStatus,
  confirmProviderRefunds,
  createShipment,
  decidePaymentReview,
  recordRefundOutcome,
  releaseOrderStock,
  requestRefund,
  reserveOrderStock,
  shipOrder,
  updateShipment,
} from "../src/lib/order-fulfilment-core.ts";
import {
  allowedShipmentTransitions,
  formatCents,
  parseFulfilmentAction,
  permissionForAction,
  refundAttemptStatus,
  toCents,
} from "../src/lib/order-fulfilment-validation.ts";
import { sendCustomerEmails } from "../src/lib/customer-emails.ts";
import { findTrackedOrder } from "../src/lib/track-order.ts";
import { OrderValidationError } from "../src/lib/order-validation.ts";
import { handleRazorpayWebhook } from "../src/lib/razorpay-request.ts";

const require = createRequire(import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });
const migrations = [
  "20261205225000_enable_btree_gist",
  "20261205225100_admin_catalog_foundation",
  "20261205225200_products_images_main_image",
  "20261205225300_pricing_fragrances_customisation",
  "20261205225400_inventory_foundation",
  "20261205225500_orders_payment_core",
  "20261205225600_reservations_stock_movements",
  "20261205225700_webhooks_history_refunds",
  "20261205225800_shipments_tracking",
  "20261205230100_history_protection",
  "20261212010000_grant_app_inventory_management",
  "20261212020000_grant_app_order_management",
];
const grant = "20261212060000_grant_app_order_fulfilment";

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

const client = {
  query: async (sql, params) => ({ rows: (await db.query(sql, params)).rows }),
};

// Runs work as the restricted application role inside one transaction, so the
// grants in the migration are exercised exactly as in production.
async function tx(work) {
  await db.exec("SET ROLE beaulakrafts_app");
  await db.exec("BEGIN");
  try {
    const result = await work(client);
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  } finally {
    await db.exec("RESET ROLE");
  }
}

const status = (error, code) =>
  error instanceof OrderValidationError && error.status === code;

let adminId;
let locationId;
let categoryId;
let counter = 0;

async function product(stock) {
  counter += 1;
  const id = (
    await db.query(
      `INSERT INTO products (category_id, name, sku, unit, product_price)
       VALUES ($1, $2, $2, 'Piece', 100) RETURNING id`,
      [categoryId, `P${counter}`],
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO inventory_balances (location_id, product_id, quantity_on_hand)
     VALUES ($1, $2, $3)`,
    [locationId, id, stock],
  );
  return id;
}

async function order({ orderStatus = "paid", lines, attemptStatus = "captured" }) {
  counter += 1;
  const total = lines.reduce((sum, line) => sum + line.qty * 100, 0);
  const id = (
    await db.query(
      `INSERT INTO orders (order_number, status, contact_name, contact_email,
         contact_phone_e164, items_subtotal, total_amount)
       VALUES ($1, $2, 'Test Buyer', 'buyer@example.test', '+910000000000', $3, $3)
       RETURNING id`,
      [`T-${counter}`, orderStatus, total],
    )
  ).rows[0].id;
  for (const line of lines) {
    await db.query(
      `INSERT INTO order_items (order_id, product_id, product_name_snapshot,
         sku_snapshot, unit_snapshot, quantity, pricing_source,
         unit_price_snapshot, line_total_snapshot, product_snapshot)
       VALUES ($1, $2, 'Item', 'SKU', 'Piece', $3, 'product_price', 100, $4, '{}')`,
      [id, line.product, line.qty, line.qty * 100],
    );
  }
  const attempt = (
    await db.query(
      `INSERT INTO payment_attempts (order_id, idempotency_key, status, amount,
         captured_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $3 = 'created' THEN NULL ELSE now() END)
       RETURNING id`,
      [id, randomUUID(), attemptStatus, total],
    )
  ).rows[0].id;
  return { id, attempt, total };
}

async function addCapturedAttempt(orderId, amount) {
  return (
    await db.query(
      `INSERT INTO payment_attempts
         (order_id, idempotency_key, status, amount, captured_at)
       VALUES ($1, $2, 'captured', $3, now()) RETURNING id`,
      [orderId, randomUUID(), amount],
    )
  ).rows[0].id;
}

async function balance(productId) {
  const row = (
    await db.query(
      `SELECT quantity_on_hand::int AS on_hand, quantity_reserved::int AS reserved
       FROM inventory_balances WHERE product_id = $1`,
      [productId],
    )
  ).rows[0];
  return [row.on_hand, row.reserved];
}

async function count(sql, params = []) {
  return (await db.query(`SELECT count(*)::int AS n FROM (${sql}) AS q`, params))
    .rows[0].n;
}

const change = (orderId, next, expected) =>
  tx((c) =>
    changeOrderStatus(c, {
      orderId,
      status: next,
      expectedStatus: expected,
      reason: "Test change",
      adminUserId: adminId,
    }),
  );

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of migrations) await applyMigration(name);
  await applyMigration(grant);
  await applyMigration("20261212080000_guard_inventory_location_deactivation");
  await applyMigration("20261212130000_prepare_razorpay_checkout");
  await applyMigration("20261212200000_record_provider_refund_events");
  adminId = (
    await db.query(
      "INSERT INTO admin_users (email, display_name) VALUES ('o@example.test', 'Owner') RETURNING id",
    )
  ).rows[0].id;
  categoryId = (
    await db.query("INSERT INTO categories (name, slug) VALUES ('Jar', 'jar') RETURNING id")
  ).rows[0].id;
  locationId = (
    await db.query(
      "INSERT INTO inventory_locations (code, name, is_default) VALUES ('MAIN', 'Main', true) RETURNING id",
    )
  ).rows[0].id;
});

after(async () => {
  await db.close();
});

test("action parsing validates input and maps permissions", () => {
  const key = randomUUID();
  const shipment = parseFulfilmentAction({
    action: "shipment.create",
    carrierName: " BlueDart ",
    trackingNumber: "DL 12345",
    trackingUrl: "https://track.example.test/1",
  });
  assert.equal(shipment.carrierName, "BlueDart");
  assert.equal(shipment.status, "label_created");
  for (const patch of [
    { trackingNumber: "" },
    { trackingNumber: "bad;number" },
    { trackingUrl: "javascript:alert(1)" },
    { status: "delivered" },
    { carrierName: "x" },
  ]) {
    assert.throws(
      () =>
        parseFulfilmentAction({
          action: "shipment.create",
          carrierName: "BlueDart",
          trackingNumber: "DL12345",
          ...patch,
        }),
      OrderValidationError,
    );
  }
  assert.throws(
    () =>
      parseFulfilmentAction({
        action: "shipment.event",
        shipmentId: randomUUID(),
        idempotencyKey: key,
        description: "Out for delivery",
        occurredAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    /future/,
  );
  for (const amount of ["0", "-5", "10.555", "abc", ""]) {
    assert.throws(
      () =>
        parseFulfilmentAction({
          action: "refund.request",
          paymentAttemptId: randomUUID(),
          amount,
          reason: "Damaged",
          idempotencyKey: key,
        }),
      OrderValidationError,
    );
  }
  assert.throws(
    () =>
      parseFulfilmentAction({
        action: "refund.outcome",
        refundId: randomUUID(),
        outcome: "processed",
        note: "Issued",
      }),
    OrderValidationError,
  );
  assert.throws(() => parseFulfilmentAction({ action: "nope" }), OrderValidationError);
  assert.equal(permissionForAction("shipment.event"), "shipments.manage");
  assert.equal(permissionForAction("payment.review"), "payments.review");
  assert.equal(permissionForAction("refund.request"), "refunds.request");
});

test("shipment transitions only move forward and money maths is exact", () => {
  assert.deepEqual(allowedShipmentTransitions("delivered"), []);
  assert.deepEqual(allowedShipmentTransitions("cancelled"), []);
  assert.ok(!allowedShipmentTransitions("shipped").includes("label_created"));
  assert.equal(toCents("499.5"), 49950);
  assert.equal(formatCents(49905), "499.05");
  assert.equal(refundAttemptStatus(1000, 1000, 0), "refunded");
  assert.equal(refundAttemptStatus(1000, 400, 200), "refund_pending");
  assert.equal(refundAttemptStatus(1000, 400, 0), "partially_refunded");
  assert.equal(refundAttemptStatus(1000, 0, 0), "captured");
});

test("fulfilment grant migration is column-limited and rolls back", async () => {
  const table = async (name, kind) =>
    (
      await db.query(
        "SELECT has_table_privilege('beaulakrafts_app', $1, $2) AS ok",
        [name, kind],
      )
    ).rows[0].ok;
  const column = async (name, col, kind = "UPDATE") =>
    (
      await db.query(
        "SELECT has_column_privilege('beaulakrafts_app', $1, $2, $3) AS ok",
        [name, col, kind],
      )
    ).rows[0].ok;

  assert.equal(await column("public.shipments", "status"), true);
  assert.equal(await column("public.shipments", "order_id"), false);
  assert.equal(await table("public.shipment_tracking_events", "UPDATE"), false);
  assert.equal(await column("public.refunds", "amount"), false);
  assert.equal(await column("public.refunds", "status"), true);
  assert.equal(await column("public.payment_attempts", "amount"), false);
  assert.equal(await column("public.inventory_balances", "quantity_reserved"), true);
  for (const name of [
    "shipments",
    "shipment_tracking_events",
    "refunds",
    "manual_payment_reviews",
    "inventory_reservations",
    "inventory_reservation_items",
    "payment_attempts",
    "orders",
  ]) {
    assert.equal(await table(`public.${name}`, "DELETE"), false, name);
    assert.equal(await table(`public.${name}`, "UPDATE"), false, name);
  }

  await applyMigration(grant, "down");
  assert.equal(await column("public.shipments", "status"), false);
  assert.equal(await table("public.refunds", "SELECT"), false);
  assert.equal(await table("public.shipments", "SELECT"), true);
  assert.equal(await column("public.orders", "status"), true);
  await applyMigration(grant);
});

test("moving to processing reserves and deducts stock exactly once", async () => {
  const a = await product(10);
  const b = await product(5);
  const o = await order({ lines: [{ product: a, qty: 3 }, { product: b, qty: 2 }] });

  await change(o.id, "processing", "paid");
  assert.deepEqual(await balance(a), [7, 0]);
  assert.deepEqual(await balance(b), [3, 0]);
  assert.equal(
    await count("SELECT 1 FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [o.id]),
    2,
  );
  const reservation = await db.query(
    "SELECT status FROM inventory_reservations WHERE order_id = $1",
    [o.id],
  );
  assert.deepEqual(reservation.rows, [{ status: "confirmed" }]);

  await assert.rejects(change(o.id, "processing", "paid"), (e) => status(e, 409));
  assert.deepEqual(await balance(a), [7, 0]);
  assert.equal(await count("SELECT 1 FROM inventory_movements WHERE order_id = $1", [o.id]), 2);
  const history = await db.query(
    "SELECT admin_user_id FROM order_status_history WHERE order_id = $1",
    [o.id],
  );
  assert.equal(history.rows[0].admin_user_id, adminId);
});

test("insufficient stock blocks processing and changes nothing", async () => {
  const scarce = await product(1);
  const plenty = await product(9);
  const o = await order({ lines: [{ product: plenty, qty: 2 }, { product: scarce, qty: 2 }] });
  await assert.rejects(change(o.id, "processing", "paid"), (e) => status(e, 409));
  assert.deepEqual(await balance(plenty), [9, 0]);
  assert.deepEqual(await balance(scarce), [1, 0]);
  assert.equal(await count("SELECT 1 FROM inventory_reservations WHERE order_id = $1", [o.id]), 0);
  assert.equal((await db.query("SELECT status FROM orders WHERE id = $1", [o.id])).rows[0].status, "paid");
});

test("reservations cannot take stock that is already reserved", async () => {
  const p = await product(4);
  const first = await order({ lines: [{ product: p, qty: 3 }] });
  const second = await order({ lines: [{ product: p, qty: 2 }] });
  await tx((c) => reserveOrderStock(c, first.id));
  assert.deepEqual(await balance(p), [4, 3]);
  await assert.rejects(tx((c) => reserveOrderStock(c, second.id)), (e) => status(e, 409));
  const again = await tx((c) => reserveOrderStock(c, first.id));
  assert.equal(again.created, false);
  assert.deepEqual(await balance(p), [4, 3]);
});

test("cancelling releases a reservation without restocking anything", async () => {
  const p = await product(6);
  const o = await order({ lines: [{ product: p, qty: 4 }] });
  await tx((c) => reserveOrderStock(c, o.id));
  assert.deepEqual(await balance(p), [6, 4]);

  await change(o.id, "cancelled", "paid");
  assert.deepEqual(await balance(p), [6, 0]);
  assert.equal(
    await count("SELECT 1 FROM inventory_movements WHERE order_id = $1", [o.id]),
    0,
  );
  const reservation = await db.query(
    "SELECT status FROM inventory_reservations WHERE order_id = $1",
    [o.id],
  );
  assert.deepEqual(reservation.rows, [{ status: "released" }]);
});

test("cancelling an order that never reserved stock touches no stock", async () => {
  const p = await product(6);
  const o = await order({ orderStatus: "payment_failed", lines: [{ product: p, qty: 4 }], attemptStatus: "failed" });
  await change(o.id, "cancelled", "payment_failed");
  assert.deepEqual(await balance(p), [6, 0]);
  assert.equal(await count("SELECT 1 FROM inventory_movements WHERE order_id = $1", [o.id]), 0);
});

test("cancelling after deduction returns stock once", async () => {
  const p = await product(8);
  const o = await order({ lines: [{ product: p, qty: 5 }] });
  await change(o.id, "processing", "paid");
  assert.deepEqual(await balance(p), [3, 0]);

  await change(o.id, "cancelled", "processing");
  assert.deepEqual(await balance(p), [8, 0]);
  assert.equal(
    await count("SELECT 1 FROM inventory_movements WHERE order_id = $1 AND movement_type = 'return'", [o.id]),
    1,
  );

  // A repeated release must not restock again.
  const repeat = await tx((c) => releaseOrderStock(c, o.id, adminId, "Repeat"));
  assert.equal(repeat.returned, 0);
  assert.deepEqual(await balance(p), [8, 0]);
  await assert.rejects(change(o.id, "cancelled", "processing"), (e) => status(e, 409));
});

test("shipments require a processing order and unique tracking", async () => {
  const p = await product(10);
  const o = await order({ lines: [{ product: p, qty: 1 }] });
  const input = parseFulfilmentAction({
    action: "shipment.create",
    carrierName: "BlueDart",
    trackingNumber: `TRK${counter}`,
  });
  await assert.rejects(tx((c) => createShipment(c, o.id, input, adminId)), (e) => status(e, 409));
  await assert.rejects(change(o.id, "shipped", "processing"), (e) => status(e, 409));

  await change(o.id, "processing", "paid");
  await assert.rejects(change(o.id, "shipped", "processing"), (e) => status(e, 409));
  await tx((c) => createShipment(c, o.id, input, adminId));
  await assert.rejects(tx((c) => createShipment(c, o.id, input, adminId)), (e) => status(e, 409));
  assert.equal(await count("SELECT 1 FROM shipments WHERE order_id = $1", [o.id]), 1);

  await change(o.id, "shipped", "processing");
  await assert.rejects(change(o.id, "cancelled", "shipped"), (e) => status(e, 409));
});

test("shipment updates follow transitions and tracking events are idempotent", async () => {
  const p = await product(10);
  const o = await order({ lines: [{ product: p, qty: 1 }] });
  await change(o.id, "processing", "paid");
  const created = await tx((c) =>
    createShipment(
      c,
      o.id,
      parseFulfilmentAction({
        action: "shipment.create",
        carrierName: "BlueDart",
        trackingNumber: `BD${counter}`,
      }),
      adminId,
    ),
  );
  const shipmentId = created.shipmentId;
  const update = (patch, expected) =>
    tx((c) =>
      updateShipment(
        c,
        o.id,
        { action: "shipment.update", shipmentId, expectedStatus: expected, status: null, carrierName: null, trackingNumber: null, trackingUrl: null, ...patch },
        adminId,
      ),
    );

  await update({ status: "shipped" }, "label_created");
  const shipped = (await db.query("SELECT shipped_at FROM shipments WHERE id = $1", [shipmentId])).rows[0];
  assert.ok(shipped.shipped_at);

  await assert.rejects(update({ status: "label_created" }, "shipped"), (e) => status(e, 409));
  await assert.rejects(update({ status: "in_transit" }, "label_created"), (e) => status(e, 409));

  const event = parseFulfilmentAction({
    action: "shipment.event",
    shipmentId,
    idempotencyKey: randomUUID(),
    description: "Arrived at hub",
    location: "Mumbai",
    eventCode: "ARRIVED",
    occurredAt: new Date().toISOString(),
  });
  const first = await tx((c) => addTrackingEvent(c, o.id, event, adminId));
  const replay = await tx((c) => addTrackingEvent(c, o.id, event, adminId));
  assert.equal(first.replayed, false);
  assert.equal(replay.replayed, true);
  assert.equal(await count("SELECT 1 FROM shipment_tracking_events WHERE shipment_id = $1", [shipmentId]), 1);
  for (const changed of [
    { eventCode: "DELIVERED" },
    { description: "Different text" },
    { location: "Delhi" },
    { occurredAt: new Date(event.occurredAt.getTime() + 1000) },
  ]) {
    await assert.rejects(
      tx((c) => addTrackingEvent(c, o.id, { ...event, ...changed }, adminId)),
      (e) => status(e, 409),
    );
  }

  await update({ status: "delivered" }, "shipped");
  const delivered = (await db.query("SELECT delivered_at FROM shipments WHERE id = $1", [shipmentId])).rows[0];
  assert.ok(delivered.delivered_at);
  await assert.rejects(update({ trackingNumber: "NEW123" }, "delivered"), (e) => status(e, 409));
  await assert.rejects(
    tx((c) => updateShipment(c, randomUUID(), { action: "shipment.update", shipmentId, expectedStatus: "delivered", status: null, carrierName: "X1", trackingNumber: null, trackingUrl: null }, adminId)),
    (e) => status(e, 404),
  );
});

test("a cancelled shipment unblocks order cancellation", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 2 }] });
  await change(o.id, "processing", "paid");
  const { shipmentId } = await tx((c) =>
    createShipment(c, o.id, parseFulfilmentAction({ action: "shipment.create", carrierName: "DTDC", trackingNumber: `DT${counter}` }), adminId),
  );
  await assert.rejects(change(o.id, "cancelled", "processing"), (e) => status(e, 409));
  await tx((c) =>
    updateShipment(c, o.id, { action: "shipment.update", shipmentId, expectedStatus: "label_created", status: "cancelled", carrierName: null, trackingNumber: null, trackingUrl: null }, adminId),
  );
  await change(o.id, "cancelled", "processing");
  assert.deepEqual(await balance(p), [5, 0]);
});

async function reviewOrder(p) {
  const o = await order({ orderStatus: "manual_payment_review", lines: [{ product: p, qty: 1 }], attemptStatus: "manual_review" });
  const review = (
    await db.query(
      `INSERT INTO manual_payment_reviews (order_id, payment_attempt_id, reason)
       VALUES ($1, $2, 'Amount mismatch') RETURNING id`,
      [o.id, o.attempt],
    )
  ).rows[0].id;
  return { ...o, review };
}

test("payment review decisions are single-use and update every record", async () => {
  const p = await product(5);
  const fulfil = await reviewOrder(p);
  const decision = (o, d) =>
    tx((c) => decidePaymentReview(c, o.id, { action: "payment.review", reviewId: o.review, decision: d, note: "Checked" }, adminId));

  await decision(fulfil, "fulfil");
  const state = await db.query(
    `SELECT o.status AS order_status, o.paid_at, pa.status AS attempt, r.status AS review, r.resolved_at
     FROM orders o JOIN payment_attempts pa ON pa.order_id = o.id
     JOIN manual_payment_reviews r ON r.order_id = o.id WHERE o.id = $1`,
    [fulfil.id],
  );
  assert.equal(state.rows[0].order_status, "paid");
  assert.ok(state.rows[0].paid_at);
  assert.equal(state.rows[0].attempt, "captured");
  assert.equal(state.rows[0].review, "resolved_fulfilled");
  assert.ok(state.rows[0].resolved_at);
  await assert.rejects(decision(fulfil, "fulfil"), (e) => status(e, 409));

  const refund = await reviewOrder(p);
  await decision(refund, "refund");
  const refunded = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt, r.status AS review
     FROM orders o JOIN payment_attempts pa ON pa.order_id = o.id
     JOIN manual_payment_reviews r ON r.order_id = o.id WHERE o.id = $1`,
    [refund.id],
  );
  assert.deepEqual(refunded.rows[0], { order_status: "refund_pending", attempt: "refund_pending", review: "refund_pending" });
  await assert.rejects(decision(refund, "refund"), (e) => status(e, 409));
});

const refundInput = (o, amount, key = randomUUID(), reason = "Customer request") =>
  parseFulfilmentAction({ action: "refund.request", paymentAttemptId: o.attempt, amount, reason, idempotencyKey: key });
const outcomeInput = (refundId, outcome, providerRefundId) =>
  parseFulfilmentAction({ action: "refund.outcome", refundId, outcome, providerRefundId, note: "From dashboard" });

test("signed provider refunds are deduplicated and conflicting outcomes remain under review", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 1 }] });
  const suffix = randomUUID().replaceAll("-", "");
  const payment = { id: `pay_${suffix}`, order_id: `order_${suffix}`, amount: 10000, currency: "INR", captured: true };
  const refund = { id: `rfnd_${suffix}`, payment_id: payment.id, amount: 1000, currency: "INR", status: "processed" };
  await db.query("UPDATE payment_attempts SET provider_order_id = $2, provider_payment_id = $3 WHERE id = $1",
    [o.attempt, payment.order_id, payment.id]);
  const send = async (id, type, value) => {
    const body = JSON.stringify({ event: type, payload: { refund: { entity: value }, payment: { entity: payment } } });
    const request = new Request("https://store.example.test/webhook", { method: "POST",
      headers: { "x-razorpay-event-id": id, "x-razorpay-signature": createHmac("sha256", "test-secret").update(body).digest("hex") }, body });
    await db.exec("SET ROLE beaulakrafts_app");
    try { return await handleRazorpayWebhook(request, { connect: async () => ({ ...client, release() {} }) }, "test-secret"); }
    finally { await db.exec("RESET ROLE"); }
  };
  const id = `evt_${suffix}`;
  assert.equal((await send(id, "refund.processed", refund)).status, 200);
  assert.equal((await send(id, "refund.processed", refund)).status, 200);
  assert.equal((await send(id, "refund.failed", { ...refund, status: "failed" })).status, 409);
  assert.equal((await send(`evt_a${suffix}`, "refund.created", { ...refund, status: "pending" })).status, 200);
  assert.equal((await send(`evt_b${suffix}`, "refund.failed", { ...refund, status: "failed" })).status, 200);
  const events = (await db.query(
    `SELECT provider_status, contradicts_history, request_matched, requires_review
     FROM provider_refund_events WHERE payment_attempt_id = $1`, [o.attempt])).rows;
  assert.equal(events.length, 3);
  assert.ok(events.every((event) => !event.request_matched && event.requires_review));
  assert.equal(events.find((event) => event.provider_status === "failed").contradicts_history, true);
  assert.equal((await db.query("SELECT status FROM orders WHERE id = $1", [o.id])).rows[0].status, "manual_payment_review");
  assert.deepEqual(await balance(p), [5, 0]);
});

test("provider refund history blocks fulfilment and refund decisions pending reconciliation", async () => {
  const p = await product(5);
  const o = await reviewOrder(p);
  const event = (await db.query(
    `INSERT INTO payment_webhook_events (provider_event_id, event_type, payment_attempt_id)
     VALUES ($1, 'refund.processed', $2) RETURNING id`, [randomUUID(), o.attempt],
  )).rows[0].id;
  await db.query(
    `INSERT INTO provider_refund_events (webhook_event_id, payment_attempt_id, provider_refund_id,
       provider_payment_id, amount_paise, currency, provider_status, payment_captured,
       request_matched, details_match, contradicts_history, requires_review)
     VALUES ($1, $2, $3, $4, 100, 'INR', 'processed', true, false, true, false, true)`,
    [event, o.attempt, `rfnd_${randomUUID().replaceAll("-", "")}`, `pay_${randomUUID().replaceAll("-", "")}`],
  );
  await assert.rejects(tx((c) => decidePaymentReview(c, o.id,
    { action: "payment.review", reviewId: o.review, decision: "fulfil", note: "Checked" }, adminId)), (e) => status(e, 409));
  await assert.rejects(tx((c) => requestRefund(c, o.id, refundInput(o, "1.00"), adminId)), (e) => status(e, 409));
  assert.deepEqual(await balance(p), [5, 0]);
});

// Sends a signed Razorpay refund message for the order, as the live site receives it.
async function razorpayRefund(o, amount, status = "processed", refundId = `rfnd_${randomUUID().replaceAll("-", "")}`) {
  const ids = { order: `order_${o.attempt.replaceAll("-", "")}`, payment: `pay_${o.attempt.replaceAll("-", "")}` };
  await db.query("UPDATE payment_attempts SET provider_order_id = $2, provider_payment_id = $3 WHERE id = $1",
    [o.attempt, ids.order, ids.payment]);
  const body = JSON.stringify({ event: `refund.${status === "pending" ? "created" : status}`, payload: {
    refund: { entity: { id: refundId, payment_id: ids.payment, amount: amount * 100, currency: "INR", status } },
    payment: { entity: { id: ids.payment, order_id: ids.order, amount: o.total * 100, currency: "INR", captured: true } } } });
  const request = new Request("https://store.example.test/webhook", { method: "POST", body, headers: {
    "x-razorpay-event-id": `evt_${randomUUID().replaceAll("-", "")}`,
    "x-razorpay-signature": createHmac("sha256", "test-secret").update(body).digest("hex") } });
  await db.exec("SET ROLE beaulakrafts_app");
  try {
    assert.equal((await handleRazorpayWebhook(request, { connect: async () => ({ ...client, release() {} }) }, "test-secret")).status, 200);
  } finally { await db.exec("RESET ROLE"); }
  return refundId;
}
const confirmRefund = (o) => tx((c) => confirmProviderRefunds(c, o.id, adminId));
const refundState = async (o) => (await db.query(
  `SELECT o.status AS order, p.status AS payment,
     (SELECT status FROM manual_payment_reviews WHERE payment_attempt_id = p.id) AS review,
     (SELECT string_agg(amount::int || ' ' || status, ', ' ORDER BY amount, status) FROM refunds WHERE payment_attempt_id = p.id) AS refunds
   FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.id = $1`, [o.id])).rows[0];

test("a part refund made in Razorpay can be confirmed and the order still ships", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 3 }] });
  await razorpayRefund(o, 200);
  assert.equal((await refundState(o)).order, "manual_payment_review");
  await confirmRefund(o);
  const expected = { order: "paid", payment: "partially_refunded", review: "resolved_fulfilled", refunds: "200 processed" };
  assert.deepEqual(await refundState(o), expected);
  await confirmRefund(o); // pressing it twice records nothing extra
  assert.deepEqual(await refundState(o), expected);
  await tx((c) => shipOrder(c, o.id, parseFulfilmentAction({ action: "order.ship", carrierName: "DTDC", trackingNumber: `RF${counter}` }), adminId));
  assert.equal((await refundState(o)).order, "shipped");

  await razorpayRefund(o, 100);
  await confirmRefund(o);
  assert.deepEqual(await refundState(o), { order: "shipped", payment: "refunded", review: "resolved_fulfilled", refunds: "100 processed, 200 processed" });
});

test("a full refund made in Razorpay closes the order, in one go or in parts", async () => {
  const p = await product(9);
  const whole = await order({ lines: [{ product: p, qty: 2 }] });
  await razorpayRefund(whole, 200);
  await confirmRefund(whole);
  assert.deepEqual(await refundState(whole), { order: "refunded", payment: "refunded", review: "resolved_refunded", refunds: "200 processed" });

  const parts = await order({ lines: [{ product: p, qty: 3 }] });
  await razorpayRefund(parts, 200);
  await confirmRefund(parts);
  await razorpayRefund(parts, 100);
  assert.equal((await refundState(parts)).order, "manual_payment_review");
  await confirmRefund(parts);
  assert.equal((await refundState(parts)).order, "refunded");
  assert.equal((await refundState(parts)).payment, "refunded");
});

test("a Razorpay refund completes the request the owner already recorded", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 2 }] });
  await tx((c) => requestRefund(c, o.id, refundInput(o, "50"), adminId));
  await razorpayRefund(o, 50);
  await confirmRefund(o);
  const state = await refundState(o);
  assert.equal(state.refunds, "50 processed");
  assert.equal(state.order, "paid");
});

test("failed, unfinished and mismatched Razorpay refunds are handled safely", async () => {
  const p = await product(9);
  const failed = await order({ lines: [{ product: p, qty: 1 }] });
  await razorpayRefund(failed, 100, "failed");
  await confirmRefund(failed);
  assert.deepEqual(await refundState(failed), { order: "paid", payment: "captured", review: "resolved_fulfilled", refunds: "100 failed" });

  const waiting = await order({ lines: [{ product: p, qty: 1 }] });
  const id = await razorpayRefund(waiting, 100, "pending");
  await assert.rejects(confirmRefund(waiting), (e) => status(e, 409) && /still processing/.test(e.message));
  await razorpayRefund(waiting, 100, "processed", id);
  await confirmRefund(waiting);
  assert.equal((await refundState(waiting)).order, "refunded");

  const wrong = await order({ lines: [{ product: p, qty: 1 }] });
  await razorpayRefund(wrong, 150);
  await assert.rejects(confirmRefund(wrong), (e) => status(e, 409) && /do not match/.test(e.message));

  const none = await order({ lines: [{ product: p, qty: 1 }] });
  await assert.rejects(confirmRefund(none), (e) => status(e, 409));
});

test("a late payment with no stock set aside can only be closed by a full refund", async () => {
  const p = await product(5);
  const o = await order({ orderStatus: "pending_payment", lines: [{ product: p, qty: 2 }], attemptStatus: "manual_review" });
  await razorpayRefund(o, 50);
  await assert.rejects(confirmRefund(o), (e) => status(e, 409) && /Refund the rest/.test(e.message));
  assert.equal((await refundState(o)).refunds, null);
  await razorpayRefund(o, 150);
  await confirmRefund(o);
  assert.deepEqual(await refundState(o), { order: "refunded", payment: "refunded", review: "resolved_refunded", refunds: "50 processed, 150 processed" });
  assert.deepEqual(await balance(p), [5, 0]);
});

test("refund requests are bounded, idempotent and never claim money moved", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 5 }] }); // total 500.00
  const key = randomUUID();
  const first = await tx((c) => requestRefund(c, o.id, refundInput(o, "200.00", key), adminId));
  const replay = await tx((c) => requestRefund(c, o.id, refundInput(o, "200.00", key), adminId));
  assert.equal(first.replayed, false);
  assert.equal(replay.replayed, true);
  assert.equal(replay.refundId, first.refundId);
  assert.equal(await count("SELECT 1 FROM refunds WHERE payment_attempt_id = $1", [o.attempt]), 1);
  await assert.rejects(tx((c) => requestRefund(c, o.id, refundInput(o, "250.00", key), adminId)), (e) => status(e, 409));
  await assert.rejects(
    tx((c) => requestRefund(c, o.id, refundInput(o, "200.00", key, "Different reason"), adminId)),
    (e) => status(e, 409),
  );
  const otherOrder = await order({ lines: [{ product: p, qty: 5 }] });
  await assert.rejects(
    tx((c) => requestRefund(c, otherOrder.id, refundInput(otherOrder, "200.00", key), adminId)),
    (e) => status(e, 409),
  );

  await assert.rejects(tx((c) => requestRefund(c, o.id, refundInput(o, "300.01"), adminId)), (e) => status(e, 409));
  const pending = (await db.query("SELECT status, provider_refund_id FROM refunds WHERE id = $1", [first.refundId])).rows[0];
  assert.deepEqual(pending, { status: "pending", provider_refund_id: null });
  const attempt = (await db.query("SELECT status FROM payment_attempts WHERE id = $1", [o.attempt])).rows[0];
  assert.equal(attempt.status, "refund_pending");
});

test("concurrent cross-order refund key reuse returns one success and one conflict", async () => {
  const firstOrderId = randomUUID();
  const firstAttemptId = randomUUID();
  const secondOrderId = randomUUID();
  const secondAttemptId = randomUUID();
  const key = randomUUID();
  let insertedRefund = null;
  let firstLookups = 0;
  let releaseFirstLookups;
  const firstLookupsBarrier = new Promise((resolve) => {
    releaseFirstLookups = resolve;
  });

  const concurrentClient = (orderId) => {
    let firstLookup = true;
    return {
      query: async (sql, params = []) => {
        if (sql.includes("FROM orders WHERE id = $1 FOR UPDATE")) {
          return {
            rows: [{ id: orderId, status: "paid", order_number: "O-1" }],
          };
        }
        if (sql.includes("FROM provider_refund_events")) return { rows: [] };
        if (sql.includes("FROM payment_attempts") && sql.includes("FOR UPDATE")) {
          return { rows: [{ status: "captured", amount: "200.00" }] };
        }
        if (sql.includes("FROM refunds WHERE idempotency_key = $1")) {
          if (firstLookup) {
            firstLookup = false;
            firstLookups += 1;
            if (firstLookups === 2) releaseFirstLookups();
            await firstLookupsBarrier;
            return { rows: [] };
          }
          return { rows: insertedRefund ? [insertedRefund] : [] };
        }
        if (sql.includes("SUM(amount)") && sql.includes("payment_attempt_id = $1")) {
          return { rows: [{ processed: "0", pending: "0" }] };
        }
        if (
          sql.includes("INSERT INTO refunds") &&
          sql.includes("ON CONFLICT (idempotency_key) DO NOTHING")
        ) {
          if (insertedRefund) return { rows: [] };
          insertedRefund = {
            id: randomUUID(),
            payment_attempt_id: params[0],
            amount: params[2],
            reason: params[3],
          };
          return { rows: [{ id: insertedRefund.id }] };
        }
        if (sql.includes("FROM payment_attempts AS pa")) {
          return {
            rows: [{
              amount: "200.00",
              status: "refund_pending",
              was_captured: true,
              processed: "0.00",
              pending: "100.00",
            }],
          };
        }
        if (sql.includes("FROM manual_payment_reviews")) {
          return { rows: [{ refund_pending: false, pending: false }] };
        }
        if (sql.startsWith("UPDATE payment_attempts") ||
            sql.startsWith("UPDATE orders") ||
            sql.startsWith("INSERT INTO order_status_history")) {
          return { rows: [] };
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
    };
  };

  const results = await Promise.allSettled([
    requestRefund(
      concurrentClient(firstOrderId),
      firstOrderId,
      refundInput({ attempt: firstAttemptId }, "100.00", key),
      adminId,
    ),
    requestRefund(
      concurrentClient(secondOrderId),
      secondOrderId,
      refundInput({ attempt: secondAttemptId }, "100.00", key),
      adminId,
    ),
  ]);
  const successes = results.filter((result) => result.status === "fulfilled");
  const conflicts = results.filter((result) => result.status === "rejected");
  assert.equal(successes.length, 1);
  assert.equal(successes[0].value.replayed, false);
  assert.equal(conflicts.length, 1);
  assert.equal(status(conflicts[0].reason, 409), true);
});

test("a failed refund on one attempt cannot clear another attempt's pending refund", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 2 }] });
  const secondAttempt = await addCapturedAttempt(o.id, o.total);
  const firstRefund = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "100.00"), adminId),
  );
  const secondRefund = await tx((c) =>
    requestRefund(
      c,
      o.id,
      refundInput({ ...o, attempt: secondAttempt }, "200.00"),
      adminId,
    ),
  );

  await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(secondRefund.refundId, "failed", null),
      adminId,
    ),
  );
  const state = await db.query(
    `SELECT o.status AS order_status,
            (SELECT status FROM payment_attempts WHERE id = $2) AS first_attempt,
            (SELECT status FROM payment_attempts WHERE id = $3) AS second_attempt,
            (SELECT status FROM refunds WHERE id = $4) AS first_refund,
            (SELECT status FROM refunds WHERE id = $5) AS second_refund
     FROM orders o WHERE o.id = $1`,
    [o.id, o.attempt, secondAttempt, firstRefund.refundId, secondRefund.refundId],
  );
  assert.deepEqual(state.rows[0], {
    order_status: "refund_pending",
    first_attempt: "refund_pending",
    second_attempt: "captured",
    first_refund: "pending",
    second_refund: "failed",
  });
});

test("one attempt's successful refund does not hide another pending or unpaid attempt", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 2 }] });
  const secondAttempt = await addCapturedAttempt(o.id, o.total);
  const firstRefund = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "100.00"), adminId),
  );
  const secondRefund = await tx((c) =>
    requestRefund(
      c,
      o.id,
      refundInput({ ...o, attempt: secondAttempt }, "200.00"),
      adminId,
    ),
  );
  await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(secondRefund.refundId, "processed", "rfnd_second"),
      adminId,
    ),
  );

  let state = await db.query(
    `SELECT status FROM orders WHERE id = $1`,
    [o.id],
  );
  assert.equal(state.rows[0].status, "refund_pending");

  await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(firstRefund.refundId, "failed", null),
      adminId,
    ),
  );
  state = await db.query(
    `SELECT status FROM orders WHERE id = $1`,
    [o.id],
  );
  assert.equal(state.rows[0].status, "partially_refunded");

  const retry = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "200.00"), adminId),
  );
  await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(retry.refundId, "processed", "rfnd_first"),
      adminId,
    ),
  );
  state = await db.query(
    `SELECT status FROM orders WHERE id = $1`,
    [o.id],
  );
  assert.equal(state.rows[0].status, "refunded");
});

test("recorded refund outcomes progress partial to full and cannot repeat", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 5 }] });
  const a = await tx((c) => requestRefund(c, o.id, refundInput(o, "200.00"), adminId));
  const b = await tx((c) => requestRefund(c, o.id, refundInput(o, "300.00"), adminId));

  await assert.rejects(
    tx((c) => recordRefundOutcome(c, o.id, outcomeInput(randomUUID(), "processed", "rfnd_x1"), adminId)),
    (e) => status(e, 404),
  );
  const partial = await tx((c) => recordRefundOutcome(c, o.id, outcomeInput(a.refundId, "processed", "rfnd_a1"), adminId));
  assert.equal(partial.paymentStatus, "refund_pending");
  await assert.rejects(
    tx((c) => recordRefundOutcome(c, o.id, outcomeInput(a.refundId, "processed", "rfnd_a1"), adminId)),
    (e) => status(e, 409),
  );
  await assert.rejects(
    tx((c) => recordRefundOutcome(c, o.id, outcomeInput(b.refundId, "processed", "rfnd_a1"), adminId)),
    (e) => status(e, 409),
  );

  const failed = await tx((c) => recordRefundOutcome(c, o.id, outcomeInput(b.refundId, "failed", null), adminId));
  assert.equal(failed.paymentStatus, "partially_refunded");
  const afterFailure = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt_status
     FROM orders o JOIN payment_attempts pa ON pa.order_id = o.id
     WHERE o.id = $1`,
    [o.id],
  );
  assert.deepEqual(afterFailure.rows[0], {
    order_status: "partially_refunded",
    attempt_status: "partially_refunded",
  });
  const retry = await tx((c) => requestRefund(c, o.id, refundInput(o, "300.00"), adminId));
  const full = await tx((c) => recordRefundOutcome(c, o.id, outcomeInput(retry.refundId, "processed", "rfnd_b1"), adminId));
  assert.equal(full.paymentStatus, "refunded");
  const finalState = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt FROM orders o
     JOIN payment_attempts pa ON pa.order_id = o.id WHERE o.id = $1`,
    [o.id],
  );
  assert.deepEqual(finalState.rows[0], { order_status: "refunded", attempt: "refunded" });
  await assert.rejects(tx((c) => requestRefund(c, o.id, refundInput(o, "1.00"), adminId)), (e) => status(e, 409));
});

test("a failed refund keeps the payment refundable and a review is resolved on full refund", async () => {
  const p = await product(5);
  const o = await reviewOrder(p);
  await tx((c) => decidePaymentReview(c, o.id, { action: "payment.review", reviewId: o.review, decision: "refund", note: "Wrong amount" }, adminId));
  const request = await tx((c) => requestRefund(c, o.id, refundInput(o, "100.00"), adminId));
  const failed = await tx((c) => recordRefundOutcome(c, o.id, outcomeInput(request.refundId, "failed", null), adminId));
  assert.equal(failed.paymentStatus, "captured");
  const afterFailure = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt_status,
            rf.status AS refund_status, mr.status AS review_status
     FROM orders o
     JOIN payment_attempts pa ON pa.order_id = o.id
     JOIN refunds rf ON rf.payment_attempt_id = pa.id
     JOIN manual_payment_reviews mr ON mr.payment_attempt_id = pa.id
     WHERE o.id = $1 AND rf.id = $2`,
    [o.id, request.refundId],
  );
  assert.deepEqual(afterFailure.rows[0], {
    order_status: "refund_pending",
    attempt_status: "captured",
    refund_status: "failed",
    review_status: "refund_pending",
  });
  assert.equal(
    (await db.query("SELECT resolved_at FROM manual_payment_reviews WHERE id = $1", [o.review])).rows[0].resolved_at,
    null,
  );
  const retry = await tx((c) => requestRefund(c, o.id, refundInput(o, "100.00"), adminId));
  await tx((c) => recordRefundOutcome(c, o.id, outcomeInput(retry.refundId, "processed", "rfnd_r1"), adminId));
  const review = (await db.query("SELECT status, resolved_at FROM manual_payment_reviews WHERE id = $1", [o.review])).rows[0];
  assert.equal(review.status, "resolved_refunded");
  assert.ok(review.resolved_at);
});

test("a failed refund remains retryable without restoring history-derived order status", async () => {
  const p = await product(5);
  const o = await order({ lines: [{ product: p, qty: 2 }] });
  const failedRequest = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "200.00"), adminId),
  );

  await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(failedRequest.refundId, "failed", null),
      adminId,
    ),
  );
  const afterFailure = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt_status,
            rf.status AS refund_status
     FROM orders o
     JOIN payment_attempts pa ON pa.order_id = o.id
     JOIN refunds rf ON rf.payment_attempt_id = pa.id
     WHERE o.id = $1 AND rf.id = $2`,
    [o.id, failedRequest.refundId],
  );
  assert.deepEqual(afterFailure.rows[0], {
    order_status: "refund_pending",
    attempt_status: "captured",
    refund_status: "failed",
  });

  const retry = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "200.00"), adminId),
  );
  const completed = await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(retry.refundId, "processed", "rfnd_retry1"),
      adminId,
    ),
  );
  assert.equal(completed.paymentStatus, "refunded");
  const finalState = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt_status,
            rf.status AS refund_status
     FROM orders o
     JOIN payment_attempts pa ON pa.order_id = o.id
     JOIN refunds rf ON rf.payment_attempt_id = pa.id
     WHERE o.id = $1 AND rf.id = $2`,
    [o.id, retry.refundId],
  );
  assert.deepEqual(finalState.rows[0], {
    order_status: "refunded",
    attempt_status: "refunded",
    refund_status: "processed",
  });
});

test("a failed refund does not overwrite a newer order status", async () => {
  const p = await product(5);
  const o = await order({ orderStatus: "processing", lines: [{ product: p, qty: 1 }] });
  const firstRefund = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "25.00"), adminId),
  );
  await tx((c) =>
    recordRefundOutcome(
      c,
      o.id,
      outcomeInput(firstRefund.refundId, "processed", "rfnd_partial1"),
      adminId,
    ),
  );
  const failedRefund = await tx((c) =>
    requestRefund(c, o.id, refundInput(o, "25.00"), adminId),
  );

  await db.query(
    `UPDATE orders SET status = 'cancelled', cancelled_at = now(), updated_at = now()
     WHERE id = $1`,
    [o.id],
  );
  await db.query(
    `INSERT INTO order_status_history
       (order_id, previous_status, new_status, transition_source, admin_user_id)
     VALUES ($1, 'refund_pending', 'cancelled', 'admin', $2)`,
    [o.id, adminId],
  );
  await tx((c) =>
    recordRefundOutcome(c, o.id, outcomeInput(failedRefund.refundId, "failed", null), adminId),
  );

  const state = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt_status
     FROM orders o JOIN payment_attempts pa ON pa.order_id = o.id
     WHERE o.id = $1`,
    [o.id],
  );
  assert.deepEqual(state.rows[0], {
    order_status: "cancelled",
    attempt_status: "partially_refunded",
  });
});

test("refunds on a shipped order keep its fulfilment status", async () => {
  const p = await product(5);
  const o = await order({ orderStatus: "shipped", lines: [{ product: p, qty: 1 }] });
  const r = await tx((c) => requestRefund(c, o.id, refundInput(o, "40.00"), adminId));
  await tx((c) => recordRefundOutcome(c, o.id, outcomeInput(r.refundId, "processed", "rfnd_s1"), adminId));
  const state = await db.query(
    `SELECT o.status AS order_status, pa.status AS attempt FROM orders o
     JOIN payment_attempts pa ON pa.order_id = o.id WHERE o.id = $1`,
    [o.id],
  );
  assert.deepEqual(state.rows[0], { order_status: "shipped", attempt: "partially_refunded" });
  const history = await count("SELECT 1 FROM order_status_history WHERE order_id = $1 AND admin_user_id = $2", [o.id, adminId]);
  assert.equal(history, 2);
});

test("sending tracking ships the order once, emails the customer once and can be looked up", async () => {
  await applyMigration("20261216120000_remove_products_and_order_alerts");
  await applyMigration("20261217120000_customer_order_emails");
  // The live site can already read these; the emails use them to show each product's photo.
  await db.exec("GRANT SELECT ON products, product_images, media_assets TO beaulakrafts_app");
  await applyMigration("20261205230000_website_content");
  await db.exec("GRANT SELECT ON website_content TO beaulakrafts_app");
  const words = { subject: "S", heading: "H", message: "M", note: "N" };
  await db.query("INSERT INTO website_content (content_key, content_type, content, publication_status) VALUES ('customer-emails', 'email', $1, 'published')",
    [JSON.stringify({ customer_paid: words, customer_shipped: { ...words, subject: "Sent" } })]);
  for (const patch of [{}, { trackingUrl: "javascript:alert(1)" }]) {
    assert.throws(() => parseFulfilmentAction({ action: "order.ship", carrierName: "DTDC", ...patch }), OrderValidationError);
  }

  // Orders left by earlier tests are too old to email.
  await db.query("UPDATE orders SET updated_at = now() - interval '2 days'");
  await db.query("UPDATE orders SET paid_at = now() - interval '2 days' WHERE paid_at IS NOT NULL");
  const p = await product(10);
  const o = await order({ lines: [{ product: p, qty: 2 }] });
  await db.query("UPDATE orders SET paid_at = now() WHERE id = $1", [o.id]);
  const asApp = async (sql, values) => {
    await db.exec("SET ROLE beaulakrafts_app");
    try { return { rows: (await db.query(sql, values)).rows }; } finally { await db.exec("RESET ROLE"); }
  };
  const sent = [];
  const emails = (fail = false) => sendCustomerEmails({ query: asApp }, async (kind, value, wording) => {
    if (fail) throw new Error("down");
    sent.push([kind, value, wording.subject]);
  });

  await emails();
  assert.deepEqual(sent.map(([kind]) => kind), ["customer_paid"]);
  assert.equal(sent[0][1].email, "buyer@example.test");

  const input = parseFulfilmentAction({ action: "order.ship", carrierName: "DTDC", trackingUrl: "https://track.example.test/9" });
  await tx((c) => shipOrder(c, o.id, input, adminId));
  await assert.rejects(tx((c) => shipOrder(c, o.id, input, adminId)), (e) => status(e, 409));
  const saved = (await db.query("SELECT status, order_number FROM orders WHERE id = $1", [o.id])).rows[0];
  assert.equal(saved.status, "shipped");
  assert.equal(await count("SELECT 1 FROM shipments WHERE order_id = $1", [o.id]), 1);
  assert.deepEqual(await balance(p), [8, 0]);

  const log = console.error;
  console.error = () => {};
  try { assert.deepEqual(await emails(true), { sent: 0, failed: 1 }); } finally { console.error = log; }
  await emails();
  assert.equal(sent.length, 1, "a failed email waits before its retry");
  await db.query("UPDATE order_alerts SET last_attempt_at = now() - interval '3 minutes' WHERE sent_at IS NULL");
  await emails();
  await emails();
  assert.deepEqual(sent.map(([kind]) => kind), ["customer_paid", "customer_shipped"]);
  assert.deepEqual(sent.map(([, , subject]) => subject), ["S", "Sent"], "the owner's saved wording is used");
  assert.deepEqual(sent[1][1].shipments, [{ carrier: "DTDC", number: null, url: "https://track.example.test/9" }]);

  // Fixture orders have no BK- prefix, so the saved number replaces the typed one.
  const search = (email) => findTrackedOrder(
    { query: (sql, values) => asApp(sql, [saved.order_number, values[1]]) }, { orderNumber: "BK-7K4MXP", email });
  const found = await search(" Buyer@Example.test ");
  assert.equal(found.status, "shipped");
  assert.deepEqual(Object.keys(found).sort(), ["items", "orderNumber", "shipments", "status"]);
  assert.equal(await search("other@example.test"), null);
});
