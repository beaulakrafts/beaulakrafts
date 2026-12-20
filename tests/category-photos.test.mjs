import assert from "node:assert/strict";
import test from "node:test";
import { withCategoryPhotos } from "../src/lib/category-photos.ts";

const jars = { id: "jars" };
const creations = { id: "creations" };
const item = (image, category, extraCategoryIds) => ({
  image,
  product: { category: { id: category }, extraCategoryIds },
});
const run = (categories, products) =>
  withCategoryPhotos(categories, products).map(({ id, image }) => [id, image]);

test("a category with only extra products still gets a photo, not the same one twice", () => {
  const products = [
    item("bouquet", "creations", ["jars"]),
    item("mini", "creations", ["jars"]),
    item("teddy", "creations", []),
  ];
  assert.deepEqual(run([jars, creations], products), [
    ["jars", "bouquet"],
    ["creations", "mini"],
  ]);
});

test("a category's own product comes before an extra one", () => {
  const products = [item("bouquet", "creations", ["jars"]), item("jar", "jars")];
  assert.deepEqual(run([jars], products), [["jars", "jar"]]);
});

test("a photo is shared when it is the only one, and a category without photos is left out", () => {
  const products = [item("bouquet", "creations", ["jars"])];
  assert.deepEqual(run([jars, creations, { id: "empty" }], products), [
    ["jars", "bouquet"],
    ["creations", "bouquet"],
  ]);
});
