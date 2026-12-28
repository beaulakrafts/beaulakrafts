import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  InventoryValidationError,
  applyStockMovement,
  parseStockReceipt,
} from "../src/lib/inventory-validation.ts";
import {
  ProductCatalogError,
  parseProductInput,
  stateForStatus,
  statusNeedsPermission,
} from "../src/lib/product-input.ts";
import {
  FragranceCatalogError,
  validateFragranceId,
  validateFragranceName,
} from "../src/lib/fragrance-validation.ts";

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
const loginGrant = "20261212050000_grant_app_admin_login_tracking";

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

const client = {
  query: async (sql, params) => {
    const result = await db.query(sql, params);
    return { rows: result.rows };
  },
};

function productForm(overrides = {}) {
  const product = {
    name: "Soy candle",
    sku: "CANDLE-1",
    description: "",
    category: "Candles",
    unit: "Piece",
    retailPrice: "499.00",
    minimumOrderQuantity: "1",
    productWeight: "",
    productWeightUnit: "",
    status: "Draft",
    seoTitle: "",
    seoSlug: "",
    seoDescription: "",
    images: [],
    mainImageId: "",
    fragranceNames: [],
    originalBulkPricingTierIds: [],
    bulkPricingTiers: [],
    customisation: {
      fragrance: false,
      colour: false,
      personalisedLabels: false,
      packaging: false,
      customQuantities: false,
    },
    ...overrides,
  };
  const formData = new FormData();
  formData.set("product", JSON.stringify(product));
  return formData;
}

let adminId;
let productId;
let balanceLessProductId;

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of migrations) await applyMigration(name);
  const admin = await db.query(
    "INSERT INTO admin_users (email, display_name) VALUES ('owner@example.test', 'Owner') RETURNING id",
  );
  adminId = admin.rows[0].id;
  const category = await db.query(
    "INSERT INTO categories (name, slug) VALUES ('Jar', 'jar') RETURNING id",
  );
  const insertProduct = (sku) =>
    db.query(
      `INSERT INTO products (category_id, name, sku, unit, product_price)
       VALUES ($1, $2, $2, 'Piece', 100) RETURNING id`,
      [category.rows[0].id, sku],
    );
  productId = (await insertProduct("STOCKED")).rows[0].id;
  balanceLessProductId = (await insertProduct("NO-BALANCE")).rows[0].id;
  await db.query(
    "INSERT INTO inventory_locations (code, name, is_default) VALUES ('MAIN', 'Main Stock', true)",
  );
});

after(async () => {
  await db.close();
});

test("parseProductInput accepts a valid product and trims values", () => {
  const input = parseProductInput(productForm({ name: "  Soy candle " }));
  assert.equal(input.name, "Soy candle");
  assert.equal(input.status, "Draft");
  assert.equal(input.minimumOrderQuantity, 1);
});

test("parseProductInput keeps the chosen saved photo and rejects a bad one", () => {
  const id = randomUUID();
  const mediaAssetId = randomUUID();
  const form = (image) => productForm({ images: [image], mainImageId: id });
  assert.deepEqual(parseProductInput(form({ id, name: "a.jpg", mediaAssetId })).images, [
    { id, name: "a.jpg", mediaAssetId },
  ]);
  assert.throws(
    () => parseProductInput(form({ id, name: "a.jpg", mediaAssetId: "nope" })),
    ProductCatalogError,
  );
});

test("parseProductInput rejects invalid products", () => {
  for (const patch of [
    { name: "" },
    { retailPrice: "12.345" },
    { retailPrice: "-1" },
    { unit: "Barrel" },
    { status: "Deleted" },
    { seoSlug: "Not A Slug" },
    { minimumOrderQuantity: "0" },
    { productWeight: "5" },
    { sizeLength: "8" },
    { sizeLength: "8", sizeWidth: "8", sizeHeight: "-2" },
    { burnTimeHours: "2.5" },
    { burnTimeHours: "501" },
    { careInstructions: "x".repeat(1001) },
    { fragranceNames: ["Rose", "rose"] },
    { mainImageId: randomUUID() },
    { bulkPricingTiers: "nope" },
  ]) {
    assert.throws(
      () => parseProductInput(productForm(patch)),
      ProductCatalogError,
      JSON.stringify(patch),
    );
  }
  assert.throws(() => parseProductInput(new FormData()), ProductCatalogError);
});

test("parseProductInput keeps optional size, burn time and care instructions, or leaves them empty", () => {
  const empty = parseProductInput(productForm({}));
  assert.deepEqual([empty.sizeLength, empty.burnTimeHours, empty.careInstructions], ["", "", ""]);
  const filled = parseProductInput(productForm({
    sizeLength: "8", sizeWidth: "8", sizeHeight: "10.5", burnTimeHours: "25", careInstructions: " Trim the wick. ",
  }));
  assert.deepEqual(
    [filled.sizeLength, filled.sizeWidth, filled.sizeHeight, filled.burnTimeHours, filled.careInstructions],
    ["8", "8", "10.5", "25", "Trim the wick."],
  );
});

test("parseProductInput keeps a typed photo description, and tells an empty box from a missing one", () => {
  const id = randomUUID();
  const photo = (extra) => parseProductInput(productForm({ images: [{ id, name: "a.jpg", ...extra }], mainImageId: id })).images[0];
  assert.equal(photo({ altText: " Snowman sachet " }).altText, "Snowman sachet");
  assert.equal(photo({ altText: "" }).altText, "");
  assert.equal("altText" in photo({}), false);
  assert.throws(() => photo({ altText: "x".repeat(151) }), ProductCatalogError);
});

test("publishing and discontinuing require their own permissions", () => {
  assert.equal(statusNeedsPermission("Draft"), null);
  assert.equal(statusNeedsPermission("Active"), "products.publish");
  assert.equal(
    statusNeedsPermission("Active", {
      publication_status: "published",
      sales_status: "available",
    }),
    null,
  );
  assert.equal(statusNeedsPermission("Archived"), "products.discontinue");
  assert.deepEqual(stateForStatus("Active"), {
    publication_status: "published",
    sales_status: "available",
  });
  assert.equal(stateForStatus("Archived").sales_status, "discontinued");
});

test("fragrance validation trims names and rejects bad input", () => {
  assert.equal(validateFragranceName("  Rose "), "Rose");
  for (const bad of ["", "   ", 5, "x".repeat(101)]) {
    assert.throws(() => validateFragranceName(bad), FragranceCatalogError);
  }
  assert.throws(() => validateFragranceId("nope"), FragranceCatalogError);
  assert.doesNotThrow(() => validateFragranceId(randomUUID()));
});

test("fragrance names are unique regardless of case and spacing", async () => {
  await db.query("INSERT INTO fragrances (name) VALUES ('Rose')");
  await assert.rejects(db.query("INSERT INTO fragrances (name) VALUES (' ROSE ')"));
});

test("parseStockReceipt only accepts positive quantities", () => {
  const base = {
    productId: randomUUID(),
    idempotencyKey: randomUUID(),
    reason: "Delivery",
  };
  assert.equal(parseStockReceipt({ ...base, quantityDelta: 4 }).quantityDelta, 4);
  for (const quantityDelta of [-1, 0]) {
    assert.throws(
      () => parseStockReceipt({ ...base, quantityDelta }),
      InventoryValidationError,
    );
  }
});

function request(product, quantityDelta, key = randomUUID()) {
  return {
    productId: product,
    idempotencyKey: key,
    quantityDelta,
    reason: "Test",
    locationCode: "MAIN",
  };
}

test("receiving stock creates a balance row for a product without one", async () => {
  const before = await db.query(
    "SELECT 1 FROM inventory_balances WHERE product_id = $1",
    [balanceLessProductId],
  );
  assert.equal(before.rows.length, 0);

  const result = await applyStockMovement(
    client,
    request(balanceLessProductId, 7),
    "receipt",
    adminId,
  );
  assert.equal(result.quantityOnHand, 7);
  assert.equal(result.replayed, false);
  const movement = await db.query(
    "SELECT movement_type FROM inventory_movements WHERE product_id = $1",
    [balanceLessProductId],
  );
  assert.deepEqual(movement.rows, [{ movement_type: "receipt" }]);
});

test("adjustments change stock and block going below zero", async () => {
  await applyStockMovement(client, request(productId, 10), "receipt", adminId);
  const result = await applyStockMovement(
    client,
    request(productId, -4),
    "adjustment",
    adminId,
  );
  assert.equal(result.quantityOnHand, 6);

  await assert.rejects(
    applyStockMovement(client, request(productId, -7), "adjustment", adminId),
    (error) => error instanceof InventoryValidationError && error.status === 409,
  );
  const balance = await db.query(
    "SELECT quantity_on_hand::int AS q FROM inventory_balances WHERE product_id = $1",
    [productId],
  );
  assert.equal(balance.rows[0].q, 6);
});

test("a repeated idempotency key is replayed without a second movement", async () => {
  const key = randomUUID();
  const first = await applyStockMovement(
    client,
    request(productId, 3, key),
    "receipt",
    adminId,
  );
  const second = await applyStockMovement(
    client,
    request(productId, 3, key),
    "receipt",
    adminId,
  );
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(second.quantityOnHand, first.quantityOnHand);
  const count = await db.query(
    "SELECT count(*)::int AS n FROM inventory_movements WHERE idempotency_key = $1",
    [key],
  );
  assert.equal(count.rows[0].n, 1);
  const balance = await db.query(
    "SELECT quantity_on_hand::int AS q FROM inventory_balances WHERE product_id = $1",
    [productId],
  );
  assert.equal(balance.rows[0].q, first.quantityOnHand);
});

test("reusing an idempotency key with different data is rejected", async () => {
  const key = randomUUID();
  await applyStockMovement(client, request(productId, 2, key), "receipt", adminId);
  for (const [delta, type] of [
    [5, "receipt"],
    [2, "adjustment"],
  ]) {
    await assert.rejects(
      applyStockMovement(client, request(productId, delta, key), type, adminId),
      (error) => error instanceof InventoryValidationError && error.status === 409,
    );
  }
});

test("unknown products and locations are rejected", async () => {
  await assert.rejects(
    applyStockMovement(client, request(randomUUID(), 1), "receipt", adminId),
    (error) => error.status === 404,
  );
  await assert.rejects(
    applyStockMovement(
      client,
      { ...request(productId, 1), locationCode: "NOPE" },
      "receipt",
      adminId,
    ),
    (error) => error.status === 404,
  );
});

test("login tracking grant is column-limited and rolls back", async () => {
  const privilege = async (kind, column) =>
    (
      await db.query(
        column
          ? `SELECT has_column_privilege('beaulakrafts_app', 'public.admin_users', $1, 'UPDATE') AS ok`
          : `SELECT has_table_privilege('beaulakrafts_app', 'public.admin_users', $1) AS ok`,
        [kind],
      )
    ).rows[0].ok;

  await applyMigration(loginGrant);
  assert.equal(await privilege("last_login_at", true), true);
  assert.equal(await privilege("email", true), false);
  assert.equal(await privilege("status", true), false);
  assert.equal(await privilege("UPDATE"), false);
  assert.equal(await privilege("DELETE"), false);

  await applyMigration(loginGrant, "down");
  assert.equal(await privilege("last_login_at", true), false);
});
