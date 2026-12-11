import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  InventoryValidationError,
  computeNewQuantity,
  parseStockAdjustment,
} from "../src/lib/inventory-validation.ts";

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
const grant = "20261212010000_grant_app_inventory_management";

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

const valid = {
  productId: randomUUID(),
  idempotencyKey: randomUUID(),
  quantityDelta: 5,
  reason: "Stock count",
};

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of migrations) await applyMigration(name);
});

after(async () => {
  await db.close();
});

test("parseStockAdjustment accepts valid input and defaults to MAIN", () => {
  const input = parseStockAdjustment({ ...valid, reason: "  Stock count " });
  assert.equal(input.locationCode, "MAIN");
  assert.equal(input.reason, "Stock count");
  assert.equal(input.quantityDelta, 5);
});

test("parseStockAdjustment rejects invalid input", () => {
  for (const patch of [
    { productId: "nope" },
    { idempotencyKey: "nope" },
    { quantityDelta: 0 },
    { quantityDelta: 1.5 },
    { quantityDelta: "5" },
    { quantityDelta: 1_000_001 },
    { reason: " a " },
    { reason: "x".repeat(501) },
    { locationCode: "bad code!" },
  ]) {
    assert.throws(
      () => parseStockAdjustment({ ...valid, ...patch }),
      InventoryValidationError,
    );
  }
  assert.throws(() => parseStockAdjustment(null), InventoryValidationError);
});

test("computeNewQuantity blocks negative and below-reserved stock", () => {
  assert.equal(computeNewQuantity(10, 2, -8), 2);
  assert.equal(computeNewQuantity(10, 2, 5), 15);
  assert.throws(() => computeNewQuantity(3, 0, -4), /below 0/);
  assert.throws(() => computeNewQuantity(10, 4, -7), /reserved/);
});

test("grant migration gives limited inventory access and rolls back", async () => {
  const table = async (name, kind) =>
    (
      await db.query(
        `SELECT has_table_privilege('beaulakrafts_app', $1, $2) AS allowed`,
        [name, kind],
      )
    ).rows[0].allowed;
  const column = async (name, col) =>
    (
      await db.query(
        `SELECT has_column_privilege('beaulakrafts_app', $1, $2, 'UPDATE') AS allowed`,
        [name, col],
      )
    ).rows[0].allowed;

  await applyMigration(grant);
  assert.equal(await table("public.inventory_locations", "SELECT"), true);
  assert.equal(await table("public.inventory_balances", "INSERT"), true);
  assert.equal(await column("public.inventory_balances", "quantity_on_hand"), true);
  assert.equal(await column("public.inventory_balances", "quantity_reserved"), false);
  assert.equal(await table("public.inventory_movements", "INSERT"), true);
  assert.equal(await table("public.inventory_movements", "UPDATE"), false);
  assert.equal(await table("public.inventory_movements", "DELETE"), false);

  await applyMigration(grant, "down");
  assert.equal(await table("public.inventory_balances", "SELECT"), false);
  assert.equal(await table("public.inventory_movements", "INSERT"), false);
});

test("schema rejects invalid balances and immutable movements", async () => {
  const category = await db.query(
    "INSERT INTO categories (name, slug) VALUES ('Jar', 'jar') RETURNING id",
  );
  const product = await db.query(
    `INSERT INTO products (category_id, name, sku, unit, product_price)
     VALUES ($1, 'P', 'SKU-1', 'Piece', 100) RETURNING id`,
    [category.rows[0].id],
  );
  const location = await db.query(
    "INSERT INTO inventory_locations (code, name, is_default) VALUES ('MAIN', 'Main Stock', true) RETURNING id",
  );
  const params = [location.rows[0].id, product.rows[0].id];
  await db.query(
    "INSERT INTO inventory_balances (location_id, product_id, quantity_on_hand, quantity_reserved) VALUES ($1, $2, 5, 2)",
    params,
  );

  await assert.rejects(
    db.query(
      "UPDATE inventory_balances SET quantity_on_hand = 1 WHERE location_id = $1 AND product_id = $2",
      params,
    ),
  );
  await db.query(
    `INSERT INTO inventory_movements
       (location_id, product_id, movement_type, quantity_delta, quantity_after, idempotency_key, reason)
     VALUES ($1, $2, 'adjustment', 3, 8, $3, 'Count')`,
    [...params, randomUUID()],
  );
  await assert.rejects(
    db.query("UPDATE inventory_movements SET reason = 'x'"),
  );
  const availability = await db.query(
    "SELECT available_quantity::int AS q FROM product_availability WHERE product_id = $1",
    [params[1]],
  );
  assert.equal(availability.rows[0].q, 3);
});
