import assert from "node:assert/strict";
import test from "node:test";
import { applyFilters, filterOptions, readFilters } from "../src/lib/product-filters.ts";

const products = [
  { name: "Peony", price: "499.50", fragrances: ["Rose", "Vanilla"] },
  { name: "Amber", price: "1000.00", fragrances: ["Vanilla"] },
  { name: "Sachet", price: "99.00", fragrances: [] },
  { name: "Bowl", price: "250.00", fragrances: ["Rose"] },
];
const run = (query, list = products) =>
  applyFilters(list, readFilters(new URLSearchParams(query), filterOptions(list))).map(
    (product) => product.name,
  );

test("sorts by price as numbers and by name, and keeps the owner's order by default", () => {
  assert.deepEqual(run(""), ["Peony", "Amber", "Sachet", "Bowl"]);
  assert.deepEqual(run("sort=price-low"), ["Sachet", "Bowl", "Peony", "Amber"]);
  assert.deepEqual(run("sort=price-high"), ["Amber", "Peony", "Bowl", "Sachet"]);
  assert.deepEqual(run("sort=name"), ["Amber", "Bowl", "Peony", "Sachet"]);
  assert.equal(products[0].name, "Peony");
});

test("filters by price range and fragrance together", () => {
  assert.deepEqual(run("price=under-250"), ["Sachet"]);
  assert.deepEqual(run("price=250-500"), ["Peony", "Bowl"]);
  assert.deepEqual(run("price=1000-up"), ["Amber"]);
  assert.deepEqual(run("fragrance=Vanilla&price=250-500"), ["Peony"]);
  assert.deepEqual(run("fragrance=Rose&price=1000-up"), []);
});

test("ignores unknown choices in the web address", () => {
  assert.equal(run("sort=x&price=y&fragrance=z").length, 4);
});

test("offers only filters that narrow the list", () => {
  assert.deepEqual(filterOptions(products).prices.map(({ value }) => value), [
    "under-250", "250-500", "1000-up",
  ]);
  assert.deepEqual(filterOptions(products).fragrances, ["Rose", "Vanilla"]);
  assert.deepEqual(filterOptions([products[0]]), {
    prices: [],
    fragrances: [],
    inStock: false,
  });
});

test("shows only products in stock when asked, and only when some are sold out", () => {
  const stocked = products.map((product, index) => ({ ...product, inStock: index !== 1 }));
  assert.equal(filterOptions(stocked).inStock, true);
  assert.deepEqual(run("stock=in", stocked), ["Peony", "Sachet", "Bowl"]);
  assert.deepEqual(run("stock=in&fragrance=Vanilla", stocked), ["Peony"]);
  assert.deepEqual(run("stock=yes", stocked).length, 4);
  const allIn = products.map((product) => ({ ...product, inStock: true }));
  assert.equal(filterOptions(allIn).inStock, false);
  assert.equal(run("stock=in", allIn).length, 4);
});
