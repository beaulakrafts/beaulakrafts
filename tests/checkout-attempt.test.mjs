import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CART_STORAGE_KEY, readCartState } from "../src/lib/cart.ts";
import { CHECKOUT_ATTEMPT_KEY, readCheckoutAttempt, removePurchasedItems } from "../src/lib/checkout-attempt.ts";

const originalWindow = globalThis.window;
afterEach(() => {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
});

function storage(initial) {
  const values = new Map(Object.entries(initial));
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    },
    dispatchEvent() {},
  };
}

const first = { productId: "a1561f37-f273-4a43-91d2-8ebd67352e3b", quantity: 2, name: "One", slug: "one", price: "20.00", imageUrl: null, customisation: { colour: "Blue" } };
const second = { productId: "b1561f37-f273-4a43-91d2-8ebd67352e3b", quantity: 4, name: "Two", slug: "two", price: "20.00", imageUrl: null };

test("clears only exact purchased entries and preserves changed or newly added items", () => {
  storage({ [CART_STORAGE_KEY]: JSON.stringify([first, second]) });
  assert.equal(removePurchasedItems([
    { productId: first.productId, quantity: 2, customisation: { colour: "Blue" } },
    { productId: second.productId, quantity: 2 },
  ]), false);
  assert.deepEqual(readCartState().items, [second]);
});

test("never removes items from a corrupt cart and never silently discards a corrupt attempt", () => {
  storage({
    [CART_STORAGE_KEY]: JSON.stringify([first, { broken: true }]),
    [CHECKOUT_ATTEMPT_KEY]: "{",
  });
  assert.throws(() => removePurchasedItems([{ productId: first.productId, quantity: 2 }]), /review/i);
  assert.deepEqual(readCartState().items, [first]);
  assert.throws(() => readCheckoutAttempt(), /unreadable/i);
});
