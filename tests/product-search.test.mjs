import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSearchQuery, searchProducts } from "../src/lib/product-search.ts";

const products = [
  { name: "Aqua Jar Candle", description: "", category: { name: "Jar Candles" }, fragrances: ["Sea Breeze"] },
  { name: "Classy Opio Wax Sachet", description: "For wardrobes.", category: { name: "Wax Sachets" }, fragrances: ["Opium"] },
];
const names = (query) => searchProducts(products, query).map((product) => product.name);

test("searches names, categories, descriptions and fragrances, ignoring case", () => {
  assert.deepEqual(names("AQUA"), ["Aqua Jar Candle"]);
  assert.deepEqual(names("sachets"), ["Classy Opio Wax Sachet"]);
  assert.deepEqual(names("wardrobe"), ["Classy Opio Wax Sachet"]);
  assert.deepEqual(names("sea breeze"), ["Aqua Jar Candle"]);
});

test("requires every word and accepts plurals", () => {
  assert.deepEqual(names("wax aqua"), []);
  assert.deepEqual(names("wardrobes aqua"), []);
  assert.deepEqual(names("aquas"), ["Aqua Jar Candle"]);
});

test("an empty search keeps every product", () => {
  assert.equal(searchProducts(products, "").length, 2);
});

test("cleans up the query from the address", () => {
  assert.equal(normalizeSearchQuery(undefined), "");
  assert.equal(normalizeSearchQuery("  jar   candle "), "jar candle");
  assert.equal(normalizeSearchQuery(["wax", "jar"]), "wax");
  assert.equal(normalizeSearchQuery("x".repeat(200)).length, 80);
});
