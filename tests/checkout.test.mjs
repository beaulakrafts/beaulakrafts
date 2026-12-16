import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutUnitPricing, validateCheckoutCart, validateCheckoutDetails } from "../src/lib/checkout-validation.ts";
import { validateCheckoutRequest } from "../src/lib/checkout-request.ts";

const id = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const product = {
  id,
  name: "Candle",
  price: "99.95",
  bulkPricingTiers: [],
  inStock: true,
  availableQuantity: 8,
  minimumOrderQuantity: 2,
  fragrances: ["Rose", "Jasmine"],
  customisations: {
    fragrance: true,
    colour: true,
    personalisedLabels: false,
    packaging: false,
    customQuantities: false,
  },
};
const details = {
  name: "Customer Name",
  mobile: "+91 98765 43210",
  email: "customer@example.test",
  deliveryLine1: "1 Market Road",
  deliveryLine2: "",
  deliveryCity: "Pune",
  deliveryState: "Maharashtra",
  deliveryPin: "411001",
  billingSame: true,
};
const item = { productId: id, quantity: 2 };
const request = (body) => new Request("https://store.example.test/api/public/checkout/validate", {
  method: "POST",
  body: JSON.stringify(body),
});

test("validates guest contact and both address modes", () => {
  assert.deepEqual(validateCheckoutDetails(details), {});
  assert.deepEqual(validateCheckoutDetails({ ...details, mobile: "09876543210" }), {});
  const errors = validateCheckoutDetails({
    ...details, name: " ", mobile: "1234567890", email: "bad@address", deliveryPin: "12345",
    billingSame: false, billingLine1: "", billingCity: "", billingState: "", billingPin: "1234567",
  });
  for (const field of ["name", "mobile", "email", "deliveryPin", "billingLine1", "billingCity", "billingState", "billingPin"]) {
    assert.ok(errors[field], field);
  }
  assert.deepEqual(validateCheckoutDetails({
    ...details, billingSame: false, billingLine1: "2 Main Street", billingCity: "Pune",
    billingState: "Maharashtra", billingPin: "411002",
  }), {});
  assert.ok(validateCheckoutDetails({ ...details, deliveryPin: "011001" }).deliveryPin);
  assert.ok(validateCheckoutDetails({
    ...details, billingSame: false, billingLine1: "2 Main Street", billingCity: "Pune",
    billingState: "Maharashtra", billingPin: "000000",
  }).billingPin);
});

test("email validation accepts common valid forms and rejects malformed domains and dot sequences", () => {
  for (const email of ["first.last+orders@example.co.in", "user_name@sub-domain.example", "o'hara@example.com", "müller@bücher.de"]) {
    assert.equal(validateCheckoutDetails({ ...details, email }).email, undefined, email);
  }
  for (const email of [
    "a..b@example.com", ".ab@example.com", "ab.@example.com", "a@example..com",
    "a@-example.com", "a@example-.com", "a@exa_mple.com", "a@example.com.",
    "a@@example.com", "a@localhost", "a\u0000@example.com", "a@example.com:80", `a@${"a".repeat(64)}.com`,
  ]) {
    assert.ok(validateCheckoutDetails({ ...details, email }).email, email);
  }
});

test("rejects empty, duplicate, unavailable, low quantity and insufficient-stock carts", () => {
  assert.match(validateCheckoutCart([], [product]).errors[0], /empty/);
  assert.match(validateCheckoutCart([item, item], [product]).errors[0], /duplicate/);
  assert.match(validateCheckoutCart([item], []).errors[0], /no longer available/);
  assert.match(validateCheckoutCart([{ ...item, quantity: 1 }], [product]).errors[0], /minimum order quantity is 2/);
  assert.match(validateCheckoutCart([{ ...item, quantity: 9 }], [product]).errors[0], /only 8 available/);
});

test("only enabled customisations and active product fragrances are valid", () => {
  assert.deepEqual(validateCheckoutCart([{
    ...item, customisation: { fragrance: "Rose", colour: "Blue" },
  }], [product]), { errors: [], subtotal: "199.90" });
  for (const customisation of [
    { fragrance: "Lavender" },
    { packaging: "Gift" },
    { colour: "x".repeat(201) },
    { inventedOption: "Yes" },
    { constructor: "Yes" },
    "invalid",
  ]) {
    assert.ok(validateCheckoutCart([{ ...item, customisation }], [product]).errors.length);
  }
});

test("server recalculates from current catalog prices and ignores submitted totals", async () => {
  const response = await validateCheckoutRequest(request({
    details,
    items: [{ ...item, price: "0.01", customisation: { fragrance: "Rose" } }],
    subtotal: "0.02",
  }), async (ids) => {
    assert.deepEqual(ids, [id]);
    return [product];
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.subtotal, "199.90");
  assert.deepEqual(result.items, [{
    productId: id, name: "Candle", quantity: 2, unitPrice: "99.95", lineTotal: "199.90",
  }]);
  assert.equal(result.shipping, null);
  assert.equal(result.total, null);
});

test("bulk pricing uses inclusive boundaries and changes with quantity", () => {
  const tiered = { ...product, availableQuantity: 100, bulkPricingTiers: [
    { id: "b1561f37-f273-4a43-91d2-8ebd67352e3b", minimumQuantity: 5, maximumQuantity: 9, unitPrice: "90.00" },
    { id: "c1561f37-f273-4a43-91d2-8ebd67352e3b", minimumQuantity: 10, maximumQuantity: null, unitPrice: "80.00" },
  ] };
  for (const [quantity, unitPrice, subtotal] of [
    [4, "99.95", "399.80"], [5, "90.00", "450.00"], [9, "90.00", "810.00"],
    [10, "80.00", "800.00"], [11, "80.00", "880.00"],
  ]) {
    assert.equal(checkoutUnitPricing(tiered, quantity).unitPrice, unitPrice);
    assert.equal(validateCheckoutCart([{ ...item, quantity }], [tiered]).subtotal, subtotal);
  }
  assert.throws(() => checkoutUnitPricing({ ...tiered, bulkPricingTiers: [...tiered.bulkPricingTiers, tiered.bulkPricingTiers[0]] }, 5), /overlapping/i);
  assert.throws(() => checkoutUnitPricing({ ...tiered, bulkPricingTiers: undefined }, 5), /invalid/i);
});

test("server uses the current applicable tier rather than a submitted price", async () => {
  const tiered = { ...product, availableQuantity: 20, bulkPricingTiers: [
    { id: "b1561f37-f273-4a43-91d2-8ebd67352e3b", minimumQuantity: 5, maximumQuantity: 9, unitPrice: "90.00" },
  ] };
  const response = await validateCheckoutRequest(request({
    details, items: [{ ...item, quantity: 5, price: "0.01", unitPrice: "0.01" }], subtotal: "0.05",
  }), async () => [tiered]);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.subtotal, "450.00");
  assert.equal(result.items[0].unitPrice, "90.00");
  assert.equal(result.items[0].lineTotal, "450.00");
});

test("server rejects cart changes, invalid details and catalog failures", async (t) => {
  let response = await validateCheckoutRequest(request({
    details: { ...details, mobile: "invalid" }, items: [item],
  }), async () => [product]);
  assert.equal(response.status, 400);
  assert.ok((await response.json()).detailsErrors.mobile);
  response = await validateCheckoutRequest(request({
    details, items: [{ ...item, customisation: { fragrance: "Rose" } }],
  }), async () => [{ ...product, fragrances: [] }]);
  assert.equal(response.status, 409);
  assert.match((await response.json()).cartErrors[0], /no longer available/);
  response = await validateCheckoutRequest(request({ details, items: [item] }),
    async () => [{ ...product, availableQuantity: 1, minimumOrderQuantity: 3 }]);
  assert.equal(response.status, 409);
  const stockErrors = (await response.json()).cartErrors;
  assert.match(stockErrors[0], /only 1 available/);
  assert.match(stockErrors[1], /minimum order quantity is 3/);
  response = await validateCheckoutRequest(request({ details, items: [] }), async () => {
    throw new Error("Should not be called");
  });

  assert.equal(response.status, 400);
  t.mock.method(console, "error", () => {});
  response = await validateCheckoutRequest(request({ details, items: [item] }), async () => {
    throw new Error("Catalog unavailable");
  });
  assert.equal(response.status, 503);
});

test("checkout body is bounded by bytes even without a reliable content-length", async () => {
  const json = JSON.stringify({ details, items: [item] });
  const limit = 256 * 1024;
  const exact = json + " ".repeat(limit - Buffer.byteLength(json));
  let response = await validateCheckoutRequest(new Request("https://store.example.test", {
    method: "POST", body: exact,
  }), async () => [product]);
  assert.equal(response.status, 200);
  response = await validateCheckoutRequest(new Request("https://store.example.test", {
    method: "POST", headers: { "content-length": "1" }, body: `${exact} `,
  }), async () => { throw new Error("Oversized body must not query products"); });
  assert.equal(response.status, 413);
  response = await validateCheckoutRequest(new Request("https://store.example.test", {
    method: "POST", headers: { "content-length": String(limit + 1) }, body: json,
  }), async () => { throw new Error("Oversized header must not query products"); });
  assert.equal(response.status, 413);
  response = await validateCheckoutRequest(new Request("https://store.example.test", {
    method: "POST", body: "{",
  }), async () => { throw new Error("Malformed JSON must not query products"); });
  assert.equal(response.status, 400);
});
