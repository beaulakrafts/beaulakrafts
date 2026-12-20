import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { test } from "node:test";
import { checkCheckoutRateLimit } from "../src/lib/checkout-rate-limit.ts";
import { checkoutRateLimitResponse } from "../src/lib/checkout-rate-limit-response.ts";

const secret = "test-only-random-secret-at-least-32-bytes";
function fakePool() {
  const counts = new Map();
  return {
    counts,
    async connect() {
      return {
        async query(sql, params) {
          if (!params) return { rows: [] };
          const key = params.join(":");
          const hits = (counts.get(key) ?? 0) + 1;
          counts.set(key, hits);
          return { rows: [{ hits, retry_after: 30 }] };
        },
        release() {},
      };
    },
  };
}

test("groups IPv6 networks and stores only keyed hashes", async () => {
  const pool = fakePool();
  await checkCheckoutRateLimit(pool, { ip: "2001:db8:0:1::1", secret, kind: "validate" });
  await checkCheckoutRateLimit(pool, { ip: "2001:db8:0:1::abcd", secret, kind: "validate" });
  assert.equal(pool.counts.size, 1);
  assert.equal([...pool.counts.values()][0], 2);
  assert.match([...pool.counts.keys()][0], /^validate:ip:[0-9a-f]{64}:1$/);
});

test("rejects missing secrets and invalid IPs before connecting", async () => {
  const pool = { connect: async () => { throw new Error("Must not connect"); } };
  await assert.rejects(checkCheckoutRateLimit(pool, { ip: "127.0.0.1", secret: "", kind: "validate" }), /secret/i);
  await assert.rejects(checkCheckoutRateLimit(pool, { ip: "not-an-ip", secret, kind: "validate" }), /IP/i);
});

test("limiter fails closed without trusted Netlify context and returns 429 when exceeded", async () => {
  const previous = process.env.CHECKOUT_RATE_LIMIT_SECRET;
  process.env.CHECKOUT_RATE_LIMIT_SECRET = secret;
  const pool = fakePool();
  const request = new Request("https://example.test/api/public/checkout/validate", { method: "POST" });
  try {
    assert.equal((await checkoutRateLimitResponse(request, pool, "validate")).status, 503);
    const store = globalThis[Symbol.for("@netlify/functions/request-context-store")];
    assert.ok(store instanceof AsyncLocalStorage);
    await store.run({ context: { ip: "192.0.2.10" } }, async () => {
      for (let i = 0; i < 40; i++) assert.equal(await checkoutRateLimitResponse(request, pool, "validate"), null);
      const response = await checkoutRateLimitResponse(request, pool, "validate");
      assert.equal(response.status, 429);
      assert.equal(response.headers.get("retry-after"), "30");

      for (let i = 0; i < 240; i++) assert.equal(await checkoutRateLimitResponse(request, pool, "browse"), null);
      assert.equal((await checkoutRateLimitResponse(request, pool, "browse")).status, 429);
    });
    // Without the limiter, browsing carries on while checkout stays closed.
    assert.equal(await checkoutRateLimitResponse(request, pool, "browse"), null);

  } finally {
    if (previous === undefined) delete process.env.CHECKOUT_RATE_LIMIT_SECRET;
    else process.env.CHECKOUT_RATE_LIMIT_SECRET = previous;
  }
});

test("limiter fails closed with a trusted client when the secret is missing or too short", async () => {
  const previous = process.env.CHECKOUT_RATE_LIMIT_SECRET;
  const pool = { connect: async () => { throw new Error("Invalid configuration must not connect."); } };
  const request = new Request("https://example.test/api/public/checkout/validate", { method: "POST" });
  const store = globalThis[Symbol.for("@netlify/functions/request-context-store")];
  try {
    await store.run({ context: { ip: "192.0.2.10" } }, async () => {
      for (const value of ["", "too-short"]) {
        process.env.CHECKOUT_RATE_LIMIT_SECRET = value;
        assert.equal((await checkoutRateLimitResponse(request, pool, "validate")).status, 503);
      }
    });
  } finally {
    if (previous === undefined) delete process.env.CHECKOUT_RATE_LIMIT_SECRET;
    else process.env.CHECKOUT_RATE_LIMIT_SECRET = previous;
  }
});
