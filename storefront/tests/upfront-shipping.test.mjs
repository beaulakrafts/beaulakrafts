import assert from "node:assert/strict";
import { test } from "node:test";
import { packedOrder, quoteUpfrontShipping } from "../src/lib/upfront-shipping.ts";
import { handleShippingRateRequest } from "../src/lib/shipping-rate-request.ts";
import { DelhiveryError } from "../src/lib/delhivery.ts";

const a = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const b = "b1561f37-f273-4a43-91d2-8ebd67352e3b";
const row = (id, weight, length, width, height) => ({ id, name: id === a ? "Aqua" : "Rose",
  packed_weight_g: weight, packed_length_cm: length, packed_width_cm: width, packed_height_cm: height });
const heavy = row(a, "450.00", "10.00", "10.00", "10.00"); // 200 g by volume
const bulky = row(b, "100.00", "30.00", "20.00", "10.00"); // 1200 g by volume
const client = (products, pickup = [{ pickup_pincode: "500085" }]) => ({
  release() {},
  async query(sql) {
    if (sql.includes("FROM products")) return { rows: products };
    if (sql.includes("delhivery_pickup_settings")) return { rows: pickup };
    return { rows: [] };
  },
});
const pool = (...args) => ({ connect: async () => client(...args) });

test("charges the larger of total gross weight and total volume across the whole order", async () => {
  assert.equal((await packedOrder(client([heavy]), [{ productId: a, quantity: 2 }])).chargeableWeightGrams, 900);
  const mixed = await packedOrder(client([bulky, heavy]), [{ productId: a, quantity: 2 }, { productId: b, quantity: 1 }]);
  assert.equal(mixed.chargeableWeightGrams, 1600);
  assert.deepEqual(mixed.lines.map((line) => line.productId), [a, b]);
});

test("names products without packed measurements instead of guessing a price", async () => {
  const unmeasured = row(b, null, null, null, null);
  await assert.rejects(packedOrder(client([heavy, unmeasured]),
    [{ productId: a, quantity: 1 }, { productId: b, quantity: 1 }]), /shipping for Rose yet/);
});

test("quotes from the active pickup and refuses to quote without one", async () => {
  const asked = [];
  const carrier = { rate: async (input) => { asked.push(input); return { amount: "82.60", chargeableWeightGrams: 450 }; } };
  const quote = await quoteUpfrontShipping(pool([heavy]), [{ productId: a, quantity: 1 }], "411001", carrier);
  assert.equal(quote.amount, "82.60");
  assert.deepEqual(asked, [{ pickupPin: "500085", destinationPin: "411001", chargeableWeightGrams: 450 }]);
  await assert.rejects(quoteUpfrontShipping(pool([heavy], []), [{ productId: a, quantity: 1 }], "411001", carrier), /not set up/);
  assert.equal(asked.length, 1);
});

test("the rate endpoint checks input and explains places Delhivery does not serve", async () => {
  const send = (body, carrier, enabled = true) => handleShippingRateRequest(new Request("https://store.example.test/rate", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), pool([heavy]), enabled, () => carrier);
  const items = [{ productId: a, quantity: 1 }];
  const good = { rate: async () => ({ amount: "82.60", chargeableWeightGrams: 450 }) };
  assert.deepEqual(await (await send({ pin: "411001", items }, good)).json(), { amount: "82.60" });
  assert.equal((await send({ pin: "012345", items }, good)).status, 400);
  assert.equal((await send({ pin: "411001", items: [] }, good)).status, 400);
  assert.equal((await send({ pin: "411001", items }, good, false)).status, 503);
  const unserved = await send({ pin: "411001", items }, { rate: async () => { throw new DelhiveryError("unavailable"); } });
  assert.equal(unserved.status, 409);
  assert.match((await unserved.json()).error, /unavailable for this destination/);
});
