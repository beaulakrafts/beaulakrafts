import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createHash, webcrypto } from "node:crypto";
import * as validation from "../src/lib/checkout-validation.ts";
import { CheckoutFetchError } from "../src/lib/checkout-fetch.ts";
import { needsReview, orderStep } from "../src/lib/guest-order-view.ts";

const id = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const item = { productId: id, quantity: 2, name: "Candle", slug: "candle", price: "99.95", imageUrl: null };
const product = {
  id, name: "Candle", price: "99.95", bulkPricingTiers: [], inStock: true, availableQuantity: 8,
  minimumOrderQuantity: 2, fragrances: [], colours: [], images: [],
  customisations: { fragrance: false, colour: false, personalisedLabels: false, packaging: false, customQuantities: false },
};

function harness({ checkoutEnabled = true, integrity = null, initialProductState = { ids: id, products: [product], error: "" }, fetchCheckoutJson = () => new Promise(() => {}), payForOrder = async () => "closed" } = {}) {
  const state = [];
  const refs = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effects = [];
  let currentItems = [item];
  let savedAttempt = null;
  const payments = [];
  const navigations = [];
  const removed = [];
  class PaymentStartError extends Error { constructor(message, status) { super(message); this.status = status; } }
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
    "@/components/checkout-payment-panel": {
      CheckoutPaymentPanel: ({ orderNumber, message, paying, onPay, onChange }) => jsx("section", { children: [
        jsx("strong", { children: orderNumber }), message,
        jsx("button", { children: "Pay now", disabled: paying, onClick: onPay }),
        jsx("button", { children: "Change my order", disabled: paying, onClick: onChange }),
      ] }),
    },
    "@/components/cart-provider": {
      useCart: () => ({ items: currentItems, hydrated: true, integrity, updateCustomisation() {}, clearCustomisation() {} }),
    },
    "@/lib/cart": { readCartState: () => ({ items: currentItems, integrity }) },
    "@/lib/checkout-fetch": { CheckoutFetchError, fetchCheckoutJson },
    "@/lib/razorpay-checkout": { PAYMENT_SUBMITTED_KEY: "submitted", PaymentStartError,
      payForOrder: async (token, contact) => { payments.push({ token, contact }); return payForOrder(PaymentStartError); } },
    "@/lib/checkout-attempt": {
      CHECKOUT_ATTEMPT_KEY: "checkout-attempt",
      checkoutFingerprint: async (body) => createHash("sha256").update(body).digest("hex"),
      readCheckoutAttempt: () => savedAttempt,
      saveCheckoutAttempt: (attempt) => { savedAttempt = attempt; },
      clearCheckoutAttempt: () => { savedAttempt = null; },
      removePurchasedItems: (items) => { removed.push(items); return true; },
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
    setTimeout: (callback) => { callback(); return 0; }, clearTimeout() {},
    window: { sessionStorage: { setItem() {} }, location: { assign: (url) => navigations.push(url) } },
  });
  function render() {
    stateIndex = 0;
    refIndex = 0;
    effects = [];
    return exports.CheckoutPage({ checkoutEnabled, deliveryFee: "79.00", policyVersion: 3 });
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
    payments,
    navigations,
    removed,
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
  let closedPage = null;
  let customer = () => null;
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
    "@/components/shop-closed": { shopClosedPage: async () => closedPage },
    "@/lib/customer-session": { currentCustomer: async () => customer() },
    "@/lib/public-catalog": { getPublicCategories: async () => [] },
    "@/lib/menu-content-catalog": { getStorefrontMenu: async () => [] },
    "@/lib/public-content": { getStoreSettings: async () => ({ storefront: { deliveryFee: "79.00" } }),
      getPrivacyPolicy: async () => ({ version: 3 }) },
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
  const orderView = async () => (await load("../src/app/checkout/order/page.tsx")()).props.children
    .find((child) => child.type === GuestShipping);
  const order = await orderView();
  assert.equal(order.props.checkoutEnabled, false);
  assert.equal("orderId" in order.props, false);

  onlineCheckout = true;
  const enabledPage = await load("../src/app/checkout/page.tsx")();
  const checkout = enabledPage.props.children.find((child) => child.type === CheckoutPage);
  assert.equal(checkout.props.checkoutEnabled, true);
  assert.equal(checkout.props.policyVersion, 3);
  assert.equal(checkout.props.saved, undefined);
  const saved = async () => (await load("../src/app/checkout/page.tsx")()).props.children
    .find((child) => child.type === CheckoutPage).props.saved;
  customer = () => ({ id: "a", email: "priya@example.test", details: { name: "Priya" } });
  assert.equal(JSON.stringify(await saved()), '{"name":"Priya","email":"priya@example.test"}');
  // Guest checkout carries on when accounts can't be reached.
  customer = () => { throw new Error("down"); };
  assert.equal(await saved(), undefined);
  assert.equal((await orderView()).props.checkoutEnabled, true);

  // A closed shop hides checkout, but customers can still reach their order.
  closedPage = jsx("main", { children: "Closed" });
  assert.equal(await load("../src/app/checkout/page.tsx")(), closedPage);
  assert.ok(await orderView());
});

function orderPage({ hash, saved = new Map(), respond, checkoutEnabled = true, payForOrder = async () => "closed" }) {
  const state = [];
  const payments = [];
  const calls = [];
  let index = 0;
  let effects = [];
  const browser = {
    location: { hash, pathname: "/checkout/order" },
    sessionStorage: {
      setItem(key, value) { saved.set(key, value); },
      getItem(key) { return saved.get(key) ?? null; },
      removeItem(key) { saved.delete(key); },
    },
    history: { replaceState() { browser.location.hash = ""; } },
  };
  const request = async (url, token) => {
    calls.push({ url, authorization: `Bearer ${token}` });
    return respond(url);
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const mocks = {
    react: {
      useState(initial) {
        const i = index++;
        if (!(i in state)) state[i] = initial;
        return [state[i], (value) => { state[i] = value; }];
      },
      useEffect(callback) { effects.push(callback); },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/link": { __esModule: true, default: "a" },
    "@/lib/guest-order-view": {
      needsReview, orderStep,
      deriveConfirmationToken: async (token) => createHash("sha256").update(`beaulakrafts-confirmation-v1:${token}`).digest("hex"),
      requestConfirmation: (token) => request("/api/public/checkout/payment/confirmation", token),
      requestGuestOrder: (token) => request("/api/public/checkout/order-access", token),
    },
    "./order-progress": { OrderProgress: "order-progress" },
    "@/lib/checkout-validation": validation,
    "@/lib/razorpay-checkout": { PAYMENT_SUBMITTED_KEY: "submitted",
      payForOrder: (token) => { payments.push(token); return payForOrder(); } },
  };
  const source = readFileSync(new URL("../src/components/guest-shipping.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, require: (name) => mocks[name], AbortController, crypto: webcrypto, TextEncoder,
    setTimeout: () => 0, clearTimeout() {}, window: browser,
  });
  const render = () => { index = 0; effects = []; return exports.GuestShipping({ checkoutEnabled }); };
  const nodes = (node) => !node || typeof node !== "object" ? [] :
    Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  return { saved, payments, calls, settle, nodes: () => nodes(render()),
    async load() { render(); effects[0](); await settle(); },
    async poll() { render(); effects[1](); await settle(); } };
}

const paidOrder = { orderNumber: "BK1", status: "paid", paymentStatus: "captured", total: "247.20", paid: true, shipments: [],
  items: [{ name: "Candle", quantity: 2, unitPrice: "100.00", lineTotal: "200.00" }] };
const unpaidOrder = { orderNumber: "BK1", status: "pending_payment", subtotal: "199.90",
  items: [{ name: "Candle", quantity: 2, unitPrice: "99.95", lineTotal: "199.90" }],
  quote: { id, amount: "47.20", total: "247.10", expiresAt: "2099-01-01T00:00:00Z", accepted: true } };

test("read-only confirmation link shows paid status without the checkout capability", async () => {
  const token = "b".repeat(64);
  const page = orderPage({ hash: `#confirmation-${token}`, saved: new Map([["beaulakrafts-order-access", "a".repeat(64)]]),
    respond: () => ({ ok: true, data: paidOrder }) });
  await page.load();
  assert.equal(page.calls.length, 1);
  assert.equal(page.calls[0].url, "/api/public/checkout/payment/confirmation");
  assert.equal(page.calls[0].authorization, `Bearer ${token}`);
  assert.equal(page.saved.has("beaulakrafts-order-access"), false);
  const text = JSON.stringify(page.nodes());
  assert.match(text, /Thank you for your order/);
  assert.match(text, /Candle/);
  assert.doesNotMatch(text, /Pay now/);
});

test("an unpaid order can be paid, and then waits for the server instead of offering to pay again", async () => {
  const token = "a".repeat(64);
  let confirmation = { ok: true, data: { ...paidOrder, paid: false, status: "pending_payment", paymentStatus: "created" } };
  const page = orderPage({ hash: `#${token}`, payForOrder: async () => "submitted",
    respond: (url) => url.endsWith("/confirmation") ? confirmation : { ok: true, data: unpaidOrder } });
  await page.load();
  const button = page.nodes().find((node) => node.type === "button" && node.props.children === "Pay now");
  button.props.onClick();
  await page.settle();
  assert.deepEqual(page.payments, [token]);
  await page.poll();
  let text = JSON.stringify(page.nodes());
  assert.match(text, /Confirming your payment/);
  assert.doesNotMatch(text, /Pay now/);
  confirmation = { ok: true, data: paidOrder };
  await page.poll();
  text = JSON.stringify(page.nodes());
  assert.match(text, /Thank you for your order/);
  assert.equal(page.saved.has("submitted"), false);
});

test("an expired order offers the cart, and a payment under review never offers to pay", async () => {
  const expired = orderPage({ hash: `#${"a".repeat(64)}`, respond: () => ({ ok: true, data: { ...unpaidOrder, quote: null } }) });
  await expired.load();
  assert.match(JSON.stringify(expired.nodes()), /expired and was not paid/);
  assert.doesNotMatch(JSON.stringify(expired.nodes()), /Pay now/);
  const review = orderPage({ hash: `#confirmation-${"b".repeat(64)}`, respond: () => ({ ok: true,
    data: { ...paidOrder, paid: false, status: "manual_payment_review", paymentStatus: "manual_review" } }) });
  await review.load();
  assert.match(JSON.stringify(review.nodes()), /check your order by hand/);
  assert.doesNotMatch(JSON.stringify(review.nodes()), /Pay now/);
});

test("disabled order page cannot pay even if the handler is invoked", async () => {
  const page = orderPage({ hash: `#${"a".repeat(64)}`, checkoutEnabled: false, respond: () => ({ ok: true, data: unpaidOrder }) });
  await page.load();
  const button = page.nodes().find((node) => node.type === "button" && node.props.children === "Pay now");
  assert.equal(button.props.disabled, true);
  button.props.onClick();
  await page.settle();
  assert.deepEqual(page.payments, []);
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
  tree = ui.render();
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
  tree = ui.render();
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

test("checkout links the policies the customer agrees to by ordering", () => {
  const ui = harness();
  const nodes = ui.nodes(ui.render());
  const links = nodes.filter((node) => node.type === "a" && node.props.target === "_blank").map((node) => node.props.href);
  assert.deepEqual(links, ["/policies/terms", "/policies/privacy"]);
  assert.match(JSON.stringify(nodes), /By placing your order, you agree to our/);
});

test("disabled checkout validates details but never submits an order or changes the cart", async () => {
  const calls = [];
  const ui = harness({ checkoutEnabled: false, fetchCheckoutJson: async (url) => {
    calls.push(url);
    return validationResponse;
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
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
  tree = ui.render();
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
    return { ok: true, status: 201, data: { orderNumber: "BK-TEST", status: "pending_payment", paymentStatus: "created" } };
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  tree = ui.render();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith("/orders"));
  assert.match(calls[1].init.headers["Idempotency-Key"], /^[0-9a-f-]{36}$/);
  assert.equal(JSON.parse(calls[1].init.body).items[0].productId, id);
  const token = JSON.parse(calls[1].init.body).accessToken;
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(JSON.parse(calls[1].init.body).expectedShipping, "79.00");
  assert.equal(JSON.parse(calls[1].init.body).policyVersion, 3);
  assert.deepEqual(ui.payments.map((payment) => payment.token), [token]);
  assert.equal(ui.payments[0].contact.email, "customer@example.test");
  assert.ok(ui.nodes(tree).some((node) => node.type === "button" && node.props.children === "Pay now"));
  assert.match(JSON.stringify(ui.nodes(tree)), /Payment was not completed/);
  assert.equal(ui.navigations.length, 0);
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
    return { ok: true, status: 200, data: { id: "11111111-1111-4111-8111-111111111111", orderNumber: "BK-REPLAY", status: "pending_payment", paymentStatus: "created" } };
  } });
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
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
  tree = ui.render();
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
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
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
  tree = ui.render();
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
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getAttempt(), null);
  assert.equal(ui.getItems().length, 1);
  assert.ok(ui.nodes(ui.render()).some((node) => node.type === "h2" && node.props.children === "Order creation is not available yet."));
});

test("an ambiguous server error retains the attempt and cart", async () => {
  const ui = harness({ fetchCheckoutJson: async (url) => url.endsWith("/validate") ? validationResponse :
    { ok: false, status: 503, data: { error: "Please try again." } } });
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.getAttempt().state, "pending");
  assert.equal(ui.getItems().length, 1);
  assert.ok(ui.nodes(ui.render()).some((node) => node.type === "h2" && /may have been created/i.test(node.props.children)));
});

test("an idempotency conflict retains the attempt instead of starting another order", async () => {
  const ui = harness({ fetchCheckoutJson: async (url) => url.endsWith("/validate") ? validationResponse :
    { ok: false, status: 409, data: { code: "idempotency_conflict", error: "This checkout key conflicts." } } });
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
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
  let tree = ui.render();
  ui.effects()[0].callback();
  tree = ui.render();
  const form = ui.nodes(tree).find((node) => node.type === "form");
  const first = submitForm(form);
  await new Promise((resolve) => setImmediate(resolve));
  await submitForm(form);
  assert.equal(orderCalls, 1);
  finish({ ok: true, status: 201, data: { id: "11111111-1111-4111-8111-111111111111", orderNumber: "BK-ONCE", status: "pending_payment", paymentStatus: "created" } });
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
    react: { useState: (initial) => [initial, () => {}], useRef: () => ({ current: null }), useEffect: () => {} },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/components/cart-provider": { useCart: () => ({ addItem: async (_item, quantity) => { added = quantity; } }) },
    "@/lib/format-price": { formatPrice: (price) => `₹${price}` },
  };
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => mocks[name] });
  function nodes(node) {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    return [node, ...nodes(node.props?.children)];
  }
  const props = { ...item, colours: [], availableQuantity: 8, minimumOrderQuantity: 3 };
  let rendered = nodes(exports.ProductCartControls(props));
  assert.equal(rendered.find((node) => node.type === "input").props.min, 3);
  const add = rendered.find((node) => node.type === "button" && node.props.className === "product-cart-button");
  await add.props.onClick();
  assert.equal(added, 3);
  // The phone bar starts hidden, because the main button is on the screen.
  const bar = rendered.find((node) => node.props.className === "product-sticky-bar");
  assert.equal(bar.props.hidden, true);
  rendered = nodes(exports.ProductCartControls({ ...props, availableQuantity: 2 }));
  assert.equal(rendered.find((node) => node.type === "button" && node.props.className === "product-cart-button").props.disabled, true);
});

test("a paid checkout clears the bought items and opens the order page", async () => {
  const ui = harness({ payForOrder: async () => "submitted", fetchCheckoutJson: async (url) => url.endsWith("/validate")
    ? validationResponse
    : { ok: true, status: 201, data: { orderNumber: "BK-PAID", status: "pending_payment", paymentStatus: "created" } } });
  ui.render();
  ui.effects()[0].callback();
  const tree = ui.render();
  assert.match(JSON.stringify(ui.nodes(tree)), /Pay ₹278\.90/);
  await submitForm(ui.nodes(tree).find((node) => node.type === "form"));
  assert.equal(ui.removed[0][0].productId, id);
  assert.equal(ui.getAttempt(), null);
  assert.deepEqual(ui.navigations, [`/checkout/order#${ui.payments[0].token}`]);
});

test("the flat delivery charge and full total show before any address is typed", () => {
  const rendered = JSON.stringify(harness().nodes(harness().render()));
  assert.match(rendered, /₹79\.00/);
  assert.match(rendered, /Pay ₹278\.90/);
});

test("the order summary shows the chosen colours and blocks payment when one is missing", () => {
  const coloured = { ...product, colours: ["Red", "White"] };
  const summary = (customisation) => {
    const ui = harness({ initialProductState: { ids: id, products: [coloured], error: "" } });
    ui.setItems([{ ...item, customisation }]);
    ui.render();
    return JSON.stringify(ui.nodes(ui.render()));
  };
  const chosen = summary({ colour: "Red × 1, White × 1" });
  assert.match(chosen, /"Colour: ","Red × 1, White × 1"/);
  assert.doesNotMatch(chosen, /Clear saved customisations/);
  assert.match(chosen, /"disabled":false,"type":"submit"/);
  assert.match(summary(undefined), /"disabled":true,"type":"submit"/);
});
