import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeStoredSettings, parseDeliveryFee, parseSettingsSection } from "../src/lib/settings-validation.ts";
import { currentDeliveryFee } from "../src/lib/upfront-shipping.ts";

const client = (rows) => ({ async query() { return { rows }; } });

test("the delivery charge is a tidy rupee amount, with zero meaning free", () => {
  assert.equal(parseDeliveryFee("79"), "79.00");
  assert.equal(parseDeliveryFee(" 079.5 "), "79.50");
  assert.equal(parseDeliveryFee("0"), "0.00");
  for (const bad of ["", "-5", "79.999", "free", "1e3", "100000", 79, null, undefined]) assert.equal(parseDeliveryFee(bad), null);
});

test("checkout charges 79 until the owner sets another amount", async () => {
  assert.equal(await currentDeliveryFee(client([])), "79.00");
  assert.equal(await currentDeliveryFee(client([{ fee: null }])), "79.00");
  assert.equal(await currentDeliveryFee(client([{ fee: "60.00" }])), "60.00");
});

test("settings saved before the charge existed still load, and bad amounts are refused", () => {
  const saved = { timezone: "Asia/Kolkata", announcementVisible: false, announcementText: "", contactUrl: "", instagramUrl: "", facebookUrl: "" };
  assert.equal(mergeStoredSettings({ storefront: saved }).storefront.deliveryFee, "79.00");
  assert.equal(parseSettingsSection("storefront", { ...saved, deliveryFee: "85" }).values.deliveryFee, "85.00");
  assert.throws(() => parseSettingsSection("storefront", { ...saved, deliveryFee: "abc" }), /delivery charge/);
});
