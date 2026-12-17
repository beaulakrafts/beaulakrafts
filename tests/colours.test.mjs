import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { addCartItem, readCart, setCartItemColour } from "../src/lib/cart.ts";
import { formatSplit, parseSplit, readColours, setColour, splitProblem } from "../src/lib/colours.ts";
import { validateCheckoutCart } from "../src/lib/checkout-validation.ts";

const productId = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const cartProduct = { productId, name: "Peony", slug: "peony", price: "59.00", imageUrl: null };
const original = { window: globalThis.window, fetch: globalThis.fetch };

function installCart() {
  let stored = null;
  globalThis.window = {
    localStorage: { getItem: () => stored, setItem: (_key, value) => { stored = value; } },
    dispatchEvent: () => true,
  };
  globalThis.fetch = async () => Response.json({ ok: true });
}

afterEach(() => {
  if (original.window === undefined) delete globalThis.window;
  else globalThis.window = original.window;
  globalThis.fetch = original.fetch;
});

test("reads the colours the owner typed", () => {
  assert.deepEqual(readColours(""), { colours: [], error: "" });
  assert.deepEqual(readColours(" Red, dusty   pink ,,White, "), { colours: ["Red", "dusty pink", "White"], error: "" });
  assert.match(readColours("Red, red").error, /twice/);
  assert.match(readColours("x".repeat(31)).error, /30/);
  assert.match(readColours("Red × 2").error, /letters/);
  assert.match(readColours(Array.from({ length: 13 }, (_, n) => `c${n}`).join(",")).error, /12/);
});

test("a split survives being saved as text, and anything else reads as no choice", () => {
  const split = [{ colour: "Dusty pink", count: 2 }, { colour: "White", count: 1 }];
  assert.equal(formatSplit(split), "Dusty pink × 2, White × 1");
  assert.deepEqual(parseSplit(formatSplit(split)), split);
  for (const value of [undefined, "", "Red", "Red × 0", "Red × 1,White × 1", 4]) assert.deepEqual(parseSplit(value), []);
  assert.deepEqual(setColour(split, "White", 0), [split[0]]);
});

test("every piece needs a colour that is still sold", () => {
  const colours = ["Red", "White"];
  assert.equal(splitProblem(colours, "Red × 2, White × 1", 3), "");
  for (const value of [undefined, "Red × 2", "Red × 1, Red × 2", "Red × 4"]) {
    assert.match(splitProblem(colours, value, 3), /each piece/);
  }
  assert.match(splitProblem(colours, "Blue × 3", 3), /no longer available/);
});

test("the cart adds colours up and keeps the quantity equal to them", async () => {
  installCart();
  await addCartItem(cartProduct, 2, "Red");
  await addCartItem(cartProduct, 1, "White");
  await addCartItem(cartProduct, 1, "Red");
  assert.deepEqual([readCart()[0].quantity, readCart()[0].customisation.colour], [4, "Red × 3, White × 1"]);
  await setCartItemColour(productId, "Red", 0);
  assert.deepEqual([readCart()[0].quantity, readCart()[0].customisation.colour], [1, "White × 1"]);
  await assert.rejects(setCartItemColour(productId, "White", 0), /at least one/);
  assert.equal(readCart()[0].quantity, 1);
});

test("a product added before it had colours can still be given them", async () => {
  installCart();
  await addCartItem(cartProduct, 2);
  assert.equal(readCart()[0].customisation, undefined);
  await setCartItemColour(productId, "Red", 2);
  assert.deepEqual([readCart()[0].quantity, readCart()[0].customisation.colour], [2, "Red × 2"]);
});

test("checkout refuses a missing or invented colour", () => {
  const product = {
    id: productId, name: "Peony", price: "59.00", bulkPricingTiers: [], inStock: true, availableQuantity: 9,
    minimumOrderQuantity: 1, fragrances: [], colours: ["Red", "White"],
    customisations: { fragrance: false, colour: false, personalisedLabels: false, packaging: false, customQuantities: false },
  };
  const check = (colour, colours = product.colours) => validateCheckoutCart(
    [{ productId, quantity: 2, ...(colour ? { customisation: { colour } } : {}) }], [{ ...product, colours }],
  );
  assert.deepEqual(check("Red × 1, White × 1"), { errors: [], subtotal: "118.00" });
  for (const colour of [undefined, "Red × 1", "Blue × 2"]) {
    assert.equal(check(colour).subtotal, null);
    assert.equal(check(colour).errors.length, 1);
  }
  // Once colours are switched off, an old choice has to be cleared.
  assert.match(check("Red × 2", []).errors[0], /no longer available/);
  assert.deepEqual(check(undefined, []).errors, []);
});
