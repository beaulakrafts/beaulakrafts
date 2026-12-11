import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  OrderValidationError,
  allowedTransitions,
  escapeLike,
  parseOrderFilters,
  parseStatusUpdate,
  permissionForTransition,
} from "../src/lib/order-validation.ts";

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
];
const grant = "20261212020000_grant_app_order_management";

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of migrations) await applyMigration(name);
});

after(async () => {
  await db.close();
});

test("only safe forward transitions and pre-shipment cancellations are allowed", () => {
  assert.deepEqual(allowedTransitions("paid"), ["processing", "cancelled"]);
  assert.deepEqual(allowedTransitions("shipped"), ["delivered"]);
  assert.deepEqual(allowedTransitions("payment_failed"), ["cancelled"]);
  for (const status of [
    "pending_payment",
    "manual_payment_review",
    "delivered",
    "cancelled",
    "refunded",
  ]) {
    assert.deepEqual(allowedTransitions(status), []);
  }
  // Payment states can never be set manually.
  for (const from of ["pending_payment", "payment_failed", "processing"]) {
    assert.ok(!allowedTransitions(from).includes("paid"));
  }
  assert.equal(permissionForTransition("cancelled"), "orders.cancel");
  assert.equal(permissionForTransition("processing"), "orders.update");
});

test("parseStatusUpdate validates transition, reason and shape", () => {
  const ok = parseStatusUpdate({
    status: "processing",
    expectedStatus: "paid",
    reason: "  Started packing ",
  });
  assert.equal(ok.reason, "Started packing");

  for (const body of [
    null,
    { status: "paid", expectedStatus: "pending_payment", reason: "Manual" },
    { status: "delivered", expectedStatus: "paid", reason: "Skip ahead" },
    { status: "bogus", expectedStatus: "paid", reason: "Test" },
    { status: "processing", expectedStatus: "paid", reason: "a" },
    { status: "processing", expectedStatus: "paid", reason: "x".repeat(501) },
    { status: "processing", reason: "Test" },
  ]) {
    assert.throws(() => parseStatusUpdate(body), OrderValidationError);
  }
});

test("parseOrderFilters sanitises query-string input", () => {
  assert.deepEqual(
    parseOrderFilters({
      q: " BK-1 ",
      from: "2026-12-01",
      to: "2026-02-31",
      payment: "captured",
      fulfilment: "nope",
      page: "0",
    }),
    {
      query: "BK-1",
      from: "2026-12-01",
      to: null,
      payment: "captured",
      fulfilment: null,
      page: 1,
    },
  );
  assert.equal(parseOrderFilters({ page: "3" }).page, 3);
  assert.equal(escapeLike("50%_off\\"), "50\\%\\_off\\\\");
});

test("grant migration gives limited order access and rolls back", async () => {
  const table = async (name, kind) =>
    (
      await db.query(
        `SELECT has_table_privilege('beaulakrafts_app', $1, $2) AS allowed`,
        [name, kind],
      )
    ).rows[0].allowed;
  const column = async (col) =>
    (
      await db.query(
        `SELECT has_column_privilege('beaulakrafts_app', 'public.orders', $1, 'UPDATE') AS allowed`,
        [col],
      )
    ).rows[0].allowed;

  await applyMigration(grant);
  assert.equal(await table("public.orders", "SELECT"), true);
  assert.equal(await table("public.orders", "UPDATE"), false);
  assert.equal(await table("public.orders", "INSERT"), false);
  assert.equal(await table("public.orders", "DELETE"), false);
  assert.equal(await column("status"), true);
  assert.equal(await column("cancelled_at"), true);
  assert.equal(await column("total_amount"), false);
  assert.equal(await column("paid_at"), false);
  assert.equal(await table("public.order_status_history", "INSERT"), true);
  assert.equal(await table("public.order_status_history", "UPDATE"), false);
  assert.equal(await table("public.payment_attempts", "UPDATE"), false);
  assert.equal(await table("public.order_items", "INSERT"), false);

  await applyMigration(grant, "down");
  assert.equal(await table("public.orders", "SELECT"), false);
  assert.equal(await table("public.order_status_history", "INSERT"), false);
});

test("schema audit rules protect order history", async () => {
  const admin = await db.query(
    "INSERT INTO admin_users (email, display_name) VALUES ('a@example.com', 'Admin') RETURNING id",
  );
  const order = await db.query(
    `INSERT INTO orders (order_number, status, contact_name, contact_email,
       contact_phone_e164, items_subtotal, shipping_amount, total_amount)
     VALUES ('T-1', 'paid', 'N', 'n@example.com', '+910000000000', 100, 0, 100)
     RETURNING id`,
  );
  const id = order.rows[0].id;

  await db.query("UPDATE orders SET status = 'processing', updated_at = now() WHERE id = $1", [id]);
  await assert.rejects(
    db.query("UPDATE orders SET total_amount = 1, items_subtotal = 1 WHERE id = $1", [id]),
    /immutable/,
  );
  await assert.rejects(db.query("DELETE FROM orders WHERE id = $1", [id]));

  await db.query(
    `INSERT INTO order_status_history
       (order_id, previous_status, new_status, transition_source, admin_user_id, reason)
     VALUES ($1, 'paid', 'processing', 'admin', $2, 'Packing')`,
    [id, admin.rows[0].id],
  );
  await assert.rejects(
    db.query(
      `INSERT INTO order_status_history (order_id, new_status, transition_source, reason)
       VALUES ($1, 'processing', 'admin', 'No admin')`,
      [id],
    ),
  );
  await assert.rejects(db.query("UPDATE order_status_history SET reason = 'x'"));
});
