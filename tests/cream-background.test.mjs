import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

// The app's imports leave out the file ending, which Node needs.
registerHooks({ resolve: (name, context, next) => next(name === "./photo-edit" ? "./photo-edit.ts" : name, context) });
const { CREAM_SIZE, creamPlace, solidBox, trimEdge } = await import("../src/app/admin/products/cream-background.ts");

const block = (width, height, box) => Uint8ClampedArray.from({ length: width * height }, (_, index) => {
  const x = index % width, y = Math.floor(index / width);
  return x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height ? 255 : 0;
});

test("the product's box is found, and a nearly empty cut-out is refused", () => {
  const box = { left: 10, top: 20, width: 30, height: 15 };
  assert.deepEqual(solidBox(block(100, 60, box), 100, 60), box);
  assert.equal(solidBox(block(100, 60, { left: 5, top: 5, width: 3, height: 3 }), 100, 60), null);
});

test("trimming takes a little off every side and leaves the inside solid", () => {
  const trimmed = trimEdge(block(100, 100, { left: 20, top: 20, width: 60, height: 60 }), 100, 100);
  const box = solidBox(trimmed, 100, 100);
  assert.ok(box.left > 20 && box.left <= 23 && box.width >= 54 && box.width < 60);
  assert.equal(trimmed[50 * 100 + 50], 255);
  assert.equal(trimmed[0], 0);
});

test("wide and tall products both fit in the middle without being stretched", () => {
  for (const product of [{ width: 1600, height: 400 }, { width: 300, height: 1600 }]) {
    const place = creamPlace(product);
    assert.ok(place.width <= CREAM_SIZE.width * 0.7 + 0.01 && place.height <= CREAM_SIZE.height * 0.68 + 0.01);
    assert.ok(Math.abs(place.width / place.height - product.width / product.height) < 0.001);
    assert.ok(Math.abs(place.left * 2 + place.width - CREAM_SIZE.width) < 0.001);
  }
});
