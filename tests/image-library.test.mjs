import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { deleteImageRecord, findImage, listImages, renameImage, replaceImageFile } from "../src/lib/image-library-core.ts";

const require = createRequire(import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });
const ids = {};

async function addAsset(name) {
  const result = await db.query(
    `INSERT INTO media_assets (bucket_name, object_key, original_filename, content_type, byte_size)
     VALUES ('photos', $1, $2, 'image/jpeg', 10) RETURNING id`,
    [`products/${name}`, name],
  );
  return result.rows[0].id;
}

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of [
    "20261205225000_enable_btree_gist",
    "20261205225100_admin_catalog_foundation",
    "20261205225200_products_images_main_image",
    "20261225120000_photo_protection",
    "20261226120000_category_cover",
  ]) {
    const statements = [];
    require(`../migrations/${name}.js`).up({ sql: (statement) => statements.push(statement) });
    for (const statement of statements) await db.exec(statement);
  }
  await db.exec(`ALTER TABLE products ADD COLUMN removed_at timestamptz;
    CREATE TABLE website_content (id serial PRIMARY KEY, content_key text NOT NULL);
    CREATE TABLE website_content_media (website_content_id int NOT NULL REFERENCES website_content(id),
      media_asset_id uuid NOT NULL REFERENCES media_assets(id), slot_key text NOT NULL);
    INSERT INTO website_content (content_key) VALUES ('homepage'), ('homepage.draft'), ('season');`);
  const category = await db.query("INSERT INTO categories (name, slug) VALUES ('Jar', 'jar') RETURNING id");
  ids.free = await addAsset("free.jpg");
  ids.used = await addAsset("used.jpg");
  ids.website = await addAsset("website.jpg");
  ids.phone = await addAsset("phone.jpg");
  ids.draft = await addAsset("draft.jpg");
  ids.cover = await addAsset("cover.jpg");
  await db.query("UPDATE categories SET cover_media_id = $1 WHERE id = $2", [ids.cover, category.rows[0].id]);
  const link = (key, asset, slot) => db.query(
    `INSERT INTO website_content_media (website_content_id, media_asset_id, slot_key)
     SELECT id, $2, $3 FROM website_content WHERE content_key = $1`, [key, asset, slot]);
  await link("homepage", ids.website, "hero");
  await link("homepage.draft", ids.website, "hero");
  await link("season", ids.website, "hero");
  await link("homepage", ids.phone, "hero-mobile");
  await link("homepage.draft", ids.draft, "hero");
  for (const [name, removed] of [["Peony", false], ["Lily", false], ["Old", true]]) {
    const product = randomUUID();
    const image = randomUUID();
    await db.transaction(async (tx) => {
      await tx.exec("SET CONSTRAINTS ALL DEFERRED");
      await tx.query(
        `INSERT INTO products (id, category_id, name, sku, unit, product_price, main_image_id, removed_at)
         VALUES ($1, $2, $3, $3, 'Piece', 100, $4, $5)`,
        [product, category.rows[0].id, name, image, removed ? new Date() : null],
      );
      await tx.query(
        "INSERT INTO product_images (id, product_id, media_asset_id, display_order) VALUES ($1, $2, $3, 0)",
        [image, product, ids.used],
      );
    });
  }
});

after(() => db.close());

test("lists every photo once with the current products that use it", async () => {
  const images = new Map((await listImages(db)).map((image) => [image.id, image]));
  assert.equal(images.size, 6);
  assert.deepEqual(images.get(ids.used).products, ["Lily", "Peony"]);
  assert.deepEqual(images.get(ids.free).products, []);
  assert.deepEqual(images.get(ids.free).places, []);
  assert.deepEqual(images.get(ids.used).places, []);
  assert.deepEqual(images.get(ids.website).places, ["Christmas photo", "Home page top photo (computers)"]);
  assert.deepEqual(images.get(ids.phone).places, ["Home page top photo (phones)"]);
  assert.deepEqual(images.get(ids.draft).places, ["Home page draft (not published)"]);
  assert.deepEqual(images.get(ids.cover).places, ["Category cover: Jar"]);
  assert.equal(images.get(ids.free).objectKey, "products/free.jpg");
});

test("an edited photo replaces the file but stays on its products", async () => {
  await replaceImageFile(db, ids.used, {
    bucketName: "photos", objectKey: "products/edited.jpg", contentType: "image/webp",
    byteSize: 20, checksumSha256: "a".repeat(64),
  });
  assert.deepEqual(await findImage(db, ids.used), { objectKey: "products/edited.jpg", contentType: "image/webp", originalObjectKey: null });
  const image = (await listImages(db)).find(({ id }) => id === ids.used);
  assert.deepEqual([image.name, image.products], ["used.jpg", ["Lily", "Peony"]]);
  await assert.rejects(findImage(db, randomUUID()), { status: 404 });
  await assert.rejects(findImage(db, "nope"), { status: 404 });
  await assert.rejects(replaceImageFile(db, randomUUID(), {
    bucketName: "photos", objectKey: "products/x.jpg", contentType: "image/jpeg",
    byteSize: 20, checksumSha256: "a".repeat(64),
  }), { status: 404 });
});

test("renaming changes only the name", async () => {
  const before = (await listImages(db)).find(({ id }) => id === ids.website);
  assert.deepEqual(await renameImage(db, ids.website, "  Rose candle  "), { id: ids.website, name: "Rose candle" });
  assert.deepEqual((await listImages(db)).find(({ id }) => id === ids.website), { ...before, name: "Rose candle" });
  for (const name of ["", "   ", undefined, 5, "a".repeat(256)]) {
    await assert.rejects(renameImage(db, ids.website, name), { status: 400 });
  }
  await assert.rejects(renameImage(db, randomUUID(), "Rose"), { status: 404 });
  await assert.rejects(renameImage(db, "nope", "Rose"), { status: 404 });
});

const remove = (id) => db.transaction((tx) => deleteImageRecord(tx, id));

test("deletes only photos that nothing uses", async () => {
  await assert.rejects(remove(ids.used), { status: 409 });
  await assert.rejects(remove(ids.website), { status: 409 });
  await assert.rejects(remove(ids.phone), { status: 409 });
  await assert.rejects(remove(ids.draft), { status: 409 });
  await assert.rejects(remove(ids.cover), { status: 409 });
  assert.deepEqual(await remove(ids.free), {
    bucketName: "photos",
    objectKey: "products/free.jpg",
    originalObjectKey: null,
  });
  await assert.rejects(remove(ids.free), { status: 404 });
  await assert.rejects(remove("nope"), { status: 404 });
  assert.equal((await listImages(db)).length, 5);
});

test("a photo only removed products use can be deleted, and a refusal changes nothing", async () => {
  const links = async () => (await db.query("SELECT count(*)::int AS n FROM product_images")).rows[0].n;
  // The earlier refusal kept the removed product's photo too.
  assert.equal(await links(), 3);
  const second = await addAsset("second.jpg");
  const old = (await db.query("SELECT id FROM products WHERE name = 'Old'")).rows[0].id;
  const spare = (await db.query(
    "INSERT INTO product_images (product_id, media_asset_id, display_order) VALUES ($1, $2, 1) RETURNING id", [old, second],
  )).rows[0].id;
  await db.query("UPDATE products SET removed_at = now()");
  await remove(ids.used);
  assert.equal(await links(), 1);
  assert.equal((await db.query("SELECT main_image_id AS id FROM products WHERE name = 'Old'")).rows[0].id, spare);
  await remove(second);
  assert.equal(await links(), 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM products")).rows[0].n, 3);
});
