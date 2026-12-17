import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PHOTO_EDIT, MIN_CROP_SIDE, adjustmentTable, cropArea, fitSize, moveCrop, resizeCrop,
  rotatePhoto, squareCrop, wholePhoto,
} from "../src/app/admin/products/photo-edit.ts";

const photo = { width: 4000, height: 3000 };
const free = { ...DEFAULT_PHOTO_EDIT, shape: "free", crop: { left: 1000, top: 500, width: 2000, height: 1000 } };
const values = ({ left, top, width, height }) => [left, top, width, height];

test("the crop starts as the largest centred square", () => {
  assert.deepEqual(values(cropArea(photo, DEFAULT_PHOTO_EDIT)), [500, 0, 3000, 3000]);
});

test("the box moves with the pointer and stops at the photo's edges", () => {
  assert.deepEqual(values(moveCrop(photo, free, 100, -50).crop), [1100, 450, 2000, 1000]);
  assert.deepEqual(values(moveCrop(photo, free, 99999, 99999).crop), [2000, 2000, 2000, 1000]);
  assert.deepEqual(values(moveCrop(photo, free, -99999, -99999).crop), [0, 0, 2000, 1000]);
});

test("a handle resizes its own sides and the opposite side stays still", () => {
  assert.deepEqual(values(resizeCrop(photo, free, { x: 1, y: 0 }, 300, 900).crop), [1000, 500, 2300, 1000]);
  assert.deepEqual(values(resizeCrop(photo, free, { x: -1, y: -1 }, -200, 100).crop), [800, 600, 2200, 900]);
  assert.deepEqual(values(resizeCrop(photo, free, { x: -1, y: -1 }, -99999, -99999).crop), [0, 0, 3000, 1500]);
  assert.deepEqual(values(resizeCrop(photo, free, { x: 1, y: 1 }, -99999, -99999).crop), [1000, 500, MIN_CROP_SIDE, MIN_CROP_SIDE]);
});

test("a square stays square and inside the photo from every corner", () => {
  const square = squareCrop(photo, free);
  assert.deepEqual(values(square.crop), [1500, 500, 1000, 1000]);
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const pull of [-99999, -100, 100, 99999]) {
    const { left, top, width, height } = resizeCrop(photo, square, { x, y }, pull, pull / 2).crop;
    assert.equal(width, height);
    assert.ok(width >= MIN_CROP_SIDE && left >= 0 && top >= 0);
    assert.ok(left + width <= photo.width && top + height <= photo.height);
  }
});

test("turning keeps the box on the same part, and four turns return to the start", () => {
  assert.deepEqual(values(rotatePhoto(photo, free, 1).crop), [1500, 1000, 1000, 2000]);
  for (const direction of [-1, 1]) {
    let edit = free;
    for (let turn = 0; turn < 4; turn += 1) edit = rotatePhoto(photo, edit, direction);
    assert.deepEqual(edit, free);
  }
});

test("the whole photo can be used after turning it", () => {
  const turned = wholePhoto(photo, rotatePhoto(photo, DEFAULT_PHOTO_EDIT, -1));
  assert.equal(turned.rotation, 270);
  assert.deepEqual(values(turned.crop), [0, 0, 3000, 4000]);
  assert.deepEqual(fitSize(turned.crop), { width: 1200, height: 1600 });
});

test("small photos are not enlarged", () => {
  assert.deepEqual(fitSize({ width: 500, height: 500 }), { width: 500, height: 500 });
});

test("neutral brightness and contrast leave colours unchanged", () => {
  assert.deepEqual([...adjustmentTable(100, 100)], Array.from({ length: 256 }, (_, value) => value));
  assert.equal(adjustmentTable(150, 100)[100], 150);
  assert.equal(adjustmentTable(150, 100)[200], 255);
});
