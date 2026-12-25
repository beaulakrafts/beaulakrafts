import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import sharp from "sharp";
import { makePublicCopy } from "../src/lib/photo-processing.ts";
import { isAllowedPhotoReferrer, isServablePhotoKey } from "../src/lib/photo-referrer.ts";
import { findOrphans, loadPhotos, needsProtection, protectBatch, protectPhoto } from "../src/lib/photo-protection-run.ts";
import { PROTECTION_VERSION } from "../src/lib/photo-config.ts";

const require = createRequire(import.meta.url);

// A plain grey photo with camera and GPS details, as a phone would save it.
async function photo(width, height, format = "jpeg") {
  return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 110, b: 100 } } })
    .withExif({ IFD0: { Make: "PhoneCo" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "17/1 23/1 0/1" } })
    [format]()
    .toBuffer();
}

test("the public copy is WebP, at most 1600px, unmarked and free of hidden details", async () => {
  const input = await photo(3200, 2400);
  assert.ok((await sharp(input).metadata()).exif, "the test photo starts with camera data");
  const out = await makePublicCopy(input);
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, "webp");
  assert.deepEqual([meta.width, meta.height], [1600, 1200]);
  assert.equal(meta.exif, undefined);
  // Nothing is drawn on the photo: the middle stays the same plain grey.
  const plain = await sharp(input).resize(1600).raw().toBuffer({ resolveWithObject: true });
  const copy = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const at = (img, x, y) => img.data[(y * img.info.width + x) * img.info.channels];
  for (let y = 320; y < 680; y += 40) {
    for (let x = 420; x < 780; x += 40) assert.ok(Math.abs(at(copy, x, y) - at(plain, x, y)) <= 8);
  }
});

test("a small photo is never enlarged, and a tall one is limited by its height", async () => {
  const small = await sharp(await makePublicCopy(await photo(500, 400, "png"))).metadata();
  assert.deepEqual([small.format, small.width, small.height], ["webp", 500, 400]);
  const tall = await sharp(await makePublicCopy(await photo(1500, 2000))).metadata();
  assert.deepEqual([tall.width, tall.height], [1200, 1600]);
});

test("a broken file is refused instead of being published", async () => {
  await assert.rejects(makePublicCopy(Buffer.from("not a photo")));
});

test("photos load on our site, apps and search, but not on other websites", () => {
  for (const ok of [null, "", "https://beaulakrafts.com/shop", "https://www.beaulakrafts.com/", "http://localhost:3000/",
    "https://www.google.com/", "https://www.google.co.in/search?q=candles", "https://images.google.co.uk/",
    "https://web.whatsapp.com/", "https://l.instagram.com/", "https://m.facebook.com/", "https://lm.facebook.com/"]) {
    assert.equal(isAllowedPhotoReferrer(ok), true, String(ok));
  }
  for (const blocked of ["https://othershop.com/", "https://beaulakrafts.com.evil.com/", "https://fakebeaulakrafts.com/",
    "https://google.com.evil.net/", "not a url"]) {
    assert.equal(isAllowedPhotoReferrer(blocked), false, blocked);
  }
});

test("only public copies can be served, never the originals", () => {
  assert.equal(isServablePhotoKey("products/0b6c3a3e-6c39-4e0f-9a59-5d2f6b8e1a11.webp"), true);
  assert.equal(isServablePhotoKey("banners/0b6c3a3e-6c39-4e0f-9a59-5d2f6b8e1a11.webp"), false);
  assert.equal(isServablePhotoKey("originals/0b6c3a3e-6c39-4e0f-9a59-5d2f6b8e1a11.jpg"), false);
  assert.equal(isServablePhotoKey("products/../originals/x.jpg"), false);
});

const db = new PGlite({ extensions: { btree_gist } });
const files = new Map();
const storage = {
  get: async (key) => files.get(key)?.body ?? null,
  put: async (key, body, type) => { files.set(key, { body, type }); },
  remove: async (key) => { files.delete(key); },
  list: async () => [...files.keys()],
};

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of [
    "20261205225000_enable_btree_gist",
    "20261205225100_admin_catalog_foundation",
    "20261205225200_products_images_main_image",
    "20261225120000_photo_protection",
  ]) {
    const statements = [];
    require(`../migrations/${name}.js`).up({ sql: (statement) => statements.push(statement) });
    for (const statement of statements) await db.exec(statement);
  }
});
after(() => db.close());

test("existing photos are protected once, keep their original, and lose their old public file", async () => {
  const oldKeys = ["products/old-1.jpg", "products/old-2.png"];
  files.set(oldKeys[0], { body: await photo(1600, 1200), type: "image/jpeg" });
  files.set(oldKeys[1], { body: await photo(800, 800, "png"), type: "image/png" });
  files.set("products/earlier-edit.jpg", { body: await photo(100, 100), type: "image/jpeg" });
  for (const [key, type] of [[oldKeys[0], "image/jpeg"], [oldKeys[1], "image/png"]]) {
    await db.query(
      `INSERT INTO media_assets (bucket_name, object_key, original_filename, content_type, byte_size)
       VALUES ('photos', $1, 'x', $2, 10)`,
      [key, type],
    );
  }
  const before = files.get(oldKeys[0]).body;

  for (const p of (await loadPhotos(db)).filter(needsProtection)) assert.equal(await protectPhoto(db, storage, p), true);
  const done = await loadPhotos(db);
  for (const p of done) {
    assert.equal(p.protection_version, PROTECTION_VERSION);
    assert.match(p.object_key, /^products\/.+\.webp$/);
    assert.match(p.original_object_key, /^originals\//);
    assert.ok(files.has(p.object_key) && files.has(p.original_object_key));
  }
  // The untouched file is kept as the original, and the old public address is gone.
  assert.ok(done.some((p) => files.get(p.original_object_key).body.equals(before)));
  for (const key of oldKeys) assert.equal(files.has(key), false);

  // A second run finds nothing to do, so nothing is processed twice.
  assert.equal((await loadPhotos(db)).filter(needsProtection).length, 0);
  const count = files.size;
  // Even a stale copy of a photo row changes nothing.
  assert.equal(await protectPhoto(db, storage, { ...done[0], protection_version: 0 }), false);
  assert.equal(files.size, count);
  assert.deepEqual((await loadPhotos(db)).map((p) => p.object_key), done.map((p) => p.object_key));

  assert.deepEqual(await findOrphans(db, storage), ["products/earlier-edit.jpg"]);
});

test("the admin button works in small batches, then moves old copies out of reach", async () => {
  for (const name of ["a", "b", "c", "d"]) {
    files.set(`products/batch-${name}.jpg`, { body: await photo(400, 300), type: "image/jpeg" });
    await db.query(
      `INSERT INTO media_assets (bucket_name, object_key, original_filename, content_type, byte_size)
       VALUES ('photos', $1, 'x', 'image/jpeg', 10)`,
      [`products/batch-${name}.jpg`],
    );
  }
  const edit = files.get("products/earlier-edit.jpg").body;
  assert.deepEqual(await protectBatch(db, storage, 3), { protectedNow: 3, remaining: 1, archived: 0 });
  // The leftover edit stays until every photo is done.
  assert.ok(files.has("products/earlier-edit.jpg"));
  assert.deepEqual(await protectBatch(db, storage, 3), { protectedNow: 1, remaining: 0, archived: 1 });
  assert.equal(files.has("products/earlier-edit.jpg"), false);
  assert.ok(files.get("archive/products/earlier-edit.jpg").body.equals(edit));
  assert.equal(isServablePhotoKey("archive/products/earlier-edit.jpg"), false);
  // Pressing it again changes nothing.
  const count = files.size;
  assert.deepEqual(await protectBatch(db, storage, 3), { protectedNow: 0, remaining: 0, archived: 0 });
  assert.equal(files.size, count);
});
