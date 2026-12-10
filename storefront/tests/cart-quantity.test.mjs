import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { validateCartProductRequest } from "../src/lib/cart-validation.ts";
import {
  addCartItem,
  readCart,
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

function installCart(availableQuantity) {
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
        minimumOrderQuantity: 10,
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

test("server allows quantities from one through stock regardless of product minimum", async () => {
  const getProducts = async () => [{
    id: productId,
    inStock: true,
    availableQuantity: 3,
    minimumOrderQuantity: 10,
  }];
  for (const quantity of [1, 3]) {
    const response = await validateCartProductRequest(
      request({ productId, quantity }),
      getProducts,
    );
    assert.equal(response.status, 200);
  }
  const response = await validateCartProductRequest(
    request({ productId, quantity: 4 }),
    getProducts,
  );
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "Only 3 available." });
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
