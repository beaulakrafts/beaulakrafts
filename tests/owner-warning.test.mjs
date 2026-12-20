import assert from "node:assert/strict";
import { test } from "node:test";
import { warnOwner } from "../src/lib/owner-warning.ts";

const env = { RESEND_API_KEY: "key", ORDER_ALERT_EMAIL_TO: "owner@example.test" };

test("the owner is warned once a day for each problem, with the same wording", async () => {
  const sent = [];
  const request = async (url, init) => { sent.push(init); return new Response("{}"); };
  await warnOwner("unpaidOrders", {}, request);
  assert.equal(sent.length, 0, "off until it is set up");
  await warnOwner("unpaidOrders", env, request);
  await warnOwner("unpaidOrders", env, request);
  await warnOwner("signInCodes", env, request);
  assert.equal(sent.length, 2);
  assert.match(sent[0].headers["Idempotency-Key"], /^owner-warning\/unpaidOrders\/\d{4}-\d\d-\d\d$/);
  assert.deepEqual(JSON.parse(sent[0].body).to, ["owner@example.test"]);
});

test("a warning that can't be sent breaks nothing and is tried again", async () => {
  let calls = 0;
  await warnOwner("scheduledJob", env, async () => { calls++; throw new Error("down"); });
  await warnOwner("scheduledJob", env, async () => { calls++; return new Response("{}"); });
  assert.equal(calls, 2);
});
