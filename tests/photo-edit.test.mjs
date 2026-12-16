import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PHOTO_EDIT, adjustmentTable, cropArea, movePhoto, outputSize, rotatePhoto } from "../src/app/admin/products/photo-edit.ts";

const photo = { width: 4000, height: 3000 };

test("a square crop starts centred and stays inside the photo", () => {
  const crop = cropArea(photo, DEFAULT_PHOTO_EDIT);
  assert.deepEqual([crop.left, crop.top, crop.width, crop.height], [500, 0, 3000, 3000]);
  for (const x of [-5, 5]) {
    const moved = cropArea(photo, { ...DEFAULT_PHOTO_EDIT, x, zoom: 9 });
    assert.ok(moved.left >= 0 && moved.left + moved.width <= photo.width);
    assert.equal(moved.width, 1000);
  }
});

test("dragging moves the photo with the pointer and stops at its edges", () => {
  const moved = movePhoto(photo, DEFAULT_PHOTO_EDIT, 100, 100);
  assert.equal(Math.round(cropArea(photo, moved).left), 400);
  assert.equal(moved.y, 0);
  assert.equal(movePhoto(photo, DEFAULT_PHOTO_EDIT, -99999, 0).x, 1);
});

test("turning swaps the sides and four turns return to the start", () => {
  const turned = { ...rotatePhoto(DEFAULT_PHOTO_EDIT, -1), shape: "original" };
  assert.equal(turned.rotation, 270);
  assert.deepEqual(outputSize(photo, turned), { width: 1200, height: 1600 });
  let edit = DEFAULT_PHOTO_EDIT;
  for (let turn = 0; turn < 4; turn += 1) edit = rotatePhoto(edit, 1);
  assert.equal(edit.rotation, 0);
});

test("small photos are not enlarged", () => {
  assert.deepEqual(outputSize({ width: 500, height: 800 }, DEFAULT_PHOTO_EDIT), { width: 500, height: 500 });
});

test("neutral brightness and contrast leave colours unchanged", () => {
  assert.deepEqual([...adjustmentTable(100, 100)], Array.from({ length: 256 }, (_, value) => value));
  assert.equal(adjustmentTable(150, 100)[100], 150);
  assert.equal(adjustmentTable(150, 100)[200], 255);
});
