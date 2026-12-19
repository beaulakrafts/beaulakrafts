import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { validateCartProductRequest } from "../src/lib/cart-validation.ts";
import {
  addCartItem,
  clearCartItemCustomisation,
  readCart,
  readCartState,
  repairCart,
  setCartItemCustomisation,
  setCartItemQuantity,
} from "../src/lib/cart.ts";

const productId = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const product = {
  productId,
  name: "Candle",
  slug: "candle",
  price: "100.00",
  imageUrl: null,
};
const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;
let stored;

function installCart(availableQuantity, minimumOrderQuantity = 1) {
  stored = null;
  globalThis.window = {
    localStorage: {
      getItem: () => stored,
      setItem: (_key, value) => { stored = value; },
    },
    dispatchEvent: () => true,
  };
  let stock = availableQuantity;
  globalThis.fetch = async (_url, options) =>
    validateCartProductRequest(
      new Request("https://store.example.test/api/public/cart-products", options),
      async () => [{
        id: productId,
        inStock: stock > 0,
        availableQuantity: stock,
        minimumOrderQuantity,
      }],
    );
  return (value) => { stock = value; };
}

function request(body) {
  return new Request("https://store.example.test/api/public/cart-products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
  globalThis.fetch = originalFetch;
});

test("server enforces minimum order quantity and available stock", async () => {
  const getProducts = async () => [{
    id: productId,
    inStock: true,
    availableQuantity: 12,
    minimumOrderQuantity: 3,
  }];
  for (const quantity of [3, 12]) {
    const response = await validateCartProductRequest(
      request({ productId, quantity }),
      getProducts,
    );
    assert.equal(response.status, 200);
  }
  let response = await validateCartProductRequest(
    request({ productId, quantity: 2 }),
    getProducts,
  );
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /minimum order quantity is 3/i);
  response = await validateCartProductRequest(request({ productId, quantity: 13 }), getProducts);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "Only 12 available." });
});

test("one order cannot take all the stock, unless a larger amount is set in the admin", async () => {
  const product = { id: productId, inStock: true, availableQuantity: 500, minimumOrderQuantity: 1 };
  const check = async (quantity, changes = {}) =>
    (await validateCartProductRequest(request({ productId, quantity }), async () => [{ ...product, ...changes }])).status;
  assert.equal(await check(25), 200);
  assert.equal(await check(26), 409);
  assert.equal(await check(40, { minimumOrderQuantity: 40 }), 200);
  assert.equal(await check(100, { bulkPricingTiers: [{ minimumQuantity: 50, maximumQuantity: 100 }] }), 200);
  assert.equal(await check(101, { bulkPricingTiers: [{ minimumQuantity: 50, maximumQuantity: 100 }] }), 409);
  assert.equal(await check(400, { bulkPricingTiers: [{ minimumQuantity: 50, maximumQuantity: null }] }), 200);
});

test("cart additions and reductions below the current minimum are rejected", async () => {
  installCart(10, 3);
  await assert.rejects(addCartItem(product, 2), /minimum order quantity is 3/i);
  await addCartItem(product, 3);
  await assert.rejects(setCartItemQuantity(productId, 2), /minimum order quantity is 3/i);
  assert.equal(readCart()[0].quantity, 3);
});

test("corrupt entries block writes until explicitly removed, preserving valid entries", async () => {
  installCart(10);
  const valid = { ...product, quantity: 2, customisation: { fragrance: "Rose" } };
  stored = JSON.stringify([valid, { ...product, quantity: -1 }, null]);
  assert.equal(readCartState().integrity, "invalid-entries");
  assert.deepEqual(readCartState().items, [valid]);
  await assert.rejects(setCartItemQuantity(productId, 3), /invalid data/i);
  assert.deepEqual(JSON.parse(stored), [valid, { ...product, quantity: -1 }, null]);
  assert.equal(repairCart().integrity, null);
  assert.deepEqual(JSON.parse(stored), [valid]);
  await setCartItemQuantity(productId, 3);
  assert.equal(readCart()[0].quantity, 3);
});

test("unreadable and unavailable cart storage are surfaced without silent reset", () => {
  installCart(10);
  stored = "{invalid";
  assert.equal(readCartState().integrity, "unreadable");
  assert.equal(stored, "{invalid");
  assert.equal(repairCart().integrity, null);
  assert.equal(stored, "[]");
  globalThis.window.localStorage.getItem = () => { throw new Error("blocked"); };
  assert.equal(readCartState().integrity, "unavailable");
  assert.throws(() => repairCart(), /storage is unavailable/i);
});

test("a cart exceeding 100 valid entries is not silently truncated", () => {
  installCart(10);
  const items = Array.from({ length: 101 }, () => ({ ...product, quantity: 1 }));
  stored = JSON.stringify(items);
  assert.equal(readCartState().items.length, 101);
  assert.equal(readCartState().integrity, null);
});

test("server rejects zero stock, missing products and invalid quantities", async () => {
  for (const products of [
    [],
    [{ id: productId, inStock: false, availableQuantity: 0 }],
  ]) {
    const response = await validateCartProductRequest(
      request({ productId, quantity: 1 }),
      async () => products,
    );
    assert.equal(response.status, 409);
  }
  for (const quantity of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1"]) {
    const response = await validateCartProductRequest(
      request({ productId, quantity }),
      async () => { throw new Error("Invalid input should not query products"); },
    );
    assert.equal(response.status, 400);
  }
  const invalidProduct = await validateCartProductRequest(
    request({ productId: "invalid", quantity: 1 }),
    async () => { throw new Error("Invalid input should not query products"); },
  );
  assert.equal(invalidProduct.status, 400);
  const invalidJson = await validateCartProductRequest(
    new Request("https://store.example.test/api/public/cart-products", {
      method: "POST",
      body: "{",
    }),
    async () => { throw new Error("Invalid input should not query products"); },
  );
  assert.equal(invalidJson.status, 400);
});

test("an out-of-stock product is never added to an empty cart", async () => {
  installCart(0);
  await assert.rejects(addCartItem(product, 1), /no longer available/);
  assert.deepEqual(readCart(), []);
});

test("repeated additions are validated against the combined cart quantity", async () => {
  installCart(3);
  await addCartItem(product, 2);
  await addCartItem(product, 1);
  await assert.rejects(addCartItem(product, 1), /Only 3 available/);
  assert.equal(readCart()[0].quantity, 3);
});

test("customisation survives quantity changes, repeated additions and reloads", async () => {
  installCart(10);
  await addCartItem(product, 2);
  setCartItemCustomisation(productId, "fragrance", "Rose");
  setCartItemCustomisation(productId, "colour", "Blue");
  await setCartItemQuantity(productId, 3);
  await addCartItem(product, 1);
  assert.deepEqual(readCart()[0].customisation, { fragrance: "Rose", colour: "Blue" });
  setCartItemCustomisation(productId, "fragrance", "");
  assert.deepEqual(readCart()[0].customisation, { colour: "Blue" });
  clearCartItemCustomisation(productId);
  assert.deepEqual(readCart()[0].customisation, {});
});

test("customisation changes during quantity validation are preserved", async () => {
  installCart(10);
  await addCartItem(product, 2);
  const validate = globalThis.fetch;
  let finish;
  globalThis.fetch = async (...args) => {
    await new Promise((resolve) => { finish = resolve; });
    return validate(...args);
  };
  const pending = setCartItemQuantity(productId, 3);
  setCartItemCustomisation(productId, "fragrance", "Rose");
  finish();
  await pending;
  assert.equal(readCart()[0].quantity, 3);
  assert.equal(readCart()[0].customisation.fragrance, "Rose");
});

test("stock changes are revalidated before cart additions and updates", async () => {
  const setStock = installCart(3);
  await addCartItem(product, 1);
  setStock(2);
  await assert.rejects(setCartItemQuantity(productId, 3), /Only 2 available/);
  await setCartItemQuantity(productId, 2);
  setStock(0);
  await assert.rejects(addCartItem(product, 1), /no longer available/);
  await assert.rejects(setCartItemQuantity(productId, 1), /no longer available/);
  assert.equal(readCart()[0].quantity, 2);
});

test("a cart change during server validation is not overwritten", async () => {
  installCart(5);
  await addCartItem(product, 1);
  const validate = globalThis.fetch;
  let finish;
  globalThis.fetch = async (...args) => {
    await new Promise((resolve) => { finish = resolve; });
    return validate(...args);
  };
  const pending = setCartItemQuantity(productId, 2);
  const changed = readCart();
  changed[0].quantity = 3;
  stored = JSON.stringify(changed);
  finish();
  await assert.rejects(pending, /cart changed/i);
  assert.equal(readCart()[0].quantity, 3);
});

test("cart mutations reject duplicate stored product entries", async () => {
  installCart(3);
  stored = JSON.stringify([
    { ...product, quantity: 1 },
    { ...product, quantity: 1 },
  ]);
  await assert.rejects(addCartItem(product, 1), /duplicate products/);
  await assert.rejects(setCartItemQuantity(productId, 2), /duplicate products/);
  assert.equal(readCart().length, 2);
});

test("server availability errors prevent cart changes", async (t) => {
  installCart(3);
  t.mock.method(console, "error", () => {});
  globalThis.fetch = async (_url, options) =>
    validateCartProductRequest(
      new Request("https://store.example.test/api/public/cart-products", options),
      async () => { throw new Error("Database unavailable"); },
    );
  await assert.rejects(addCartItem(product, 1), /could not be checked/);
  assert.deepEqual(readCart(), []);
});

test("timed-out validation leaves the cart unchanged and permits retry", async (t) => {
  installCart(20);
  await addCartItem(product, 1);
  const validate = globalThis.fetch;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  globalThis.fetch = (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    });
  };

  const pending = setCartItemQuantity(productId, 12);
  t.mock.timers.tick(9_999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(pending, /timed out.*try again/i);
  assert.equal(signal.aborted, true);
  assert.equal(readCart()[0].quantity, 1);

  globalThis.fetch = validate;
  await setCartItemQuantity(productId, 12);
  assert.equal(readCart()[0].quantity, 12);
});

test("network failures show a retry message and do not change the cart", async () => {
  installCart(3);
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(addCartItem(product, 1), /could not be checked.*try again/i);
  assert.deepEqual(readCart(), []);
});

test("concurrent updates for the same product are rejected until validation finishes", async () => {
  installCart(10);
  await addCartItem(product, 1);
  const validate = globalThis.fetch;
  let finish;
  globalThis.fetch = async (...args) => {
    await new Promise((resolve) => { finish = resolve; });
    return validate(...args);
  };

  const pending = setCartItemQuantity(productId, 3);
  await assert.rejects(addCartItem(product, 1), /already in progress.*try again/i);
  await assert.rejects(setCartItemQuantity(productId, 4), /already in progress.*try again/i);
  finish();
  await pending;
  assert.equal(readCart()[0].quantity, 3);
  globalThis.fetch = validate;
  await setCartItemQuantity(productId, 4);
  assert.equal(readCart()[0].quantity, 4);
});

test("a timeout while reading an error response also permits retry", async (t) => {
  installCart(3);
  const validate = globalThis.fetch;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  globalThis.fetch = async (_url, options) => {
    signal = options.signal;
    return {
      ok: false,
      json: () => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }),
    };
  };
  const pending = addCartItem(product, 1);
  await Promise.resolve();
  t.mock.timers.tick(10_000);
  await assert.rejects(pending, /timed out.*try again/i);
  assert.deepEqual(readCart(), []);
  globalThis.fetch = validate;
  await addCartItem(product, 1);
  assert.equal(readCart()[0].quantity, 1);
});
