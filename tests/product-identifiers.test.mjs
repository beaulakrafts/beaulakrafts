import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { freeWebAddress, nextProductCode, webAddress } from "../src/lib/product-identifiers.ts";

const db = new PGlite();
const ids = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
before(() => db.exec("CREATE TABLE products (id uuid, sku text, seo_slug text, removed_at timestamptz)"));
after(() => db.close());

test("makes tidy web addresses from product names", () => {
  assert.equal(webAddress("Peony Jar Candle (With Wooden Lid)"), "peony-jar-candle-with-wooden-lid");
  assert.equal(webAddress("  Mum's Café & Rose! "), "mums-cafe-rose");
  assert.equal(webAddress("मोमबत्ती"), "");
  assert.match(webAddress("a ".repeat(90)), /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("codes count up, including past removed products", async () => {
  assert.equal(await nextProductCode(db), "BK-101");
  await db.query("INSERT INTO products VALUES ($1, 'bk-101', 'peony-candle', NULL), ($2, 'BK-120', 'rose', now()), ($3, 'BK-TEST-9', 'peony-candle-2', NULL)", ids);
  assert.equal(await nextProductCode(db), "BK-121");
});

test("web addresses avoid other live products but keep their own", async () => {
  assert.equal(await freeWebAddress(db, "Peony Candle", null), "peony-candle-3");
  assert.equal(await freeWebAddress(db, "Peony Candle", ids[0]), "peony-candle");
  assert.equal(await freeWebAddress(db, "Rose", null), "rose");
  assert.equal(await freeWebAddress(db, "मोमबत्ती", null), null);
});
