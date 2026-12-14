import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createHash, webcrypto } from "node:crypto";
import * as validation from "../src/lib/checkout-validation.ts";
import { CheckoutFetchError } from "../src/lib/checkout-fetch.ts";

const id = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const item = { productId: id, quantity: 2, name: "Candle", slug: "candle", price: "99.95", imageUrl: null };
const product = {
  id, name: "Candle", price: "99.95", bulkPricingTiers: [], inStock: true, availableQuantity: 8,
  minimumOrderQuantity: 2, fragrances: [], images: [],
  customisations: { fragrance: false, colour: false, personalisedLabels: false, packaging: false, customQuantities: false },
};

function harness({ checkoutEnabled = true, integrity = null, initialProductState = { ids: id, products: [product], error: "" }, fetchCheckoutJson = () => new Promise(() => {}) } = {}) {
  const state = [];
  const refs = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effects = [];
  let currentItems = [item];
  let savedAttempt = null;
  const hooks = {
    useState(initial) {
      const index = stateIndex++;
      if (!(index in state)) state[index] = initial === null ? initialProductState : initial === "loading" ? null : initial;
      return [state[index], (value) => { state[index] = typeof value === "function" ? value(state[index]) : value; }];
    },
    useRef(initial) {
      const index = refIndex++;
      if (!(index in refs)) refs[index] = { current: initial };
      return refs[index];
    },
    useEffect(callback, deps) { effects.push({ callback, deps }); },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const mocks = {
    react: hooks,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/image": { __esModule: true, default: "img" },
    "@/components/product-art": { ProductArt: "product-art" },
    "next/link": { __esModule: true, default: "a" },
    "@/components/cart-provider": {
      useCart: () => ({ items: currentItems, hydrated: true, integrity, updateCustomisation() {}, clearCustomisation() {} }),
    },
    "@/lib/cart": { readCartState: () => ({ items: currentItems, integrity }) },
    "@/lib/checkout-fetch": { CheckoutFetchError, fetchCheckoutJson },
    "@/lib/checkout-attempt": {
      CHECKOUT_ATTEMPT_KEY: "checkout-attempt",
      checkoutFingerprint: async (body) => createHash("sha256").update(body).digest("hex"),
      readCheckoutAttempt: () => savedAttempt,
      saveCheckoutAttempt: (attempt) => { savedAttempt = attempt; },
      clearCheckoutAttempt: () => { savedAttempt = null; },
      withCheckoutLock: (work) => work(),
    },
    "@/lib/checkout-validation": validation,
  };
  const source = readFileSync(new URL("../src/components/checkout-page.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  class FormDataMock {
    constructor(form) { this.values = form.values; }
    get(key) { return this.values[key] ?? null; }
  }
  vm.runInNewContext(code, {
    exports, require: (name) => {
      if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
      return mocks[name];
    }, FormData: FormDataMock, AbortController, crypto: webcrypto, console,
  });
  function render() {
    stateIndex = 0;
    refIndex = 0;
    effects = [];
    return exports.CheckoutPage({ checkoutEnabled });
  }
  function nodes(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    if (typeof node.type === "function") return nodes(node.type(node.props));
    return [node, ...nodes(node.props?.children)];
  }
  return {
    render,
    nodes,
    effects: () => effects,
    setItems: (items) => { currentItems = items; },
    setCheckoutEnabled: (enabled) => { checkoutEnabled = enabled; },
    getItems: () => currentItems,
    getAttempt: () => savedAttempt,
  };
}

test("checkout routes offer WhatsApp ordering unless online checkout is enabled", async () => {
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const CheckoutPage = () => {};
  const GuestShipping = () => {};
  let onlineCheckout = false;
  const mocks = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/link": { default: "link" },
    "@/lib/checkout-flags": { isOnlineCheckoutEnabled: () => onlineCheckout },
    "@/lib/order-contact": {
      ORDER_PHONE_DISPLAY: "+91 90004 60042",
      ORDER_PHONE_HREF: "tel:+919000460042",
      whatsAppOrderUrl: () => "https://wa.me/919000460042",
    },
    "@/components/announcement": { Announcement: "announcement" },
    "@/components/checkout-page": { CheckoutPage },
    "@/components/footer": { Footer: "footer" },
    "@/components/header": { Header: "header" },
    "@/components/guest-shipping": { GuestShipping },
    "@/lib/public-catalog": { getPublicCategories: async () => [] },
  };
  function load(path) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const exports = {};
    vm.runInNewContext(code, { exports, require: (name) => {
      if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
      return mocks[name];
    } });
    return exports.default;
  }
  const page = await load("../src/app/checkout/page.tsx")();
  const rendered = JSON.stringify(page);
  assert.equal(page.props.children.some((child) => child.type === CheckoutPage), false);
  assert.match(rendered, /https:\/\/wa\.me\/919000460042/);
  assert.match(rendered, /tel:\+919000460042/);
  const order = await load("../src/app/checkout/order/page.tsx")();
  assert.equal(order.type, GuestShipping);
  assert.equal(order.props.checkoutEnabled, false);
  assert.equal("orderId" in order.props, false);

  onlineCheckout = true;
  const enabledPage = await load("../src/app/checkout/page.tsx")();
  const checkout = enabledPage.props.children.find((child) => child.type === CheckoutPage);
  assert.equal(checkout.props.checkoutEnabled, true);
  assert.equal((await load("../src/app/checkout/order/page.tsx")()).props.checkoutEnabled, true);
});

test("guest can refresh an expired shipping quote and see the updated charge", async () => {
  const token = "a".repeat(64);
  const state = [];
  let index = 0;
  let effect;
  const calls = [];
  const quote = { id, amount: "47.20", total: "247.10", expiresAt: "2099-01-01T00:00:00Z", accepted: false };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const mocks = {
    react: {
      useState(initial) {
        const i = index++;
        if (!(i in state)) state[i] = initial;
        return [state[i], (value) => { state[i] = value; }];
      },
      useEffect(callback) { effect = callback; },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/lib/checkout-fetch": { fetchCheckoutJson: async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push({ body, authorization: options.headers.Authorization });
      if (body.action === "refresh") return { ok: true, data: { id } };
      return { ok: true, data: { orderNumber: "BK1", status: "pending_shipping", subtotal: "199.90",
        items: [{ id, name: "Candle", quantity: 2, unitPrice: "99.95", lineTotal: "199.90" }],
        quote: calls.length > 1 ? quote : null } };
    } },
    "@/lib/checkout-validation": validation,
  };
  const source = readFileSync(new URL("../src/components/guest-shipping.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, require: (name) => mocks[name], AbortController, crypto: webcrypto, TextEncoder,
    window: { location: { hash: `#${token}`, pathname: "/checkout/order/test" },
      sessionStorage: { setItem() {}, getItem() { return null; } }, history: { replaceState() {} } },
  });
  function render() { index = 0; return exports.GuestShipping({ orderId: id, checkoutEnabled: true }); }
  function nodes(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    return [node, ...nodes(node.props?.children)];
  }
  render();
  effect();
  for (let i = 0; i < 100 && calls.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const button = nodes(render()).find((node) => node.type === "button" && node.props.children === "Refresh shipping quote");
  assert.ok(button, JSON.stringify(state));
  const confirmationLink = nodes(render()).find((node) => node.type === "a" && node.props.href?.includes("#confirmation-"));
  const derived = createHash("sha256").update(`beaulakrafts-confirmation-v1:${token}`).digest("hex");
  assert.equal(confirmationLink.props.href, `/checkout/order#confirmation-${derived}`);
  button.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.map((call) => call.body.action), ["view", "refresh", "view"]);
  assert.equal(calls[1].authorization, `Bearer ${token}`);
  assert.match(calls[1].body.requestId, /^[0-9a-f-]{36}$/);
  assert.ok(nodes(render()).some((node) => node.type === "button" && node.props.children === "Accept shipping quote"));
  const summary = JSON.stringify(nodes(render()));
  assert.match(summary, /Candle/);
  assert.match(summary, /Subtotal/);
  assert.match(summary, /Shipping/);
});

test("read-only confirmation link shows paid status without the checkout capability", async () => {
  const token = "b".repeat(64);
  const saved = new Map([["beaulakrafts-order-access", "a".repeat(64)]]);
  const browser = {
    location: { hash: `#confirmation-${token}`, pathname: "/checkout/order" },
    sessionStorage: {
      setItem(key, value) { saved.set(key, value); },
      getItem(key) { return saved.get(key) ?? null; },
      removeItem(key) { saved.delete(key); },
    },
    history: { replaceState() { browser.location.hash = ""; } },
  };
  const state = [];
  let index = 0;
  let effect;
  const calls = [];
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const mocks = {
    react: {
      useState(initial) {
        const i = index++;
        if (!(i in state)) state[i] = initial;
        return [state[i], (value) => { state[i] = value; }];
      },
      useEffect(callback) { effect = callback; },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/lib/checkout-fetch": { fetchCheckoutJson: async (url, options) => {
      calls.push({ url, authorization: options.headers.Authorization });
      return { ok: true, data: { orderNumber: "BK1", status: "paid", paymentStatus: "captured", total: "247.20", paid: true,
        items: [{ name: "Candle", quantity: 2, unitPrice: "100.00", lineTotal: "200.00" }] } };
    } },
    "@/lib/checkout-validation": validation,
  };
  const source = readFileSync(new URL("../src/components/guest-shipping.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, require: (name) => mocks[name], AbortController, crypto: webcrypto, TextEncoder,
    window: browser,
  });
  function render() { index = 0; return exports.GuestShipping({ orderId: id, checkoutEnabled: true }); }
  function nodes(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    return [node, ...nodes(node.props?.children)];
  }
  render();
  effect();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/public/checkout/payment/confirmation");
  assert.equal(calls[0].authorization, `Bearer ${token}`);
  assert.equal(saved.has("beaulakrafts-order-access"), false);
  render();
  effect();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[1].url, "/api/public/checkout/payment/confirmation");
  assert.equal(calls[1].authorization, `Bearer ${token}`);
  const all = JSON.stringify(nodes(render()));
  assert.match(all, /Confirmed/);
  assert.match(all, /Candle/);
  assert.doesNotMatch(all, /Pay securely/);
});

test("disabled order page cannot accept, refresh, or pay even if handlers are invoked", async () => {
  const state = [];
  let index = 0;
  let effect;
  const calls = [];
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const mocks = {
    react: {
      useState(initial) {
        const i = index++;
        if (!(i in state)) state[i] = initial;
        return [state[i], (value) => { state[i] = value; }];
      },
      useEffect(callback) { effect = callback; },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/lib/checkout-fetch": { fetchCheckoutJson: async (url) => {
      calls.push(url);
      return { ok: true, data: { orderNumber: "BK1", status: "pending_payment", subtotal: "199.90",
        items: [{ id, name: "Candle", quantity: 2, unitPrice: "99.95", lineTotal: "199.90" }], quote: {
        id, amount: "47.20", total: "247.10", expiresAt: "2099-01-01T00:00:00Z", accepted: true,
      } } };
    } },
    "@/lib/checkout-validation": validation,
  };
  const source = readFileSync(new URL("../src/components/guest-shipping.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, require: (name) => mocks[name], AbortController, crypto: webcrypto, TextEncoder,
    window: { location: { hash: `#${"a".repeat(64)}`, pathname: "/checkout/order/test" },
      sessionStorage: { setItem() {}, getItem() { return null; } }, history: { replaceState() {} } },
  });
  function render() { index = 0; return exports.GuestShipping({ orderId: id, checkoutEnabled: false }); }
  function nodes(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    return [node, ...nodes(node.props?.children)];
  }
  render();
  effect();
  for (let i = 0; i < 100 && calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  const buttons = nodes(render()).filter((node) => node.type === "button");
  const pay = buttons.find((node) => node.props.children === "Pay securely");
  const refresh = buttons.find((node) => node.props.children === "Refresh shipping quote");
  assert.equal(pay.props.disabled, true);
  assert.equal(refresh.props.disabled, true);
  pay.props.onClick();
  refresh.props.onClick();
  state[3] = { ...state[3], quote: { ...state[3].quote, accepted: false } };
  const accept = nodes(render()).find((node) => node.type === "button" && node.props.children === "Accept shipping quote");
  assert.equal(accept.props.disabled, true);
  accept.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["/api/public/checkout/order-access"]);
});

test("invalid submission focuses an announced error summary and marks required fields", async () => {
  const ui = harness();
  let tree = ui.render();
  const form = ui.nodes(tree).find((node) => node.type === "form");
  await form.props.onSubmit({ preventDefault() {}, currentTarget: { values: {} } });
  tree = ui.render();
  const nodes = ui.nodes(tree);
  const summary = nodes.find((node) => node.props?.className === "checkout-error-summary");
  assert.equal(summary.props.role, "alert");
  assert.equal(summary.props.tabIndex, -1);
  let focused = false;
  summary.props.ref.current = { focus() { focused = true; } };
  ui.effects().find((effect) => effect.deps?.length === 1 && effect.deps[0] === 1).callback();
  assert.equal(focused, true);
  const name = nodes.find((node) => node.type === "input" && node.props.name === "name");
  const line1 = nodes.find((node) => node.type === "input" && node.props.name === "deliveryLine1");
  const line2 = nodes.find((node) => node.type === "input" && node.props.name === "deliveryLine2");
  assert.equal(name.props.required, true);
  assert.equal(name.props["aria-invalid"], true);
  assert.equal(name.props["aria-describedby"], "name-error");
  assert.equal(line1.props.required, true);
  assert.equal(line1.props["aria-describedby"], "deliveryLine1-error");
  assert.equal(line2.props.required, false);
  assert.ok(nodes.some((node) => node.type === "a" && node.props.href === "#name"));
});

test("corrupt cart blocks the checkout form", () => {
  const ui = harness({ integrity: "invalid-entries" });
  const nodes = ui.nodes(ui.render());
  assert.ok(nodes.some((node) => node.props?.role === "alert"));
  assert.ok(nodes.some((node) => node.type === "a" && node.props.href === "/cart"));
  assert.equal(nodes.some((node) => node.type === "form"), false);
});

test("a stale checkout response cannot replace newer cart state and checking resets", async () => {
  let resolve;
  const ui = harness({ fetchCheckoutJson: () => new Promise((done) => { resolve = done; }) });
  let tree = ui.render();
  ui.effects()[0].callback();
  const form = ui.nodes(tree).find((node) => node.type === "form");
  const values = {
    name: "Customer", mobile: "9876543210", email: "customer@example.test",
    deliveryLine1: "1 Road", deliveryLine2: "", deliveryCity: "Pune",
    deliveryState: "Maharashtra", deliveryPin: "411001",
  };
  const pending = form.props.onSubmit({ preventDefault() {}, currentTarget: { values } });
  await new Promise((resolve) => setImmediate(resolve));
  tree = ui.render();
  assert.equal(ui.nodes(tree).find((node) => node.type === "button" && node.props.type === "submit").props.disabled, true);
  ui.setItems([{ ...item, quantity: 3 }]);
  resolve({ ok: true, data: { products: [{ ...product, price: "1.00" }], subtotal: "2.00" } });
  await pending;
  tree = ui.render();
  const nodes = ui.nodes(tree);
  assert.ok(nodes.some((node) => node.props?.className === "checkout-error-summary"));
  assert.equal(nodes.find((node) => node.type === "button" && node.props.type === "submit").props.disabled, false);
  assert.equal(nodes.some((node) => node.type === "p" && node.props.children === "₹1.00 each"), false);
});

test("product loading timeout shows an error and retry control", async () => {
  const ui = harness({
    initialProductState: null,
    fetchCheckoutJson: async () => { throw new CheckoutFetchError("timeout"); },
  });

  ui.render();
  ui.effects().at(-1).callback();
  await new Promise((resolve) => setImmediate(resolve));
  const nodes = ui.nodes(ui.render());
  const alert = nodes.find((node) => node.props?.role === "alert");
  assert.ok(alert);
  assert.ok(nodes.some((node) => node.type === "button" && node.props.children === "Try again"));
});

test("checkout timeout restores the submit button and announces the error", async () => {
  const ui = harness({ fetchCheckoutJson: async () => { throw new CheckoutFetchError("timeout"); } });
  let tree = ui.render();
  ui.effects()[0].callback();
  const form = ui.nodes(tree).find((node) => node.type === "form");
  await form.props.onSubmit({ preventDefault() {}, currentTarget: { values: {
    name: "Customer", mobile: "9876543210", email: "customer@example.test",
    deliveryLine1: "1 Road", deliveryCity: "Pune", deliveryState: "Maharashtra", deliveryPin: "411001",
  } } });
  tree = ui.render();
  const nodes = ui.nodes(tree);
  const summary = nodes.find((node) => node.props?.className === "checkout-error-summary");
  assert.equal(summary.props.role, "alert");
  assert.equal(nodes.find((node) => node.type === "button" && node.props.type === "submit").props.disabled, false);
  assert.ok(nodes.some((node) => node.type === "h2" && /timed out/i.test(node.props.children)));
});

test("a superseded product lookup cannot overwrite the latest lookup", async () => {
  const pending = [];
  const ui = harness({
    initialProductState: null,
    fetchCheckoutJson: () => new Promise((resolve) => { pending.push(resolve); }),
  });
  ui.render();
  const cleanup = ui.effects().at(-1).callback();
  const otherId = "b1561f37-f273-4a43-91d2-8ebd67352e3b";
  ui.setItems([{ ...item, productId: otherId }]);
  cleanup();
  ui.render();
  ui.effects().at(-1).callback();
  pending[1]({ ok: true, data: [{ ...product, id: otherId, name: "New candle" }] });
  await new Promise((resolve) => setImmediate(resolve));
  pending[0]({ ok: true, data: [product] });
  await new Promise((resolve) => setImmediate(resolve));
  const nodes = ui.nodes(ui.render());
  assert.ok(nodes.some((node) => node.type === "strong" && node.props.children === "New candle"));
});

const validDetails = {
  name: "Customer", mobile: "9876543210", email: "customer@example.test",
  deliveryLine1: "1 Road", deliveryCity: "Pune", deliveryState: "Maharashtra", deliveryPin: "411001",
};
const submitForm = (form) => form.props.onSubmit({ preventDefault() {}, currentTarget: { values: validDetails } });
const validationResponse = { ok: true, status: 200, data: {
  products: [product], subtotal: "199.90",
  items: [{ productId: id, quantity: 2, unitPrice: "99.95", lineTotal: "199.90" }],
} };

test("disabled checkout validates details but never submits an order or changes the cart", async () => {
  const calls = [];
  const ui = harness({ checkoutEnabled: false, fetchCheckoutJson: async (url) => {
    calls.push(url);
    return validationResponse;
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  assert.match(JSON.stringify(ui.nodes(tree)), /Checkout is not yet available/);
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  tree = ui.render();
  assert.deepEqual(calls, ["/api/public/checkout/validate"]);
  assert.match(JSON.stringify(ui.nodes(tree)), /Validated subtotal/);
  assert.match(JSON.stringify(ui.nodes(tree)), /Line total/);
  assert.match(JSON.stringify(ui.nodes(tree)), /No order was placed/);
  assert.equal(ui.getAttempt(), null);
  assert.equal(ui.getItems().length, 1);
});

test("checkout refuses an inconsistent server price breakdown", async () => {
  const ui = harness({ checkoutEnabled: false, fetchCheckoutJson: async () => ({
    ...validationResponse,
    data: { ...validationResponse.data, items: [{ ...validationResponse.data.items[0], lineTotal: "0.01" }] },
  }) });
  let tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  tree = ui.render();
  assert.doesNotMatch(JSON.stringify(ui.nodes(tree)), /Validated subtotal/);
  assert.match(JSON.stringify(ui.nodes(tree)), /Current prices could not be verified/);
});

test("successful guest checkout submits the cart and displays its order reference once", async () => {
  const calls = [];
  const ui = harness({ fetchCheckoutJson: async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/validate")) return validationResponse;
    return { ok: true, status: 201, data: { orderNumber: "BK-TEST", status: "pending_shipping", paymentStatus: "awaiting_shipping" } };
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  tree = ui.render();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith("/orders"));
  assert.match(calls[1].init.headers["Idempotency-Key"], /^[0-9a-f-]{36}$/);
  assert.equal(JSON.parse(calls[1].init.body).items[0].productId, id);
  const token = JSON.parse(calls[1].init.body).accessToken;
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.ok(ui.nodes(tree).some((node) => node.type === "a" && node.props.href === `/checkout/order#${token}`));
  assert.equal(ui.getItems().length, 1);
  assert.ok(ui.nodes(tree).some((node) => node.type === "strong" && node.props.children === "BK-TEST"));
  assert.equal(ui.getAttempt().state, "confirmed");
});

test("uncertain submission retries the same key without creating another attempt", async () => {
  const keys = [];
  const tokens = [];
  let first = true;
  const ui = harness({ fetchCheckoutJson: async (url, init) => {
    if (url.endsWith("/validate")) return validationResponse;
    keys.push(init.headers["Idempotency-Key"]);
    tokens.push(JSON.parse(init.body).accessToken);
    if (first) { first = false; throw new CheckoutFetchError("timeout"); }
    return { ok: true, status: 200, data: { id: "11111111-1111-4111-8111-111111111111", orderNumber: "BK-REPLAY", status: "pending_shipping", paymentStatus: "awaiting_shipping" } };
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getItems().length, 1);
  assert.equal(ui.getAttempt().state, "pending");
  tree = ui.render();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.deepEqual(keys, [keys[0], keys[0]]);
  assert.deepEqual(tokens, [tokens[0], tokens[0]]);
  assert.equal(ui.getAttempt().state, "confirmed");
  assert.equal(ui.getItems().length, 1);
});

test("disabled checkout preserves an uncertain attempt without retrying order creation", async () => {
  let orderCalls = 0;
  const ui = harness({ fetchCheckoutJson: async (url) => {
    if (url.endsWith("/validate")) return validationResponse;
    orderCalls++;
    throw new CheckoutFetchError("timeout");
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  const key = ui.getAttempt().key;
  ui.setCheckoutEnabled(false);
  tree = ui.render();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(orderCalls, 1);
  assert.equal(ui.getAttempt().key, key);
  assert.equal(ui.getItems().length, 1);
});

test("stock conflicts preserve the cart and permit correcting the request", async () => {
  const ui = harness({ fetchCheckoutJson: async (url) => url.endsWith("/validate") ? validationResponse :
    { ok: false, status: 409, data: { error: "Not enough stock." } } });
  const tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getItems().length, 1);
  assert.equal(ui.getAttempt(), null);
  assert.ok(ui.nodes(ui.render()).some((node) => node.type === "h2" && node.props.children === "Not enough stock."));
});

test("a changed payload cannot start a second order after an uncertain request", async () => {
  let orderCalls = 0;
  const ui = harness({ fetchCheckoutJson: async (url) => {
    if (url.endsWith("/validate")) return validationResponse;
    orderCalls++;
    throw new CheckoutFetchError("timeout");
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  const key = ui.getAttempt().key;
  tree = ui.render();
  const form = ui.nodes(tree).find((node) => node.type === "form");
  await form.props.onSubmit({ preventDefault() {}, currentTarget: { values: { ...validDetails, name: "Different Customer" } } });
  assert.equal(orderCalls, 1);
  assert.equal(ui.getAttempt().key, key);
  assert.equal(ui.getItems().length, 1);
});

test("a disabled endpoint leaves the cart intact and does not strand a new attempt", async () => {
  const ui = harness({ fetchCheckoutJson: async (url) => url.endsWith("/validate") ? validationResponse :
    { ok: false, status: 503, data: { code: "checkout_disabled", error: "Order creation is not available yet." } } });
  const tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getAttempt(), null);
  assert.equal(ui.getItems().length, 1);
  assert.ok(ui.nodes(ui.render()).some((node) => node.type === "h2" && node.props.children === "Order creation is not available yet."));
});

test("an ambiguous server error retains the attempt and cart", async () => {
  const ui = harness({ fetchCheckoutJson: async (url) => url.endsWith("/validate") ? validationResponse :
    { ok: false, status: 503, data: { error: "Please try again." } } });
  const tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getAttempt().state, "pending");
  assert.equal(ui.getItems().length, 1);
  assert.ok(ui.nodes(ui.render()).some((node) => node.type === "h2" && /may have been created/i.test(node.props.children)));
});

test("an idempotency conflict retains the attempt instead of starting another order", async () => {
  const ui = harness({ fetchCheckoutJson: async (url) => url.endsWith("/validate") ? validationResponse :
    { ok: false, status: 409, data: { code: "idempotency_conflict", error: "This checkout key conflicts." } } });
  const tree = ui.render();
  ui.effects()[0].callback();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getAttempt().state, "pending");
  assert.equal(ui.getItems().length, 1);
});

test("double submission while a request is pending sends only one order", async () => {
  let finish;
  let orderCalls = 0;
  const ui = harness({ fetchCheckoutJson: (url) => {
    if (url.endsWith("/validate")) return Promise.resolve(validationResponse);
    orderCalls++;
    return new Promise((resolve) => { finish = resolve; });
  } });
  const tree = ui.render();
  ui.effects()[0].callback();
  const form = ui.nodes(tree).find((node) => node.type === "form");
  const first = submitForm(form);
  await new Promise((resolve) => setImmediate(resolve));
  await submitForm(form);
  assert.equal(orderCalls, 1);
  finish({ ok: true, status: 201, data: { id: "11111111-1111-4111-8111-111111111111", orderNumber: "BK-ONCE", status: "pending_shipping", paymentStatus: "awaiting_shipping" } });
  await first;
  assert.equal(ui.getItems().length, 1);
});

test("product controls enforce the minimum and disable adding when stock is below it", async () => {
  const source = readFileSync(new URL("../src/components/product-cart-controls.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const jsx = (type, props) => ({ type, props: props ?? {} });
  let added;
  const mocks = {
    react: { useState: (initial) => [initial, () => {}] },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/components/cart-provider": { useCart: () => ({ addItem: async (_item, quantity) => { added = quantity; } }) },
  };
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => mocks[name] });
  function nodes(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    return [node, ...nodes(node.props?.children)];
  }
  const props = { ...item, availableQuantity: 8, minimumOrderQuantity: 3 };
  let rendered = nodes(exports.ProductCartControls(props));
  assert.equal(rendered.find((node) => node.type === "input").props.min, 3);
  const add = rendered.find((node) => node.type === "button" && node.props.className === "product-cart-button");
  await add.props.onClick();
  assert.equal(added, 3);
  rendered = nodes(exports.ProductCartControls({ ...props, availableQuantity: 2 }));
  assert.equal(rendered.find((node) => node.type === "button" && node.props.className === "product-cart-button").props.disabled, true);
});
