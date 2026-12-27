import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SAVED_ITEMS, parseSaved, toggleSaved } from "../src/lib/wishlist.ts";

const id = (n) => `3f2b8c1e-9d4a-4b6e-8a1c-${String(n).padStart(12, "0")}`;

test("saved items ignore anything unreadable", () => {
  assert.deepEqual(parseSaved(null), []);
  assert.deepEqual(parseSaved("not json"), []);
  assert.deepEqual(parseSaved('{"a":1}'), []);
  assert.deepEqual(parseSaved(JSON.stringify([id(1), "nope", 5, id(1).toUpperCase(), id(2)])), [id(1), id(2)]);
});

test("saved items keep at most the limit", () => {
  const many = Array.from({ length: MAX_SAVED_ITEMS + 5 }, (_, n) => id(n));
  assert.equal(parseSaved(JSON.stringify(many)).length, MAX_SAVED_ITEMS);
});

test("tapping the heart saves to the front, and tapping again removes", () => {
  const saved = toggleSaved([id(1)], id(2).toUpperCase());
  assert.deepEqual(saved, [id(2), id(1)]);
  assert.deepEqual(toggleSaved(saved, id(2)), [id(1)]);
  const full = Array.from({ length: MAX_SAVED_ITEMS }, (_, n) => id(n));
  const next = toggleSaved(full, id(999));
  assert.equal(next.length, MAX_SAVED_ITEMS);
  assert.equal(next[0], id(999));
});
