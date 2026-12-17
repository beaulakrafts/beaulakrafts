import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { deleteCategoryRecord } from "../src/lib/category-core.ts";
import { listedInCategory } from "../src/lib/public-product-filter.ts";

const require = createRequire(import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });
const ids = {};

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of [
    "20261205225000_enable_btree_gist",
    "20261205225100_admin_catalog_foundation",
    "20261205225200_products_images_main_image",
    "20261205230000_website_content",
    "20261218120000_category_delete_and_photo_edit",
    "20261218180000_product_extra_categories",
  ]) {
    const statements = [];
    require(`../migrations/${name}.js`).up({ sql: (statement) => statements.push(statement) });
    for (const statement of statements) await db.exec(statement);
  }
  await db.exec(`ALTER TABLE products ADD COLUMN removed_at timestamptz;
    GRANT SELECT ON categories, products, website_content TO beaulakrafts_app;
    GRANT UPDATE ON website_content TO beaulakrafts_app;`);
  for (const name of ["empty", "used", "past", "extra", "past-extra"]) {
    const { rows } = await db.query("INSERT INTO categories (name, slug) VALUES ($1, $1) RETURNING id", [name]);
    ids[name] = rows[0].id;
  }
  const asset = await db.query(
    `INSERT INTO media_assets (bucket_name, object_key, original_filename, content_type, byte_size)
     VALUES ('photos', 'a.jpg', 'a.jpg', 'image/jpeg', 10) RETURNING id`,
  );
  for (const [name, removedAt] of [["used", null], ["past", new Date()]]) {
    const product = randomUUID();
    const image = randomUUID();
    await db.transaction(async (tx) => {
      await tx.exec("SET CONSTRAINTS ALL DEFERRED");
      await tx.query(
        `INSERT INTO products (id, category_id, name, sku, unit, product_price, main_image_id, removed_at)
         VALUES ($1, $2, $3, $3, 'Piece', 100, $4, $5)`,
        [product, ids[name], name, image, removedAt],
      );
      await tx.query(
        "INSERT INTO product_images (id, product_id, media_asset_id, display_order) VALUES ($1, $2, $3, 0)",
        [image, product, asset.rows[0].id],
      );
    });
  }
  await db.query(
    "INSERT INTO website_content (content_key, content_type, title, content) VALUES ('homepage', 'homepage', 'Home', $1::jsonb), ('other', 'season', 'Other', '{}')",
    [JSON.stringify({ collections: { visible: true, categoryIds: [ids.used, ids.empty] } })],
  );
  // "used" is also listed in "extra"; the product that was removed was also in "past-extra".
  await db.query(
    `INSERT INTO product_extra_categories
     SELECT p.id, c.id FROM products p JOIN categories c
       ON (p.name, c.name) IN (('used', 'extra'), ('past', 'past-extra'))`,
  );
  // From here on, only what the website itself may do.
  await db.exec("SET ROLE beaulakrafts_app");
});

after(() => db.close());

test("keeps a category that has products, even removed ones", async () => {
  assert.equal(await deleteCategoryRecord(db, ids.used), "in-use");
  assert.equal(await deleteCategoryRecord(db, ids.past), "in-use");
  assert.equal(await deleteCategoryRecord(db, ids.extra), "in-use");
});

test("a product is listed in its main and its extra category only", async () => {
  const listed = async (id) =>
    (await db.query(`SELECT p.name FROM products AS p WHERE ${listedInCategory("$1::uuid")}`, [id])).rows.map(({ name }) => name);
  assert.deepEqual(await listed(ids.used), ["used"]);
  assert.deepEqual(await listed(ids.extra), ["used"]);
  assert.deepEqual(await listed(ids.empty), []);
});

test("a removed product does not keep its extra category", async () => {
  assert.equal(await deleteCategoryRecord(db, ids["past-extra"]), "deleted");
});

test("deletes an empty category and takes it off the home page list", async () => {
  assert.equal(await deleteCategoryRecord(db, ids.empty), "deleted");
  const { rows } = await db.query("SELECT content FROM website_content WHERE content_key = 'homepage'");
  assert.deepEqual(rows[0].content, { collections: { visible: true, categoryIds: [ids.used] } });
  assert.equal(await deleteCategoryRecord(db, ids.empty), "missing");
});
