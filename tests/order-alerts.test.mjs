import assert from "node:assert/strict";
import { test } from "node:test";
import { alertSenders, sendOrderAlerts } from "../src/lib/order-alerts.ts";
import { removeProduct, setProductArchived } from "../src/lib/product-removal.ts";

const id = "a1561f37-f273-4a43-91d2-8ebd67352e3b";
const email = { RESEND_API_KEY: "re_test", ORDER_ALERT_EMAIL_TO: "owner@example.test" };
const whatsapp = { WHATSAPP_ACCESS_TOKEN: "wa_test", WHATSAPP_PHONE_NUMBER_ID: "123", ORDER_ALERT_WHATSAPP_TO: "919999999999" };
const order = { id, orderNumber: "BK-1", total: "158.14", needsReview: false, items: [{ name: "Aqua", quantity: 2 }] };
const pool = () => {
  const marked = [];
  return { marked, async query(sql, values) {
    if (sql.startsWith("UPDATE order_alerts")) { marked.push(values[1]); return { rows: [] }; }
    return { rows: [{ id, order_number: "BK-1", total: "158.14", needs_review: false, items: order.items }] };
  } };
};

test("a channel stays off until all of its settings are present", () => {
  assert.deepEqual(Object.keys(alertSenders({})), []);
  assert.deepEqual(Object.keys(alertSenders({ RESEND_API_KEY: "re_test" })), []);
  assert.deepEqual(Object.keys(alertSenders(email)), ["email"]);
  assert.deepEqual(Object.keys(alertSenders({ ...email, ...whatsapp })), ["email", "whatsapp"]);
});

test("sends the order number and total to the owner on both channels", async () => {
  const calls = [];
  const request = async (url, init) => { calls.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return new Response("{}"); };
  const senders = alertSenders({ ...email, ...whatsapp }, request);
  await senders.email(order);
  await senders.whatsapp(order);
  assert.deepEqual(calls[0].body.to, ["owner@example.test"]);
  assert.match(calls[0].body.subject, /New paid order BK-1 - ₹158\.14/);
  assert.match(calls[0].body.text, /2 x Aqua/);
  assert.equal(calls[0].headers["Idempotency-Key"], `order-alert/${id}/paid`);
  assert.equal(calls[1].url, "https://graph.facebook.com/v27.0/123/messages");
  assert.deepEqual(calls[1].body.template.components[0].parameters.map((value) => value.text), ["BK-1", "₹158.14"]);
  await senders.email({ ...order, needsReview: true });
  assert.match(calls[2].body.subject, /needs your check/);
});

test("one failing channel does not stop the other and is left for a retry", async () => {
  const db = pool();
  const senders = { email: async () => {}, whatsapp: async () => { throw new Error("down"); } };
  const log = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await sendOrderAlerts(db, senders), { sent: 1, failed: 1 });
  } finally { console.error = log; }
  assert.deepEqual(db.marked, ["email"]);
});

test("removing a product unpublishes it and reports one that is already gone", async () => {
  const calls = [];
  const client = (rows) => ({ async query(sql, values) { calls.push({ sql, values }); return { rows }; } });
  assert.deepEqual(await removeProduct(client([{ id }]), id, "admin"), { id });
  assert.match(calls[0].sql, /publication_status = 'draft'/);
  assert.doesNotMatch(calls[0].sql, /DELETE/);
  await assert.rejects(removeProduct(client([]), id, "admin"), { status: 404 });
  await assert.rejects(removeProduct(client([{ id }]), "nope", "admin"), { status: 404 });
  assert.equal(calls.length, 2);
});

test("an archived product leaves the shop and comes back as it was", async () => {
  const calls = [];
  const client = (status) => ({ async query(sql, values) {
    calls.push(sql, values[2]);
    return { rows: status ? [{ publication_status: status }] : [] };
  } });
  assert.deepEqual(await setProductArchived(client("published"), id, "admin", true), { id, inShop: false });
  assert.deepEqual(await setProductArchived(client("published"), id, "admin", false), { id, inShop: true });
  assert.deepEqual(await setProductArchived(client("draft"), id, "admin", false), { id, inShop: false });
  assert.deepEqual([calls[1], calls[3]], ["discontinued", "available"]);
  assert.doesNotMatch(calls[0], /publication_status =/);
  await assert.rejects(setProductArchived(client(null), id, "admin", true), { status: 404 });
});
