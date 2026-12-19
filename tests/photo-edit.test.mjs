import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PHOTO_EDIT, MIN_CROP_SIDE, PLAIN_LOOK, adjustPixels, adjustmentTable, autoLook, cropArea, fitSize, moveCrop, resizeCrop,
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

const pixel = (look, ...values) => {
  const data = Uint8ClampedArray.from(values);
  adjustPixels(data, values.length / 4, 1, { ...PLAIN_LOOK, ...look });
  return [...data];
};

test("a plain look changes nothing, and see-through parts stay see-through", () => {
  assert.deepEqual(pixel({}, 10, 120, 240, 255), [10, 120, 240, 255]);
  assert.equal(pixel({ brightness: 140, sharpness: 100 }, 10, 120, 240, 0)[3], 0);
});

test("warmth, colour and shadows move the right way", () => {
  const [red, , blue] = pixel({ warmth: 50 }, 120, 120, 120, 255);
  assert.ok(red > 120 && blue < 120);
  const [r, g, b] = pixel({ saturation: 0 }, 200, 80, 40, 255);
  assert.ok(r === g && g === b);
  const lifted = pixel({ shadows: 100 }, 30, 30, 30, 255, 240, 240, 240, 255);
  assert.ok(lifted[0] > 45 && lifted[4] <= 242);
});

test("sharpening makes an edge stronger and leaves flat areas alone", () => {
  const row = [100, 100, 100, 160, 160, 160].flatMap((value) => [value, value, value, 255]);
  const result = pixel({ sharpness: 100 }, ...row);
  assert.equal(result[0], 100);
  assert.ok(result[8] < 100 && result[12] > 160);
});

test("auto fix brightens a dark photo gently and leaves a good one nearly alone", () => {
  const photoOf = (from, to) => Uint8ClampedArray.from({ length: 4000 }, (_, index) =>
    index % 4 === 3 ? 255 : from + ((to - from) * Math.floor(index / 4)) / 999);
  const dark = autoLook(photoOf(5, 110));
  assert.ok(dark.brightness === 125 && dark.contrast > 100 && dark.contrast <= 115 && dark.shadows > 0 && dark.shadows <= 35);
  const good = autoLook(photoOf(5, 250));
  assert.ok(good.brightness === 100 && good.contrast === 100 && good.shadows === 0);
});
