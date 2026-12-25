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

test("a cover chosen in the admin is used, and other cards avoid repeating it", () => {
  const products = [item("cover", "creations", ["jars"]), item("jar", "jars"), item("teddy", "creations")];
  const covers = new Map([["jars", "cover"]]);
  assert.deepEqual(
    withCategoryPhotos([jars, creations], products, covers).map(({ id, image }) => [id, image]),
    [["jars", "cover"], ["creations", "teddy"]],
  );
});

test("a category with a cover but no photographed products still gets its cover", () => {
  const covers = new Map([["jars", "cover"]]);
  assert.deepEqual(
    withCategoryPhotos([jars], [], covers).map(({ id, image }) => [id, image]),
    [["jars", "cover"]],
  );
});
