import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import pg from "pg";
import checkoutExpiry from "../netlify/functions/checkout-expiry.mts";

const { Pool } = pg;
const rejectedUrls = [
  undefined,
  "",
  "not-a-url",
  "postgresql://expiry-test.invalid:1/test",
  "postgresql://neondb_owner@expiry-test.invalid:1/test",
  "postgresql://another_role@expiry-test.invalid:1/test",
  "postgresql://%E0%A4%A@expiry-test.invalid:1/test",
  "postgresql://beaulakrafts_app:bad%xx@expiry-test.invalid:1/test",
  "https://beaulakrafts_app@expiry-test.invalid:1/test",
  "postgresql://beaulakrafts_app@expiry-test.invalid:1/test?user=neondb_owner",
  "postgresql://beaulakrafts_app@expiry-test.invalid:1/test?user=beaulakrafts_app&user=another_role",
];

async function withEnv(values, work) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await work();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("expiry stays disabled for every value except exact true, without database access", async (t) => {
  const connect = t.mock.method(Pool.prototype, "connect", () => { throw new Error("Unexpected connection"); });
  const query = t.mock.method(Pool.prototype, "query", () => { throw new Error("Unexpected query"); });
  const end = t.mock.method(Pool.prototype, "end", () => { throw new Error("Unexpected pool"); });
  for (const flag of [undefined, "", "false", "TRUE", "true ", "1"]) {
    await withEnv({
      CHECKOUT_EXPIRY_ENABLED: flag,
      CHECKOUT_ORDER_CREATION_ENABLED: "true",
      DATABASE_APP_URL: "not-a-url",
    }, () => checkoutExpiry());
  }
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);
  assert.equal(end.mock.callCount(), 0);
});

test("enabled expiry accepts beaulakrafts_app and processes a reservation", async (t) => {
  const statements = [];
  let candidates = 0;
  let releases = 0;
  const client = {
    async query(sql, params) {
      const statement = sql.replace(/\s+/g, " ").trim();
      statements.push({ sql: statement, params });
      if (statement === "BEGIN" || statement === "COMMIT") return { rows: [] };
      if (statement.includes("LEFT JOIN checkout_expiry_failures")) {
        return { rows: candidates++ === 0 ? [{ order_id: "order", reservation_id: "reservation" }] : [] };
      }
      if (statement.startsWith("SAVEPOINT")) return { rows: [] };
      if (statement.includes("SELECT id, status, order_number, paid_at FROM orders")) {
        return { rows: [{ id: "order", status: "pending_shipping", order_number: "BK-1", paid_at: null }] };
      }
      if (statement.includes("SELECT status, payment_attempt_id, expires_at <=")) {
        return { rows: [{ status: "active", payment_attempt_id: "attempt", is_expired: true }] };
      }
      if (statement.includes("FROM payment_attempts WHERE order_id")) {
        return { rows: [{ id: "attempt", status: "awaiting_shipping" }] };
      }
      if (statement.includes("FROM razorpay_order_initiations")) return { rows: [] };
      if (statement.includes("FROM inventory_reservation_items")) {
        return { rows: [{ order_item_id: "item", location_id: "location", product_id: "product", quantity: 2 }] };
      }
      if (statement.includes("FROM inventory_balances")) return { rows: [{ quantity_on_hand: 5, quantity_reserved: 2 }] };
      if (/^(UPDATE|INSERT|DELETE) /.test(statement)) return { rows: [] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() { releases++; },
  };
  const connect = t.mock.method(Pool.prototype, "connect", async () => client);
  const cleanup = t.mock.method(Pool.prototype, "query", async (sql) => {
    assert.match(sql, /DELETE FROM (checkout_rate_limits|customer_login_codes|customer_sessions) /);
    return { rows: [] };
  });
  const end = t.mock.method(Pool.prototype, "end", async () => {});
  t.mock.method(console, "log", () => {});

  await withEnv({
    CHECKOUT_EXPIRY_ENABLED: "true",
    CHECKOUT_ORDER_CREATION_ENABLED: "false",
    DATABASE_APP_URL: "postgresql://beaulakrafts_app@expiry-test.invalid:1/test",
  }, () => checkoutExpiry());

  assert.equal(connect.mock.callCount(), 2);
  assert.equal(releases, 2);
  const paramsFor = (prefix) => statements.find((entry) => entry.sql.startsWith(prefix))?.params;
  assert.deepEqual(paramsFor("UPDATE inventory_balances"), ["location", "product", 2]);
  assert.deepEqual(paramsFor("UPDATE inventory_reservations"), ["reservation", "expired"]);
  assert.deepEqual(paramsFor("UPDATE payment_attempts"), ["attempt"]);
  assert.deepEqual(paramsFor("UPDATE orders"), ["order", "expired_payment", false]);
  assert.deepEqual(paramsFor("INSERT INTO order_status_history"),
    ["order", "pending_shipping", "expired_payment", "Reservation expired."]);
  assert.deepEqual(paramsFor("DELETE FROM checkout_expiry_failures"), ["reservation"]);
  assert.equal(cleanup.mock.callCount(), 3);
  assert.equal(end.mock.callCount(), 1);
});

test("enabled expiry rejects invalid URLs and other roles before database access", async (t) => {
  const connect = t.mock.method(Pool.prototype, "connect", () => { throw new Error("Unexpected connection"); });
  const query = t.mock.method(Pool.prototype, "query", () => { throw new Error("Unexpected query"); });
  const end = t.mock.method(Pool.prototype, "end", () => { throw new Error("Unexpected pool"); });
  for (const url of rejectedUrls) {
    await withEnv({ CHECKOUT_EXPIRY_ENABLED: "true", DATABASE_APP_URL: url }, async () => {
      await assert.rejects(checkoutExpiry(), { message: "Restricted checkout database credentials are required." });
    });
  }
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);
  assert.equal(end.mock.callCount(), 0);
});

test("rejected URLs never construct a pool", () => {
  const script = `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { createRequire } from "node:module";

    const require = createRequire(process.argv[1]);
    const pg = require("pg");
    pg.Pool.prototype.connect = () => { throw new Error("Unexpected real pool"); };
    pg.Pool.prototype.end = async () => {};
    let constructed = 0;
    pg.Pool = class {
      constructor() {
        constructed++;
        throw new Error("Pool constructed");
      }
    };
    const { default: checkoutExpiry } = await import(process.argv[1]);
    process.env.CHECKOUT_EXPIRY_ENABLED = "true";
    for (const url of JSON.parse(readFileSync(0, "utf8"))) {
      if (url === null) delete process.env.DATABASE_APP_URL;
      else process.env.DATABASE_APP_URL = url;
      constructed = 0;
      await assert.rejects(checkoutExpiry(), { message: "Restricted checkout database credentials are required." });
      assert.equal(constructed, 0);
    }
    process.env.DATABASE_APP_URL = "postgresql://beaulakrafts_app@expiry-test.invalid:1/test";
    await assert.rejects(checkoutExpiry(), { message: "Pool constructed" });
    assert.equal(constructed, 1);
  `;
  const env = {};
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const result = spawnSync(process.execPath, [
    "--experimental-strip-types", "--input-type=module", "-e", script,
    new URL("../netlify/functions/checkout-expiry.mts", import.meta.url).href,
  ], { env, input: JSON.stringify(rejectedUrls), encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
});

test("enabled expiry propagates database failures and closes the pool", async (t) => {
  const connect = t.mock.method(Pool.prototype, "connect", async () => { throw new Error("Connection failed"); });
  const cleanup = t.mock.method(Pool.prototype, "query", async () => { throw new Error("Unexpected cleanup"); });
  const end = t.mock.method(Pool.prototype, "end", async () => {});
  for (const url of [
    "postgresql://beaulakrafts_app@expiry-test.invalid:1/test",
    "postgres://beaulakrafts%5Fapp@expiry-test.invalid:1/test?user=beaulakrafts_app",
  ]) {
    await withEnv({ CHECKOUT_EXPIRY_ENABLED: "true", DATABASE_APP_URL: url }, async () => {
      await assert.rejects(checkoutExpiry(), /Connection failed/);
    });
  }
  assert.equal(connect.mock.callCount(), 2);
  assert.equal(cleanup.mock.callCount(), 0);
  assert.equal(end.mock.callCount(), 2);
});
