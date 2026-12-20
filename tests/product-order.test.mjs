import assert from "node:assert/strict";
import test from "node:test";
import { moveProduct } from "../src/lib/product-order.ts";
import { readProductIds } from "../src/lib/product-removal.ts";

const all = ["a", "b", "c", "d", "e"];

test("moves a product up, down, and no further than the ends", () => {
  assert.deepEqual(moveProduct(all, all, "c", 0), ["c", "a", "b", "d", "e"]);
  assert.deepEqual(moveProduct(all, all, "a", 1), ["b", "a", "c", "d", "e"]);
  assert.deepEqual(moveProduct(all, all, "a", 99), ["b", "c", "d", "e", "a"]);
  assert.deepEqual(moveProduct(all, all, "e", -5), ["e", "a", "b", "c", "d"]);
});

test("products that are not on show keep their places", () => {
  assert.deepEqual(moveProduct(all, ["a", "c", "e"], "e", 0), ["e", "b", "a", "d", "c"]);
});

test("only a list of different product ids is accepted", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(readProductIds({ ids: [id] }), [id]);
  for (const body of [null, {}, { ids: [] }, { ids: "x" }, { ids: ["x"] }, { ids: [id, id] }]) {
    assert.throws(() => readProductIds(body), { status: 400 });
  }
});
