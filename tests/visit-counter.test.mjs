import assert from "node:assert/strict";
import test from "node:test";
import { countsVisit } from "../src/lib/visit-counter.ts";

test("counts shop pages on the real site only", () => {
  for (const path of ["/", "/shop", "/product/peony-candle", "/cart", "/checkout-tips"]) {
    assert.equal(countsVisit("beaulakrafts.com", path), true, path);
  }
  assert.equal(countsVisit("localhost", "/shop"), false);
  assert.equal(countsVisit("beaulakrafts.netlify.app", "/shop"), false);
});

test("never counts admin or pages whose address can hold order details", () => {
  for (const path of ["/admin", "/admin/orders", "/checkout", "/checkout/order", "/track-order", "/api/auth/signin"]) {
    assert.equal(countsVisit("beaulakrafts.com", path), false, path);
  }
});
