import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fetchCheckoutJson } from "../src/lib/checkout-fetch.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("checkout requests time out and abort even if fetch does not settle", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  globalThis.fetch = (_url, init) => {
    signal = init.signal;
    return new Promise(() => {});
  };
  const pending = fetchCheckoutJson("/api/public/cart-products", {}, new AbortController().signal);
  t.mock.timers.tick(9_999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(pending, (error) => error.kind === "timeout" && /timed out/i.test(error.message));
  assert.equal(signal.aborted, true);
});

test("payment initiation can wait for sequential provider reconciliation requests", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  globalThis.fetch = (_url, init) => {
    signal = init.signal;
    return new Promise(() => {});
  };
  const pending = fetchCheckoutJson("/api/public/checkout/payment", {}, new AbortController().signal, 25_000);
  t.mock.timers.tick(10_000);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(15_000);
  await assert.rejects(pending, (error) => error.kind === "timeout");
});

test("checkout validation times out during response JSON and supports retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.fetch = async () => ({ ok: true, json: () => new Promise(() => {}) });
  const pending = fetchCheckoutJson("/api/public/checkout/validate", { method: "POST" }, new AbortController().signal);
  await Promise.resolve();
  t.mock.timers.tick(10_000);
  await assert.rejects(pending, (error) => error.kind === "timeout");
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ subtotal: "10.00" }) });
  assert.deepEqual(await fetchCheckoutJson("/api/public/checkout/validate", {}, new AbortController().signal),
    { ok: true, status: 200, data: { subtotal: "10.00" } });
});

test("external cancellation aborts the request and ignores a late response", async () => {
  const controller = new AbortController();
  let resolve;
  let signal;
  globalThis.fetch = (_url, init) => {
    signal = init.signal;
    return new Promise((done) => { resolve = done; });
  };
  const pending = fetchCheckoutJson("/api/public/checkout/validate", {}, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error) => error.kind === "aborted");
  assert.equal(signal.aborted, true);
  resolve({ ok: true, json: async () => ({ stale: true }) });
});

test("a signal-aware fetch still reports timeout rather than a generic abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });
  const pending = fetchCheckoutJson("/api/public/checkout/validate", {}, new AbortController().signal);
  t.mock.timers.tick(10_000);
  await assert.rejects(pending, (error) => error.kind === "timeout");
});
