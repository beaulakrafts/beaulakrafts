import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, mergeStoredSettings, parseSettingsSection } from "../src/lib/settings-validation.ts";
import { assertShopOpen } from "../src/lib/shop-closure.ts";

const client = (rows) => ({ async query() { return { rows }; } });

test("the shop is open until the owner closes it", async () => {
  assert.equal(DEFAULT_SETTINGS.closure.closed, false);
  await assertShopOpen(client([]));
  await assertShopOpen(client([{ value: { closed: false, message: "Away" } }]));
});

test("a closed shop refuses new orders with the owner's message", async () => {
  await assert.rejects(assertShopOpen(client([{ value: { closed: true, message: "Back on Monday." } }])),
    (error) => error.status === 409 && error.message.includes("Back on Monday."));
});

test("closing needs a plain message and a clear choice", () => {
  const save = (values) => parseSettingsSection("closure", values).values;
  assert.deepEqual(save({ closed: true, message: " We are busy " }), { closed: true, message: "We are busy" });
  for (const bad of [{ closed: true, message: " " }, { closed: "yes", message: "Hi" }, { closed: true, message: "<b>Hi</b>" }, { closed: true, message: "a".repeat(301) }, {}]) {
    assert.throws(() => save(bad));
  }
  assert.equal(mergeStoredSettings({ store: { name: "Custom" } }).closure.closed, false);
});
