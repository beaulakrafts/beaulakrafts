import assert from "node:assert/strict";
import { test } from "node:test";
import { customerEmail, customerSender } from "../src/lib/customer-emails.ts";
import { cleanOrderNumber } from "../src/lib/track-order.ts";

const order = {
  id: "a1561f37-f273-4a43-91d2-8ebd67352e3b", orderNumber: "BK-7K4MXP", name: "Priya Sharma", email: "priya@example.test",
  total: "328.00", delivery: "79.00", items: [{ name: "Peony Jar Candle", quantity: 1, lineTotal: "249.00" }],
  shipments: [{ carrier: "DTDC", number: "D123", url: "https://track.example.test/D123" }],
};

test("customer emails stay off until a sender address is set", () => {
  assert.equal(customerSender({ RESEND_API_KEY: "re_test" }), null);
  assert.equal(customerSender({ CUSTOMER_EMAIL_FROM: "a@example.test" }), null);
});

test("sends only to the customer, with replies going to the shop", async () => {
  const calls = [];
  const send = customerSender({ RESEND_API_KEY: "re_test", CUSTOMER_EMAIL_FROM: "Shop <orders@example.test>" },
    async (url, init) => { calls.push({ headers: init.headers, body: JSON.parse(init.body) }); return new Response("{}"); });
  await send("customer_paid", order);
  assert.deepEqual(calls[0].body.to, ["priya@example.test"]);
  assert.equal(calls[0].body.from, "Shop <orders@example.test>");
  assert.equal(calls[0].body.reply_to, "beaulakrafts@gmail.com");
  assert.equal(calls[0].headers["Idempotency-Key"], `customer_paid/${order.id}`);
});

test("emails carry the total, the tracking link and the order page", () => {
  const paid = customerEmail("customer_paid", order);
  assert.match(paid.subject, /BK-7K4MXP/);
  assert.match(paid.text, /^Hi Priya,/);
  assert.match(paid.text, /Total paid: ₹328\n/);
  const shipped = customerEmail("customer_shipped", order);
  assert.match(shipped.text, /Track your parcel: https:\/\/track\.example\.test\/D123/);
  assert.match(shipped.text, /track-order\?order=BK-7K4MXP/);
  const bare = customerEmail("customer_shipped", { ...order, shipments: [{ carrier: "DTDC", number: null, url: null }] });
  assert.doesNotMatch(bare.text, /null/);
});

test("the designed version carries the same facts and can not be broken by a name", () => {
  const paid = customerEmail("customer_paid", { ...order, name: "<b>Priya</b>", items: [{ name: 'Rose & "Oud" <img>', quantity: 2, lineTotal: "249.00" }] });
  assert.match(paid.html, /2 x Rose &amp; &quot;Oud&quot; &lt;img&gt;/);
  assert.doesNotMatch(paid.html, /<b>|<img/);
  for (const fact of ["BK-7K4MXP", "₹249", "₹79", "₹328", "track-order?order=BK-7K4MXP", "5–6 days"]) assert.ok(paid.html.includes(fact), fact);
  const button = (shipments) => customerEmail("customer_shipped", { ...order, shipments }).html;
  const parcel = order.shipments[0];
  assert.match(button([parcel]), /href="https:\/\/track\.example\.test\/D123"[^>]*>Track your parcel/);
  for (const others of [[parcel, parcel], [{ ...parcel, url: "javascript:alert(1)" }], [{ carrier: "DTDC", number: null, url: null }]]) {
    assert.match(button(others), /track-order\?order=BK-7K4MXP"[^>]*>Check your order/);
    assert.doesNotMatch(button(others), /javascript:|null/);
  }
});

test("shows the product photo when there is one", () => {
  const env = { R2_PUBLIC_BASE_URL: "https://photos.example.test" };
  const withPhoto = { ...order, items: [{ ...order.items[0], photoKey: "products/a.jpg" }] };
  for (const kind of ["customer_paid", "customer_shipped"]) {
    assert.match(customerEmail(kind, withPhoto, env).html,
      /src="https:\/\/beaulakrafts\.com\/_next\/image\?url=https%3A%2F%2Fphotos\.example\.test%2Fproducts%2Fa\.jpg&amp;w=256/);
    assert.doesNotMatch(customerEmail(kind, order, env).html, /<img/);
    assert.doesNotMatch(customerEmail(kind, withPhoto, {}).html, /<img/);
  }
});

test("order numbers are tidied and junk is refused", () => {
  assert.equal(cleanOrderNumber(" 7k4mxp "), "BK-7K4MXP");
  assert.equal(cleanOrderNumber("bk-7k4mxp"), "BK-7K4MXP");
  for (const bad of ["", "BK", "BK-1%' OR", null, "x".repeat(60)]) assert.equal(cleanOrderNumber(bad), null);
});
