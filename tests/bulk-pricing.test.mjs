import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  BulkPricingConflictError,
  syncBulkPricingTiers,
} from "../src/lib/bulk-pricing.ts";
import { getCheckoutCatalog, lockCheckoutCatalog } from "../src/lib/checkout-catalog.ts";
import { checkoutUnitPricing } from "../src/lib/checkout-validation.ts";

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
  "20261207020000_add_fragrance_active_status",
  "20261210021000_version_bulk_pricing_tiers",
];
let categoryId;
let migratedTierId;

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

async function createProduct() {
  const result = await db.query(
    `INSERT INTO products (category_id, name, sku, unit, product_price)
     VALUES ($1, 'Product', $2, 'Piece', 100) RETURNING id`,
    [categoryId, randomUUID()],
  );
  return result.rows[0].id;
}

async function addTier(productId, minimum, maximum, price) {
  const result = await db.query(
    `INSERT INTO bulk_pricing_tiers (product_id, minimum_quantity, maximum_quantity, unit_price)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [productId, minimum, maximum, price],
  );
  return result.rows[0].id;
}

async function tiers(productId) {
  return (await db.query(
    `SELECT id, minimum_quantity, maximum_quantity, unit_price::text, is_active
     FROM bulk_pricing_tiers WHERE product_id = $1 ORDER BY minimum_quantity, created_at, id`,
    [productId],
  )).rows;
}

async function save(productId, originalIds, submitted, name = "Updated") {
  await db.exec("BEGIN");
  try {
    await db.query("SELECT id FROM products WHERE id = $1 FOR UPDATE", [productId]);
    await db.query("UPDATE products SET name = $2 WHERE id = $1", [productId, name]);
    await syncBulkPricingTiers(db, productId, originalIds, submitted);
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

const tier = (minimumQuantity, maximumQuantity, unitPrice) => ({
  minimumQuantity,
  maximumQuantity,
  unitPrice,
});

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const migration of migrations.slice(0, -1)) await applyMigration(migration);
  categoryId = (await db.query(
    "INSERT INTO categories (name, slug) VALUES ('Test', 'test') RETURNING id",
  )).rows[0].id;
  const productId = await createProduct();
  migratedTierId = await addTier(productId, 10, 19, "80");
  await applyMigration(migrations[migrations.length - 1]);
});

test("existing tiers remain active after migration", async () => {
  const result = await db.query(
    "SELECT is_active FROM bulk_pricing_tiers WHERE id = $1",
    [migratedTierId],
  );
  assert.equal(result.rows[0].is_active, true);
});

test("migration can roll back and reapply before any tiers are retired", async () => {
  await applyMigration("20261210021000_version_bulk_pricing_tiers", "down");
  await applyMigration("20261210021000_version_bulk_pricing_tiers");
  const result = await db.query(
    "SELECT is_active FROM bulk_pricing_tiers WHERE id = $1",
    [migratedTierId],
  );
  assert.equal(result.rows[0].is_active, true);
});

test("restricted checkout catalog locks and reads current tier boundaries", async () => {
  await applyMigration("20261212090000_checkout_catalog_access");
  await applyMigration("20261212180000_checkout_bulk_pricing");
  await applyMigration("20261212190000_lock_checkout_catalog");
  await applyMigration("20261218200000_product_colours");
  const productId = await createProduct();
  await db.query("UPDATE products SET publication_status = 'published' WHERE id = $1", [productId]);
  const tierId = await addTier(productId, 10, 19, "80.00");
  await db.exec("SET ROLE beaulakrafts_app");
  await db.exec("BEGIN");
  try {
    await lockCheckoutCatalog(db, [productId]);
    const [product] = await getCheckoutCatalog(db, [productId]);
    assert.equal(checkoutUnitPricing(product, 9).unitPrice, "100.00");
    assert.equal(checkoutUnitPricing(product, 10).tier.id, tierId);
    assert.equal(checkoutUnitPricing(product, 19).unitPrice, "80.00");
    assert.equal(checkoutUnitPricing(product, 20).unitPrice, "100.00");
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  } finally {
    await db.exec("RESET ROLE");
  }
});

after(async () => {
  await db.close();
});

test("unchanged tiers retain their IDs and do not create historical rows", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, 19, "80.00");
  await save(productId, [tierId], [tier(10, 19, "080.0")]);
  assert.deepEqual((await tiers(productId)).map((row) => [row.id, row.is_active]), [
    [tierId, true],
  ]);
});

test("adding a tier preserves existing tiers", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, 19, "80.00");
  await save(productId, [tierId], [tier(10, 19, "80"), tier(20, null, "70")]);
  const rows = await tiers(productId);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, tierId);
  assert.equal(rows[1].is_active, true);
});

for (const [label, replacement] of [
  ["price", tier(10, 19, "75")],
  ["quantity range", tier(11, 25, "80")],
]) {
  test(`changing a tier's ${label} retires the old row`, async () => {
    const productId = await createProduct();
    const oldId = await addTier(productId, 10, 19, "80");
    await save(productId, [oldId], [replacement]);
    const rows = await tiers(productId);
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.id === oldId).is_active, false);
    assert.equal(rows.filter((row) => row.is_active).length, 1);
    assert.notEqual(rows.find((row) => row.is_active).id, oldId);
  });
}

test("removing a tier retires it without deleting it", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, null, "80");
  await save(productId, [tierId], []);
  assert.deepEqual((await tiers(productId)).map((row) => [row.id, row.is_active]), [
    [tierId, false],
  ]);
});

test("a referenced tier and its immutable order snapshot survive a price change", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, 19, "80");
  const orderId = (await db.query(
    `INSERT INTO orders (order_number, contact_name, contact_email, contact_phone_e164,
                         items_subtotal, total_amount)
     VALUES ($1, 'Customer', 'customer@example.test', '+911234567890', 800, 800)
     RETURNING id`,
    [randomUUID()],
  )).rows[0].id;
  await db.query(
    `INSERT INTO order_items (
       order_id, product_id, bulk_pricing_tier_id, product_name_snapshot, sku_snapshot,
       unit_snapshot, quantity, pricing_source, unit_price_snapshot, line_total_snapshot,
       bulk_tier_snapshot, product_snapshot
     ) VALUES ($1, $2, $3, 'Product', 'SKU', 'Piece', 10, 'bulk_tier', 80, 800,
               '{"unit_price":"80.00"}', '{}')`,
    [orderId, productId, tierId],
  );
  await save(productId, [tierId], [tier(10, 19, "75")]);
  const item = (await db.query(
    `SELECT bulk_pricing_tier_id, unit_price_snapshot::text, bulk_tier_snapshot
     FROM order_items WHERE order_id = $1`,
    [orderId],
  )).rows[0];
  assert.equal(item.bulk_pricing_tier_id, tierId);
  assert.equal(item.unit_price_snapshot, "80.00");
  assert.deepEqual(item.bulk_tier_snapshot, { unit_price: "80.00" });
  assert.equal((await tiers(productId)).find((row) => row.id === tierId).is_active, false);
  await assert.rejects(
    db.query("DELETE FROM bulk_pricing_tiers WHERE id = $1", [tierId]),
    (error) => error.code === "23001",
  );
});

test("overlapping active ranges fail and roll back product and tier changes", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, 19, "80");
  await assert.rejects(
    save(productId, [tierId], [tier(10, 20, "75"), tier(20, 30, "70")]),
    (error) => error.code === "23P01",
  );
  const rows = await tiers(productId);
  assert.deepEqual(rows.map((row) => [row.id, row.is_active]), [[tierId, true]]);
  assert.equal((await db.query("SELECT name FROM products WHERE id = $1", [productId])).rows[0].name, "Product");
});

test("minimum order checks ignore retired tiers but reject incompatible active ones", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 1, 5, "80");
  await db.exec("BEGIN");
  try {
    await db.query("SELECT id FROM products WHERE id = $1 FOR UPDATE", [productId]);
    await db.query("UPDATE products SET minimum_order_quantity = 10 WHERE id = $1", [productId]);
    await syncBulkPricingTiers(db, productId, [tierId], [tier(10, 20, "75")]);
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
  await assert.rejects(
    db.query("UPDATE products SET minimum_order_quantity = 21 WHERE id = $1", [productId]),
    /A bulk tier must include an orderable quantity/,
  );
  assert.equal((await db.query("SELECT minimum_order_quantity FROM products WHERE id = $1", [productId])).rows[0].minimum_order_quantity, 10);
});

test("a stale administrator cannot overwrite a later tier edit", async () => {
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, 19, "80");
  await save(productId, [tierId], [tier(10, 19, "75")], "First edit");
  await assert.rejects(
    save(productId, [tierId], [tier(10, 19, "70")], "Stale edit"),
    BulkPricingConflictError,
  );
  assert.equal((await db.query("SELECT name FROM products WHERE id = $1", [productId])).rows[0].name, "First edit");
  assert.equal((await tiers(productId)).find((row) => row.is_active).unit_price, "75.00");
});

test("the runtime role receives only the new tier update column", async () => {
  const result = await db.query(
    `SELECT has_column_privilege('beaulakrafts_app', 'bulk_pricing_tiers', 'is_active', 'UPDATE') AS active_update,
            has_column_privilege('beaulakrafts_app', 'bulk_pricing_tiers', 'unit_price', 'UPDATE') AS price_update,
            has_table_privilege('beaulakrafts_app', 'bulk_pricing_tiers', 'UPDATE') AS table_update`,
  );
  assert.deepEqual(result.rows[0], { active_update: true, price_update: false, table_update: false });
  const productId = await createProduct();
  const tierId = await addTier(productId, 10, 19, "80");
  await db.exec(`
    GRANT SELECT, INSERT ON bulk_pricing_tiers TO beaulakrafts_app;
    GRANT SELECT ON products TO beaulakrafts_app;
    SET ROLE beaulakrafts_app;
  `);
  try {
    await db.exec("BEGIN");
    try {
      await syncBulkPricingTiers(db, productId, [tierId], [tier(10, 19, "75")]);
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
    await assert.rejects(
      db.query("UPDATE bulk_pricing_tiers SET unit_price = 75 WHERE id = $1", [tierId]),
      (error) => error.code === "42501",
    );
  } finally {
    await db.exec("RESET ROLE");
  }
});

test("rollback migration refuses to discard retired tiers", async () => {
  await assert.rejects(
    applyMigration("20261210021000_version_bulk_pricing_tiers", "down"),
    /Cannot roll back bulk tier versioning while retired tiers exist/,
  );
});
