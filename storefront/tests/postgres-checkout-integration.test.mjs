import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import pg from "pg";
import { getCheckoutCatalog } from "../src/lib/checkout-catalog.ts";
import { validateCheckoutRequest } from "../src/lib/checkout-request.ts";
import { handleGuestOrderRequest as handlePublicGuestOrderRequest } from "../src/lib/guest-order-request.ts";
import { runCheckoutExpiryBatch } from "../src/lib/checkout-expiry-worker.ts";
import { checkCheckoutRateLimit } from "../src/lib/checkout-rate-limit.ts";
import { finaliseShippingQuoteInTransaction } from "../src/lib/checkout-quote.ts";
import { finishPacking, recordCarrierInvoice, recordParcel, revisePacking, saveDelhiveryPickup, startPacking } from "../src/lib/packing-workflow.ts";
import { acceptGuestShippingQuote, readGuestShippingQuote, refreshGuestShippingQuote, requestShippingQuote } from "../src/lib/shipping-workflow.ts";
import { handleGuestShippingRequest } from "../src/lib/guest-shipping-request.ts";
import { handleRazorpayGuestRequest, handleRazorpayWebhook } from "../src/lib/razorpay-request.ts";
import { initiateRazorpayOrder } from "../src/lib/razorpay-workflow.ts";
import { confirmationToken, readPaymentConfirmation } from "../src/lib/payment-confirmation.ts";
import { handlePaymentConfirmation } from "../src/lib/payment-confirmation-request.ts";
import { PAYMENT_RECONCILIATION_ESCALATED_SQL, reconcilePayment as checkPayment, reconcilePaymentAutomatically as checkPaymentAutomatically } from "../src/lib/payment-reconciliation.ts";
import { runPaymentReconciliationBatch as runPaymentBatch } from "../src/lib/payment-reconciliation-worker.ts";
import {
  changeOrderStatus,
  decidePaymentReview,
  deductReservedStock,
  expireOrderReservation,
  expireOrderReservationInTransaction,
  releaseOrderStock,
  reconcilePaidOrderStock,
  reserveOrderStock,
} from "../src/lib/order-fulfilment-core.ts";

// This suite starts its own password-protected PostgreSQL cluster. It never
// accepts a database URL or uses the application's environment configuration.
const bin = process.env.TEST_POSTGRES_BIN;
const require = createRequire(import.meta.url);
const exe = (name) => join(bin, `${name}${process.platform === "win32" ? ".exe" : ""}`);
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name)));
const user = "checkout_test_owner";
const password = randomBytes(32).toString("hex");
const auditKey = randomBytes(32).toString("hex");
process.env.PAYMENT_RECONCILIATION_AUDIT_KEY = auditKey;
let workdir;
let dataDir;
let server;
let admin;
let config;
let categoryId;
let adminId;
let sequence = 0;
const migrationsApplied = [];

async function unusedPort() {
  const listener = createServer();
  await new Promise((resolveListen, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolveListen);
  });
  const port = listener.address().port;
  await new Promise((done, reject) => listener.close((error) => error ? reject(error) : done()));
  return port;
}

async function startServer() {
  if (!bin) throw new Error("TEST_POSTGRES_BIN must point to a local PostgreSQL bin directory.");
  workdir = await mkdtemp(join(tmpdir(), "beaulakrafts-pg-test-"));
  dataDir = join(workdir, "data");
  const passwordFile = join(workdir, "init-password");
  await writeFile(passwordFile, password, { mode: 0o600 });
  const init = spawnSync(exe("initdb"), [
    "-D", dataDir, "-U", user, "--auth=scram-sha-256",
    "--pwfile", passwordFile, "--no-instructions",
  ], { env, encoding: "utf8", windowsHide: true });
  await rm(passwordFile, { force: true });
  if (init.error || init.status !== 0) {
    throw new Error(`Disposable PostgreSQL initdb failed: ${init.error?.message ?? init.stderr ?? init.stdout}`);
  }
  const port = await unusedPort();
  config = {
    host: "127.0.0.1", port, database: "postgres", user, password,
    ssl: false, connectionTimeoutMillis: 3000,
  };
  server = spawn(exe("postgres"), [
    "-D", dataDir, "-h", "127.0.0.1", "-p", String(port),
  ], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((done, reject) => {
    let log = "";
    const timer = setTimeout(() => reject(new Error(`Disposable PostgreSQL startup timed out: ${log}`)), 30000);
    const fail = (error) => { clearTimeout(timer); reject(error); };
    server.once("error", fail);
    server.once("exit", (code) => fail(new Error(`Disposable PostgreSQL exited (${code}): ${log}`)));
    const onData = (chunk) => {
      log += chunk.toString();
      if (log.includes("database system is ready to accept connections")) {
        clearTimeout(timer);
        done();
      }
    };
    server.stdout.on("data", onData);
    server.stderr.on("data", onData);
  });
  admin = new pg.Client(config);
  await admin.connect();
  const actual = (await admin.query("SHOW data_directory")).rows[0].data_directory;
  assert.equal(resolve(actual).toLowerCase(), resolve(dataDir).toLowerCase());
  await admin.query("CREATE ROLE beaulakrafts_app NOLOGIN");
  const files = (await readdir(new URL("../migrations/", import.meta.url)))
    .filter((name) => /^\d{14}_.+\.js$/.test(name)).sort();
  for (const file of files) {
    const statements = [];
    require(`../migrations/${file}`).up({ sql: (sql) => statements.push(sql) });
    await admin.query("BEGIN");
    try {
      for (const sql of statements) await admin.query(sql);
      await admin.query("COMMIT");
      migrationsApplied.push(file);
    } catch (error) {
      await admin.query("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
    }
  }
  await admin.query(
    "INSERT INTO public.payment_reconciliation_audit_key (secret) VALUES (decode($1, 'hex'))", [auditKey],
  );
  categoryId = (await admin.query(
    "INSERT INTO categories (name, slug) VALUES ('Integration', 'integration') RETURNING id",
  )).rows[0].id;
  adminId = (await admin.query(
    "INSERT INTO admin_users (email, display_name) VALUES ('test@example.test', 'Test') RETURNING id",
  )).rows[0].id;
}

async function connect(app = false) {
  const client = new pg.Client(config);
  await client.connect();
  await client.query("SET statement_timeout = '10s'");
  if (app) await client.query("SET ROLE beaulakrafts_app");
  return client;
}

async function tx(work, app = true) {
  const client = await connect(app);
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

async function createFixture(stock, quantity = 5, status = "paid") {
  sequence++;
  const product = (await admin.query(
    `INSERT INTO products (category_id, name, sku, unit, product_price)
     VALUES ($1, $2, $2, 'Piece', 100) RETURNING id`,
    [categoryId, `integration-${sequence}`],
  )).rows[0].id;
  const locations = stock.map(() => randomUUID()).sort();
  for (const [index, count] of stock.entries()) {
    const location = locations[index];
    await admin.query(
      "INSERT INTO inventory_locations (id, code, name) VALUES ($1, $2, $2)",
      [location, `location-${sequence}-${index}`],
    );
    await admin.query(
      "INSERT INTO inventory_balances (product_id, location_id, quantity_on_hand) VALUES ($1, $2, $3)",
      [product, location, count],
    );
  }
  const makeOrder = async () => {
    sequence++;
    const order = (await admin.query(
      `INSERT INTO orders (order_number, status, contact_name, contact_email, contact_phone_e164,
                           items_subtotal, shipping_amount, total_amount)
       VALUES ($1, $2, 'Guest', 'guest@example.test', '+919999999999', $3, 0, $3) RETURNING id`,
      [`order-${sequence}`, status, quantity * 100],
    )).rows[0].id;
    const item = (await admin.query(
      `INSERT INTO order_items (order_id, product_id, product_name_snapshot, sku_snapshot,
                               unit_snapshot, quantity, pricing_source, unit_price_snapshot,
                               line_total_snapshot, product_snapshot)
       VALUES ($1, $2, 'Product', 'SKU', 'Piece', $3, 'product_price', 100, $4, '{}')
       RETURNING id`,
      [order, product, quantity, quantity * 100],
    )).rows[0].id;
    return { order, item };
  };
  return { product, locations, makeOrder };
}

async function waitForBlock(blockedClient, blockerClient) {
  const blockedPid = (await admin.query("SELECT $1::integer AS pid", [blockedClient.processID])).rows[0].pid;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const blockers = (await admin.query("SELECT pg_blocking_pids($1) AS ids", [blockedPid])).rows[0].ids;
    if (blockers.includes(blockerClient.processID)) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("Expected PostgreSQL transaction to block on the other session.");
}

function settled(promise) {
  return promise.then((value) => ({ value }), (error) => ({ error }));
}

before(startServer);
after(async () => {
  if (admin) await admin.end();
  if (server && server.exitCode === null) {
    const stop = spawnSync(exe("pg_ctl"), ["-D", dataDir, "stop", "-m", "fast", "-w"], {
      env, encoding: "utf8", windowsHide: true, timeout: 30000,
    });
    if (stop.status !== 0) {
      server.kill();
      throw new Error(`Could not cleanly stop disposable PostgreSQL: ${stop.stderr}`);
    }
  }
  if (workdir) await rm(workdir, { recursive: true, force: true });
});

test("migrations execute in order and runtime privileges remain limited", async () => {
  assert.ok(migrationsApplied.includes("20261212070000_prepare_guest_checkout.js"));
  assert.ok(migrationsApplied.includes("20261212080000_guard_inventory_location_deactivation.js"));
  assert.ok(migrationsApplied.includes("20261212090000_checkout_catalog_access.js"));
  assert.ok(migrationsApplied.includes("20261212100000_checkout_operations.js"));
  assert.ok(migrationsApplied.includes("20261212110000_prepare_packing_shipping.js"));
  assert.ok(migrationsApplied.includes("20261212120000_guard_packing_extension.js"));
  assert.ok(migrationsApplied.includes("20261212130000_prepare_razorpay_checkout.js"));
  assert.ok(migrationsApplied.includes("20261212140000_payment_confirmation_reconciliation.js"));
  assert.ok(migrationsApplied.includes("20261212150000_paid_stock_reconciliation.js"));
  assert.ok(migrationsApplied.includes("20261212160000_guard_payment_window.js"));
  assert.ok(migrationsApplied.includes("20261212170000_automate_payment_reconciliation.js"));
  assert.ok(migrationsApplied.includes("20261212180000_checkout_bulk_pricing.js"));
  assert.ok(migrationsApplied.includes("20261212190000_lock_checkout_catalog.js"));
  assert.equal(migrationsApplied.at(-1), "20261212200000_record_provider_refund_events.js");
  const grants = (await admin.query(`
    SELECT has_table_privilege('beaulakrafts_app', 'public.inventory_locations', 'SELECT') AS read_locations,
      has_table_privilege('beaulakrafts_app', 'public.inventory_locations', 'UPDATE') AS update_locations,
      has_column_privilege('beaulakrafts_app', 'public.inventory_locations', 'is_active', 'UPDATE') AS update_active,
      has_column_privilege('beaulakrafts_app', 'public.orders', 'order_number', 'INSERT') AS insert_orders,
      has_column_privilege('beaulakrafts_app', 'public.order_items', 'product_snapshot', 'INSERT') AS insert_items,
      has_column_privilege('beaulakrafts_app', 'public.order_addresses', 'postal_code', 'INSERT') AS insert_addresses,
      has_column_privilege('beaulakrafts_app', 'public.payment_attempts', 'amount', 'INSERT') AS insert_attempts,
      has_column_privilege('beaulakrafts_app', 'public.inventory_reservations', 'payment_attempt_id', 'INSERT') AS link_attempt,
      has_column_privilege('beaulakrafts_app', 'public.inventory_balances', 'quantity_reserved', 'UPDATE') AS reserve_stock,
      has_column_privilege('beaulakrafts_app', 'public.inventory_reservations', 'expires_at', 'UPDATE') AS extend_directly,
      has_column_privilege('beaulakrafts_app', 'public.order_packing', 'order_id', 'INSERT') AS insert_packing,
      has_function_privilege('beaulakrafts_app', 'public.begin_order_packing(uuid,uuid,integer)', 'EXECUTE') AS begin_packing,
      has_function_privilege('beaulakrafts_app', 'public.begin_payment_reservation_window(uuid,text)', 'EXECUTE') AS begin_payment_window,
      has_table_privilege('beaulakrafts_app', 'public.payment_reservation_windows', 'INSERT') AS insert_payment_window,
      has_function_privilege('beaulakrafts_app', 'public.lock_active_inventory_locations(uuid[])', 'EXECUTE') AS lock_locations,
      has_function_privilege('beaulakrafts_app', 'public.checkout_catalog(uuid[])', 'EXECUTE') AS checkout_catalog,
      has_table_privilege('beaulakrafts_app', 'public.payment_webhook_events', 'SELECT') AS read_webhook_table,
      has_column_privilege('beaulakrafts_app', 'public.payment_webhook_events', 'payload', 'SELECT') AS read_webhook_payload,
      has_table_privilege('beaulakrafts_app', 'public.razorpay_order_initiations', 'DELETE') AS delete_initiation,
      has_table_privilege('beaulakrafts_app', 'public.guest_payment_confirmation_access', 'UPDATE') AS update_confirmation,
      has_table_privilege('beaulakrafts_app', 'public.payment_reconciliation_checks', 'DELETE') AS delete_reconciliation,
      has_column_privilege('beaulakrafts_app', 'public.payment_reconciliation_checks', 'outcome', 'INSERT') AS insert_check_outcome,
      has_table_privilege('beaulakrafts_app', 'public.payment_reconciliation_checks', 'SELECT') AS read_checks,
      has_table_privilege('beaulakrafts_app', 'public.payment_reconciliation_runs', 'DELETE') AS delete_runs,
      has_column_privilege('beaulakrafts_app', 'public.payment_reconciliation_runs', 'outcome', 'INSERT') AS insert_run_outcome,
      has_column_privilege('beaulakrafts_app', 'public.payment_reconciliation_runs', 'source', 'UPDATE') AS update_run_source,
      has_column_privilege('beaulakrafts_app', 'public.payment_reconciliation_runs', 'outcome', 'UPDATE') AS update_run_outcome,
      has_table_privilege('beaulakrafts_app', 'public.payment_reconciliation_audit_key', 'SELECT') AS read_audit_key,
      has_table_privilege('beaulakrafts_app', 'public.products', 'SELECT') AS read_products,
      has_table_privilege('beaulakrafts_app', 'public.product_availability', 'SELECT') AS read_availability,
      has_table_privilege('beaulakrafts_app', 'public.product_customisation_options', 'SELECT') AS read_customisation,
      has_table_privilege('beaulakrafts_app', 'public.fragrances', 'SELECT') AS read_fragrances,
      has_table_privilege('beaulakrafts_app', 'public.product_fragrances', 'SELECT') AS read_product_fragrances
  `)).rows[0];
  assert.deepEqual(grants, {
    read_locations: true, update_locations: false, update_active: false, insert_orders: true,
    insert_items: true, insert_addresses: true, insert_attempts: true, link_attempt: true,
    reserve_stock: true, extend_directly: false, insert_packing: false, begin_packing: true,
    begin_payment_window: true, insert_payment_window: false,
    lock_locations: true, checkout_catalog: true, read_products: false, read_availability: false,
    read_customisation: false, read_fragrances: false, read_product_fragrances: false,
    read_webhook_table: false, read_webhook_payload: true, delete_initiation: false,
    update_confirmation: false, delete_reconciliation: false, insert_check_outcome: false, read_checks: true,
    delete_runs: false, insert_run_outcome: false, update_run_source: false, update_run_outcome: false,
    read_audit_key: false,
  });
  const functions = (await admin.query(`
    SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
              WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN
      ('lock_active_inventory_locations', 'serialize_inventory_location_activation',
       'prevent_reserved_location_deactivation', 'checkout_catalog',
       'mark_packing_for_revalidation', 'revoke_finished_guest_access',
       'guard_initial_reservation_expiry', 'begin_order_packing', 'begin_payment_reservation_window',
       'record_payment_reconciliation_audit')
    ORDER BY p.proname
  `)).rows;
  assert.equal(functions.length, 10);
  for (const fn of functions) {
    assert.equal(fn.owner, user);
    assert.equal(fn.prosecdef, true);
    assert.deepEqual(fn.proconfig, ["search_path=pg_catalog"]);
    assert.equal(fn.public_execute, false);
  }
  const definitions = (await admin.query(`
    SELECT p.proname, pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN
      ('lock_active_inventory_locations', 'prevent_reserved_location_deactivation')
  `)).rows;
  assert.match(definitions.find((fn) => fn.proname === "lock_active_inventory_locations").definition,
    /ORDER BY l\.id\s+FOR SHARE/i);
  assert.match(definitions.find((fn) => fn.proname === "prevent_reserved_location_deactivation").definition,
    /ORDER BY b\.product_id\s+FOR UPDATE/i);
  await assert.rejects(tx((c) => c.query("UPDATE inventory_locations SET is_active = false")), (error) => error.code === "42501");
  await assert.rejects(tx((c) => c.query("SELECT id FROM products")), (error) => error.code === "42501");
  console.log(`Applied ${migrationsApplied.length} migrations to an isolated local cluster; checkout catalog uses restricted function access.`);
});

function appPool(max = 5) {
  const pool = new pg.Pool({ ...config, max });
  return {
    connect: async () => {
      const client = await pool.connect();
      await client.query("SET ROLE beaulakrafts_app");
      return client;
    },
    end: () => pool.end(),
  };
}

async function handleGuestOrderRequest(...args) {
  const response = await handlePublicGuestOrderRequest(...args);
  if (!response.ok) return response;
  const order = await response.json();
  assert.equal("id" in order, false);
  const rows = (await admin.query("SELECT id FROM orders WHERE order_number = $1", [order.orderNumber])).rows;
  assert.equal(rows.length, 1);
  return Response.json({ ...order, id: rows[0].id }, { status: response.status, headers: response.headers });
}

const reconcilePayment = (pool, orderId, adminId, provider) =>
  checkPayment(pool, orderId, adminId, provider);
const reconcilePaymentAutomatically = (pool, orderId, provider) =>
  checkPaymentAutomatically(pool, orderId, provider);
const runPaymentReconciliationBatch = (pool, provider) =>
  runPaymentBatch(pool, provider);

const guestDetails = {
  name: "Test Guest", mobile: "9876543210", email: "guest@example.test",
  deliveryLine1: "1 Market Road", deliveryLine2: "", deliveryCity: "Pune",
  deliveryState: "Maharashtra", deliveryPin: "411001", billingSame: true,
};

function orderRequest(body, key) {
  return new Request("https://store.example.test/api/public/checkout/orders", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ ...body,
      expectedPrices: body.expectedPrices ?? Object.fromEntries((body.items ?? []).map((item) => [item.productId, "100.00"])),
      accessToken: body.accessToken ?? createHash("sha256").update(key.toLowerCase()).digest("hex") }),
  });
}

test("packing, guest quote access and acceptance use a single restricted PostgreSQL transaction path", async () => {
  const f = await publishedFixture([8]);
  const pool = appPool();
  const token = randomBytes(32).toString("hex");
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 3 }], accessToken: token };
    const response = await handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true);
    assert.equal(response.status, 201);
    const order = await response.json();
    const saved = (await admin.query("SELECT token_hash FROM guest_order_access WHERE order_id = $1", [order.id])).rows[0];
    assert.equal(saved.token_hash, createHash("sha256").update(token).digest("hex"));
    assert.notEqual(saved.token_hash, token);
    const unrelated = await f.makeOrder();
    await assert.rejects(tx((c) => c.query(
      "INSERT INTO inventory_reservations (order_id, status, expires_at) VALUES ($1, 'active', now() + interval '1 hour')", [unrelated.order],
    )), /invalid initial reservation/i);
    await admin.query("GRANT INSERT (created_at) ON inventory_reservations TO beaulakrafts_app");
    try {
      await assert.rejects(tx((c) => c.query(
        `INSERT INTO inventory_reservations (order_id, status, created_at, expires_at)
         VALUES ($1, 'active', now() + interval '1 hour', now() + interval '75 minutes')`, [unrelated.order],
      )), /invalid initial reservation/i);
    } finally {
      await admin.query("REVOKE INSERT (created_at) ON inventory_reservations FROM beaulakrafts_app");
    }
    await assert.rejects(tx((c) => c.query(
      "SELECT public.begin_order_packing($1, $2, 121)", [order.id, adminId],
    )), /invalid packing extension/i);
    await assert.rejects(startPacking(pool, order.id, { consolidated: true, extensionMinutes: 120 }, adminId), /active central/i);
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    const starts = await Promise.all([
      startPacking(pool, order.id, { consolidated: true, extensionMinutes: 120 }, adminId),
      startPacking(pool, order.id, { consolidated: true, extensionMinutes: 120 }, adminId),
    ]);
    assert.deepEqual(starts.map((entry) => entry.started).sort(), [false, true]);
    assert.deepEqual(starts[0].expiresAt, starts[1].expiresAt);
    await assert.rejects(tx((c) => c.query(
      "UPDATE inventory_reservations SET expires_at = expires_at + interval '1 minute' WHERE order_id = $1", [order.id],
    )), (error) => error.code === "42501");
    await admin.query("GRANT UPDATE (expires_at, order_id) ON inventory_reservations TO beaulakrafts_app");
    try {
      await assert.rejects(tx((c) => c.query(
        "UPDATE inventory_reservations SET expires_at = expires_at + interval '1 minute' WHERE order_id = $1", [order.id],
      )), /only be changed by the packing function/i);
      await assert.rejects(tx((c) => c.query(
        "UPDATE inventory_reservations SET order_id = $2 WHERE order_id = $1", [order.id, unrelated.order],
      )), /reservation identity/i);
    } finally {
      await admin.query("REVOKE UPDATE (expires_at, order_id) ON inventory_reservations FROM beaulakrafts_app");
    }
    await assert.rejects(tx((c) => c.query(
      "SELECT public.begin_order_packing($1, $2, 120)", [order.id, adminId],
    )), /already been recorded/i);
    await admin.query("GRANT DELETE ON order_packing TO beaulakrafts_app");
    try {
      await assert.rejects(tx((c) => c.query("DELETE FROM order_packing WHERE order_id = $1", [order.id])),
        /cannot be deleted/i);
    } finally {
      await admin.query("REVOKE DELETE ON order_packing FROM beaulakrafts_app");
    }
    await assert.rejects(tx((c) => c.query(
      "INSERT INTO inventory_reservations (order_id, status, expires_at) VALUES ($1, 'active', now() + interval '1 hour')", [order.id],
    )), /invalid initial reservation/i);
    await assert.rejects(finishPacking(pool, order.id), /measured parcel/i);
    const parcel = { id: randomUUID(), lengthCm: "20", widthCm: "10", heightCm: "5", grossWeightGrams: "400" };
    assert.equal((await recordParcel(pool, order.id, parcel, adminId)).created, true);
    assert.equal((await recordParcel(pool, order.id, parcel, adminId)).created, false);
    await assert.rejects(recordParcel(pool, order.id, { ...parcel, widthCm: "11" }, adminId), /conflicts/i);
    assert.equal((await finishPacking(pool, order.id)).ready, true);
    await assert.rejects(requestShippingQuote(pool, order.id, randomUUID(), {
      quote: async () => { throw new Error("mock carrier failure"); },
    }), /mock carrier failure/);
    const requestId = randomUUID();
    const carrier = { quote: async () => ({ amount: "47.20", chargeableWeightGrams: 400 }) };
    const quote = await requestShippingQuote(pool, order.id, requestId, carrier);
    assert.equal(quote.amount, "47.20");
    assert.equal((await requestShippingQuote(pool, order.id, requestId, carrier)).replayed, true);
    const stored = (await admin.query("SELECT amount::text, response FROM order_shipping_quotes WHERE id = $1", [quote.id])).rows[0];
    assert.deepEqual(stored, { amount: "47.20", response: { amount: "47.20", chargeableWeightGrams: 400 } });
    await assert.rejects(readGuestShippingQuote(pool, order.id, randomBytes(32).toString("hex")), /access is unavailable/i);
    const preview = await readGuestShippingQuote(pool, order.id, token);
    assert.equal(preview.quote.amount, "47.20");
    assert.equal(preview.quote.total, "347.20");
    const tampered = new Request("https://store.example.test/api/public/checkout/order-access", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ orderId: order.id, action: "accept", quoteId: quote.id, amount: "0.01" }),
    });
    const outcomes = await Promise.all([
      handleGuestShippingRequest(tampered, pool, true).then(async (result) => {
        assert.equal(result.status, 200);
        return result.json();
      }),
      acceptGuestShippingQuote(pool, order.id, token, quote.id),
    ]);
    assert.deepEqual(outcomes.map((item) => item.replayed).sort(), [false, true]);
    const amounts = (await admin.query(
      `SELECT o.shipping_amount::text, o.total_amount::text, p.amount::text
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(amounts, { shipping_amount: "47.20", total_amount: "347.20", amount: "347.20" });
    assert.equal((await recordCarrierInvoice(pool, order.id, { reference: `invoice-${order.id}`, amount: "50.00" }, adminId)).recorded, true);
    assert.equal((await recordCarrierInvoice(pool, order.id, { reference: `invoice-${order.id}`, amount: "50.00" }, adminId)).recorded, false);
    assert.equal((await admin.query("SELECT shipping_amount::text FROM orders WHERE id = $1", [order.id])).rows[0].shipping_amount, "47.20");
    assert.equal((await admin.query("SELECT business_adjustment::text FROM carrier_shipping_invoices WHERE order_id = $1", [order.id])).rows[0].business_adjustment, "2.80");
  } finally { await pool.end(); }
});

test("guests recover expired quotes only when the carrier rate still matches the accepted amount", async () => {
  const f = await publishedFixture([8]);
  const pool = appPool();
  const token = randomBytes(32).toString("hex");
  try {
    const response = await handleGuestOrderRequest(orderRequest({
      details: guestDetails, items: [{ productId: f.product, quantity: 3 }], accessToken: token,
    }, randomUUID()), pool, true);
    const order = await response.json();
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    await startPacking(pool, order.id, { consolidated: true, extensionMinutes: 120 }, adminId);
    await recordParcel(pool, order.id, { id: randomUUID(), lengthCm: "20", widthCm: "10", heightCm: "5", grossWeightGrams: "400" }, adminId);
    await finishPacking(pool, order.id);
    const initialCarrier = { quote: async () => ({ amount: "47.20", chargeableWeightGrams: 400 }) };
    await assert.rejects(refreshGuestShippingQuote(pool, order.id, token, randomUUID(), initialCarrier), /first shipping quote/i);
    const initial = await requestShippingQuote(pool, order.id, randomUUID(), initialCarrier);
    await admin.query(
      "UPDATE order_shipping_quotes SET quoted_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1", [initial.id],
    );
    await assert.rejects(refreshGuestShippingQuote(pool, order.id, randomBytes(32).toString("hex"), randomUUID(), initialCarrier), /access is unavailable/i);
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: false }, adminId);
    await assert.rejects(refreshGuestShippingQuote(pool, order.id, token, randomUUID(), initialCarrier), /pickup/i);
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);

    let calls = 0;
    let release;
    const both = new Promise((resolve) => { release = resolve; });
    const concurrentCarrier = { quote: async () => {
      calls++;
      const amount = calls === 1 ? "51.00" : "59.00";
      if (calls === 2) release();
      await both;
      return { amount, chargeableWeightGrams: 400 };
    } };
    const refreshed = await Promise.all([
      refreshGuestShippingQuote(pool, order.id, token, randomUUID(), concurrentCarrier),
      refreshGuestShippingQuote(pool, order.id, token, randomUUID(), concurrentCarrier),
    ]);
    assert.equal(calls, 2);
    assert.equal(refreshed[0].id, refreshed[1].id);
    assert.equal(refreshed[0].amount, refreshed[1].amount);
    assert.deepEqual(refreshed.map((item) => item.replayed).sort(), [false, true]);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM order_shipping_quotes WHERE order_id = $1", [order.id])).rows[0].count, 2);
    await acceptGuestShippingQuote(pool, order.id, token, refreshed[0].id);
    const fixed = refreshed[0].amount;
    await admin.query(
      `UPDATE order_shipping_quotes SET quoted_at = now() - interval '2 hours',
       accepted_at = now() - interval '90 minutes', expires_at = now() - interval '1 hour' WHERE id = $1`, [refreshed[0].id],
    );
    const request = new Request("https://store.example.test/api/public/checkout/order-access", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ orderId: order.id, action: "refresh", requestId: randomUUID() }),
    });
    const changed = await handleGuestShippingRequest(request, pool, true, () => ({
      quote: async () => ({ amount: "99.00", chargeableWeightGrams: 400 }),
    }));
    assert.equal(changed.status, 409);
    assert.equal((await readGuestShippingQuote(pool, order.id, token)).quote, null);
    const result = await handleGuestShippingRequest(new Request("https://store.example.test/api/public/checkout/order-access", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ orderId: order.id, action: "refresh", requestId: randomUUID() }),
    }), pool, true, () => ({
      quote: async () => ({ amount: fixed, chargeableWeightGrams: 400 }),
    }));
    assert.equal(result.status, 200);
    const renewed = await result.json();
    assert.equal(renewed.amount, fixed);
    const stored = (await admin.query("SELECT amount::text, response FROM order_shipping_quotes WHERE id = $1", [renewed.id])).rows[0];
    assert.equal(stored.amount, fixed);
    assert.equal(stored.response.amount, fixed);
    const preview = await readGuestShippingQuote(pool, order.id, token);
    assert.equal(preview.quote.accepted, false);
    await acceptGuestShippingQuote(pool, order.id, token, renewed.id);
    const amounts = (await admin.query(
      `SELECT o.shipping_amount::text, o.total_amount::text, p.amount::text
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.equal(amounts.shipping_amount, fixed);
    assert.equal(amounts.total_amount, amounts.amount);
    await admin.query(
      `UPDATE order_shipping_quotes SET quoted_at = now() - interval '2 hours',
       accepted_at = now() - interval '90 minutes', expires_at = now() - interval '1 hour' WHERE id = $1`, [renewed.id],
    );
    const reservation = (await admin.query(
      "SELECT id, created_at, expires_at FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0];
    let expiryStarted;
    let finishExpiryQuote;
    const expiryStartedPromise = new Promise((resolve) => { expiryStarted = resolve; });
    const expiryQuoteFinish = new Promise((resolve) => { finishExpiryQuote = resolve; });
    const expiring = refreshGuestShippingQuote(pool, order.id, token, randomUUID(), { quote: async () => {
      expiryStarted();
      await expiryQuoteFinish;
      return { amount: "70.00", chargeableWeightGrams: 400 };
    } });
    await expiryStartedPromise;
    await admin.query(
      "UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1",
      [reservation.id],
    );
    finishExpiryQuote();
    await assert.rejects(expiring, /active reservation/i);
    await admin.query("UPDATE inventory_reservations SET created_at = $2, expires_at = $3 WHERE id = $1",
      [reservation.id, reservation.created_at, reservation.expires_at]);
    let carrierStarted;
    let finishCarrier;
    const started = new Promise((resolve) => { carrierStarted = resolve; });
    const finish = new Promise((resolve) => { finishCarrier = resolve; });
    const inFlight = refreshGuestShippingQuote(pool, order.id, token, randomUUID(), { quote: async () => {
      carrierStarted();
      await finish;
      return { amount: "70.00", chargeableWeightGrams: 400 };
    } });
    await started;
    await admin.query("UPDATE payment_attempts SET provider_order_id = $2 WHERE order_id = $1", [order.id, `provider-${randomUUID()}`]);
    finishCarrier();
    await assert.rejects(inFlight, /reconciliation/i);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM order_shipping_quotes WHERE order_id = $1", [order.id])).rows[0].count, 3);
    await admin.query("UPDATE orders SET status = 'paid', paid_at = clock_timestamp() WHERE id = $1", [order.id]);
    await assert.rejects(refreshGuestShippingQuote(pool, order.id, token, randomUUID(), initialCarrier), /access is unavailable/i);
    assert.equal((await admin.query("SELECT shipping_amount::text FROM orders WHERE id = $1", [order.id])).rows[0].shipping_amount, fixed);
  } finally { await pool.end(); }
});

test("shipping migration rollback refuses to remove existing workflow records", async () => {
  const statements = [];
  require("../migrations/20261212110000_prepare_packing_shipping.js").down({
    sql: (sql) => statements.push(sql),
  });
  await admin.query("BEGIN");
  try {
    await assert.rejects(admin.query(statements.join("\n")), /Cannot remove shipping workflow/);
  } finally {
    await admin.query("ROLLBACK");
  }
  assert.ok((await admin.query("SELECT count(*)::int AS count FROM order_packing")).rows[0].count > 0);
});

test("direct packing function requires payment reconciliation", async () => {
  const f = await publishedFixture([5]);
  const pool = appPool();
  try {
    const response = await handleGuestOrderRequest(orderRequest({
      details: guestDetails, items: [{ productId: f.product, quantity: 3 }],
    }, randomUUID()), pool, true);
    const order = await response.json();
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    const reservation = (await admin.query(
      "SELECT id, created_at, expires_at FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0];
    await admin.query(
      "UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1",
      [reservation.id],
    );
    await assert.rejects(tx((client) => client.query(
      "SELECT public.begin_order_packing($1, $2, 120)", [order.id, adminId],
    )), /reservation is not active/i);
    await admin.query("UPDATE inventory_reservations SET created_at = $2, expires_at = $3 WHERE id = $1",
      [reservation.id, reservation.created_at, reservation.expires_at]);
    await admin.query(
      `UPDATE payment_attempts SET status = 'created', amount = 300, provider_order_id = $2 WHERE order_id = $1`,
      [order.id, `provider-${randomUUID()}`],
    );
    await assert.rejects(tx((client) => client.query(
      "SELECT public.begin_order_packing($1, $2, 120)", [order.id, adminId],
    )), /payment requires reconciliation/i);
    await assert.rejects(tx(async (client) => {
      await client.query("UPDATE orders SET status = 'pending_payment', shipping_amount = 0, total_amount = 300 WHERE id = $1", [order.id]);
      await client.query("UPDATE inventory_reservations SET status = 'released', resolved_at = now() WHERE order_id = $1", [order.id]);
      await client.query("INSERT INTO inventory_reservations (order_id, status, expires_at) VALUES ($1, 'active', now() + interval '15 minutes')", [order.id]);
    }), /invalid initial reservation/i);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM order_packing WHERE order_id = $1", [order.id])).rows[0].count, 0);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 3);
  } finally { await pool.end(); }
});

async function paymentFixture(pool, stock = [8], extensionMinutes = 120, tierPrice = null) {
  const f = await publishedFixture(stock);
  if (tierPrice !== null) {
    await admin.query(
      `INSERT INTO bulk_pricing_tiers (product_id, minimum_quantity, maximum_quantity, unit_price)
       VALUES ($1, 3, 5, $2)`, [f.product, tierPrice],
    );
  }
  const token = randomBytes(32).toString("hex");
  const response = await handleGuestOrderRequest(orderRequest({
    details: guestDetails, items: [{ productId: f.product, quantity: 3 }], accessToken: token,
    expectedPrices: { [f.product]: tierPrice ?? "100.00" },
  }, randomUUID()), pool, true);
  const order = await response.json();
  await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
  await startPacking(pool, order.id, { consolidated: true, extensionMinutes }, adminId);
  await recordParcel(pool, order.id, { id: randomUUID(), lengthCm: "20", widthCm: "10", heightCm: "5", grossWeightGrams: "400" }, adminId);
  await finishPacking(pool, order.id);
  const quote = await requestShippingQuote(pool, order.id, randomUUID(), {
    quote: async () => ({ amount: "47.20", chargeableWeightGrams: 400 }),
  });
  return { f, token, order, quote };
}

test("payment rejects changed bulk tiers and product prices before contacting Razorpay", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let providerCalls = 0;
    const provider = {
      createOrder: async (receipt, amount) => {
        providerCalls++;
        return { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
      },
      findOrder: async () => { throw new Error("Unexpected provider lookup."); },
    };
    const tier = (await admin.query(
      `INSERT INTO bulk_pricing_tiers (product_id, minimum_quantity, maximum_quantity, unit_price)
       VALUES ($1, 3, 5, 90.00) RETURNING id`, [f.product],
    )).rows[0];
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /prices have changed/i);
    assert.equal(providerCalls, 0);
    await admin.query("UPDATE bulk_pricing_tiers SET is_active = false WHERE id = $1", [tier.id]);
    await admin.query("UPDATE products SET product_price = 95.00 WHERE id = $1", [f.product]);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /prices have changed/i);
    assert.equal(providerCalls, 0);
    await admin.query("UPDATE products SET product_price = 100.00 WHERE id = $1", [f.product]);
    assert.equal((await initiateRazorpayOrder(pool, order.id, token, provider)).amount, 34720);
    assert.equal(providerCalls, 1);
    const bulk = await paymentFixture(pool, [8], 120, "90.00");
    await acceptGuestShippingQuote(pool, bulk.order.id, bulk.token, bulk.quote.id);
    assert.equal((await initiateRazorpayOrder(pool, bulk.order.id, bulk.token, provider)).amount, 31720);
    assert.equal(providerCalls, 2);
  } finally { await pool.end(); }
});

test("catalog updates wait for payment creation and changed prices are rejected before checkout", async () => {
  const pool = appPool();
  try {
    for (const change of ["price", "tier"]) {
      const { f, token, order, quote } = await paymentFixture(pool);
      await acceptGuestShippingQuote(pool, order.id, token, quote.id);
      let entered;
      let release;
      const started = new Promise((resolve) => { entered = resolve; });
      const proceed = new Promise((resolve) => { release = resolve; });
      const provider = {
        createOrder: async (receipt, amount) => {
          entered();
          await proceed;
          return { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        },
        findOrder: async () => { throw new Error("Unexpected provider lookup."); },
      };
      const initiation = initiateRazorpayOrder(pool, order.id, token, provider)
        .then((value) => ({ value }), (error) => ({ error }));
      await started;
      let updated = false;
      const update = (change === "price"
        ? admin.query("UPDATE products SET product_price = 95.00 WHERE id = $1", [f.product])
        : admin.query(
          "INSERT INTO bulk_pricing_tiers (product_id, minimum_quantity, maximum_quantity, unit_price) VALUES ($1, 3, 5, 90.00)",
          [f.product],
        )).then(() => { updated = true; });
      try {
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.equal(updated, false, `${change} update must wait for the payment pricing lock`);
      } finally {
        release();
      }
      await update;
      const outcome = await initiation;
      assert.match(outcome.error?.message ?? "", /order changed during payment setup/i);
    }
  } finally { await pool.end(); }
});

function razorpayWebhook(eventId, event, payment, secret = "webhook-secret") {
  const body = JSON.stringify({ event, payload: { payment: { entity: payment } } });
  return new Request("https://store.example.test/api/public/checkout/payment/webhook", {
    method: "POST",
    headers: { "x-razorpay-event-id": eventId, "x-razorpay-signature": createHmac("sha256", secret).update(body).digest("hex") },
    body,
  });
}

function refundWebhook(eventId, event, refund, payment, secret = "webhook-secret") {
  const body = JSON.stringify({ event, payload: { refund: { entity: refund }, payment: { entity: payment } } });
  return new Request("https://store.example.test/api/public/checkout/payment/webhook", {
    method: "POST",
    headers: { "x-razorpay-event-id": eventId, "x-razorpay-signature": createHmac("sha256", secret).update(body).digest("hex") },
    body,
  });
}

test("refund events are recorded independently, deduplicated and quarantined without moving stock", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let providerOrder;
    await initiateRazorpayOrder(pool, order.id, token, {
      createOrder: async (receipt, amount) => (providerOrder = {
        id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR",
      }),
      findOrder: async () => providerOrder,
    });
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: providerOrder.id,
      amount: 34720, currency: "INR", captured: false };
    const refund = { id: `rfnd_${randomBytes(8).toString("hex")}`, payment_id: payment.id,
      amount: 1000, currency: "INR", status: "processed" };
    const eventId = `evt_${randomBytes(8).toString("hex")}`;
    const send = (id, type, value) => handleRazorpayWebhook(refundWebhook(id, type, value, payment), pool, "webhook-secret");
    assert.equal((await send(eventId, "refund.processed", refund)).status, 200);
    assert.equal((await send(eventId, "refund.processed", refund)).status, 200);
    assert.equal((await send(eventId, "refund.failed", { ...refund, status: "failed" })).status, 409);
    assert.equal((await send(`evt_${randomBytes(8).toString("hex")}`, "refund.created", { ...refund, status: "pending" })).status, 200);
    assert.equal((await send(`evt_${randomBytes(8).toString("hex")}`, "refund.failed", { ...refund, status: "failed" })).status, 200);
    const rows = (await admin.query(
      `SELECT provider_status, payment_captured, request_matched, details_match, contradicts_history, requires_review
       FROM provider_refund_events WHERE provider_refund_id = $1 ORDER BY created_at, webhook_event_id`, [refund.id],
    )).rows;
    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.payment_captured === false && !row.request_matched && row.details_match && row.requires_review));
    assert.equal(rows.find((row) => row.provider_status === "failed").contradicts_history, true);
    const captured = { ...payment, status: "captured" };
    assert.equal((await handleRazorpayWebhook(
      razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", captured), pool, "webhook-secret",
    )).status, 200);
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status,
              b.quantity_on_hand, b.quantity_reserved
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product],
    )).rows[0];
    assert.deepEqual(state, { status: "manual_payment_review", payment_status: "manual_review",
      quantity_on_hand: 8, quantity_reserved: 3 });
  } finally { await pool.end(); }
});

test("shipping acceptance creates one guarded thirty-minute payment window under concurrency", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool, [8], 1);
    const before = (await admin.query(
      "SELECT expires_at FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0].expires_at;
    await assert.rejects(tx((client) => client.query(
      "SELECT public.begin_payment_reservation_window($1, $2)", [order.id, "0".repeat(64)],
    )), /not eligible/i);
    const results = await Promise.all([
      acceptGuestShippingQuote(pool, order.id, token, quote.id),
      acceptGuestShippingQuote(pool, order.id, token, quote.id),
    ]);
    assert.deepEqual(results.map((result) => result.replayed).sort(), [false, true]);
    const window = (await admin.query(
      `SELECT w.accepted_at, w.expires_at, r.expires_at AS reservation_expires,
              (SELECT count(*)::int FROM payment_reservation_windows WHERE order_id = $1) AS count
       FROM payment_reservation_windows w JOIN inventory_reservations r ON r.id = w.reservation_id
       WHERE w.order_id = $1`, [order.id],
    )).rows[0];
    assert.equal(window.count, 1);
    assert.equal(window.expires_at.getTime() - window.accepted_at.getTime(), 30 * 60 * 1000);
    assert.ok(window.expires_at > before);
    assert.equal(window.reservation_expires.getTime(), window.expires_at.getTime());
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    assert.equal((await admin.query(
      "SELECT expires_at FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0].expires_at.getTime(), window.expires_at.getTime());
    await assert.rejects(tx((client) => client.query(
      "UPDATE inventory_reservations SET expires_at = expires_at + interval '1 minute' WHERE order_id = $1",
      [order.id],
    )), (error) => error.code === "42501");
  } finally { await pool.end(); }
});

test("payment window preserves a longer active reservation", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    const before = (await admin.query(
      "SELECT expires_at FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0].expires_at;
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    const row = (await admin.query(
      `SELECT w.expires_at, r.expires_at AS reservation_expires
       FROM payment_reservation_windows w JOIN inventory_reservations r ON r.id = w.reservation_id
       WHERE w.order_id = $1`, [order.id],
    )).rows[0];
    assert.equal(row.expires_at.getTime(), before.getTime());
    assert.equal(row.reservation_expires.getTime(), before.getTime());
  } finally { await pool.end(); }
});

test("payment window rejects a reservation that expires while waiting for the quote lock", async () => {
  const pool = appPool();
  let blocker;
  let payment;
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await tx(async (client) => {
      const attempt = (await client.query(
        "SELECT id FROM payment_attempts WHERE order_id = $1", [order.id],
      )).rows[0].id;
      await finaliseShippingQuoteInTransaction(client, order.id, attempt, "47.20");
      await client.query("UPDATE order_shipping_quotes SET accepted_at = clock_timestamp() WHERE id = $1", [quote.id]);
    });
    const expiry = (await admin.query(
      `UPDATE inventory_reservations SET expires_at = clock_timestamp() + interval '5 seconds'
       WHERE order_id = $1 RETURNING expires_at`, [order.id],
    )).rows[0].expires_at;
    blocker = await connect();
    payment = await connect(true);
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM order_shipping_quotes WHERE id = $1 FOR UPDATE", [quote.id]);
    await payment.query("BEGIN");
    const pending = settled(payment.query(
      "SELECT public.begin_payment_reservation_window($1, $2)",
      [order.id, createHash("sha256").update(token).digest("hex")],
    ));
    await waitForBlock(payment, blocker);
    assert.equal((await admin.query(
      "SELECT expires_at > clock_timestamp() AS active FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0].active, true);
    await admin.query(
      `SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM (expires_at - clock_timestamp()))) + 0.1)
       FROM inventory_reservations WHERE order_id = $1`, [order.id],
    );
    assert.equal((await admin.query(
      "SELECT expires_at <= clock_timestamp() AS expired FROM inventory_reservations WHERE order_id = $1", [order.id],
    )).rows[0].expired, true);
    await blocker.query("COMMIT");
    const result = await pending;
    assert.match(result.error?.message ?? "", /reservation is not active/i);
    await payment.query("ROLLBACK");
    const state = (await admin.query(
      `SELECT r.expires_at, r.status,
              (SELECT count(*)::int FROM payment_reservation_windows WHERE order_id = $1) AS windows
       FROM inventory_reservations r WHERE r.order_id = $1`, [order.id],
    )).rows[0];
    assert.equal(state.expires_at.getTime(), expiry.getTime());
    assert.equal(state.status, "active");
    assert.equal(state.windows, 0);
  } finally {
    if (blocker) await blocker.end();
    if (payment) await payment.end();
    await pool.end();
  }
});

test("failed payment retries require a current quote and provider reconciliation", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let creates = 0;
    let payments = [];
    const provider = {
      createOrder: async (receipt, amount) => {
        creates++;
        return (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" });
      },
      findOrder: async () => saved,
      orderPayments: async () => payments,
    };
    const initial = await initiateRazorpayOrder(pool, order.id, token, provider);
    const failed = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id,
      status: "failed", amount: initial.amount, currency: "INR" };
    assert.equal((await handleRazorpayWebhook(
      razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.failed", failed), pool, "webhook-secret",
    )).status, 200);
    await admin.query(
      `UPDATE order_shipping_quotes SET quoted_at = now() - interval '2 hours',
       accepted_at = now() - interval '90 minutes', expires_at = now() - interval '1 hour' WHERE id = $1`, [quote.id],
    );
    const view = await readGuestShippingQuote(pool, order.id, token);
    assert.equal(view.quote, null);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /shipping quote/i);
    await admin.query(
      "UPDATE order_shipping_quotes SET expires_at = clock_timestamp() + interval '10 minutes' WHERE id = $1", [quote.id],
    );
    payments = [{ id: failed.id, orderId: saved.id, status: "authorized", amount: initial.amount, currency: "INR" }];
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /pending or requires reconciliation/i);
    payments[0].status = "created";
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /pending or requires reconciliation/i);
    payments[0].status = "captured";
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /pending or requires reconciliation/i);
    payments[0].status = "failed";
    payments[0].amount = 1;
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /pending or requires reconciliation/i);
    payments[0].amount = initial.amount;
    const fetchPayments = provider.orderPayments;
    provider.orderPayments = async () => { throw new Error("provider unavailable"); };
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /provider unavailable/i);
    provider.orderPayments = fetchPayments;
    await admin.query("UPDATE order_shipping_quotes SET amount = 48.20 WHERE id = $1", [quote.id]);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /shipping quote/i);
    await admin.query("UPDATE order_shipping_quotes SET amount = 47.20 WHERE id = $1", [quote.id]);
    await admin.query("UPDATE order_shipping_quotes SET response = jsonb_set(response, '{amount}', '\"99.00\"') WHERE id = $1", [quote.id]);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /shipping quote/i);
    await admin.query("UPDATE order_shipping_quotes SET response = jsonb_set(response, '{amount}', '\"47.20\"') WHERE id = $1", [quote.id]);
    assert.deepEqual(await initiateRazorpayOrder(pool, order.id, token, provider), initial);
    assert.equal(creates, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].count, 1);
    assert.equal((await admin.query("SELECT total_amount::text FROM orders WHERE id = $1", [order.id])).rows[0].total_amount, "347.20");
  } finally { await pool.end(); }
});

test("payment capture succeeds after the original reservation deadline within the payment window", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool, [8], 1);
    const original = (await admin.query(
      `UPDATE inventory_reservations SET expires_at = clock_timestamp() + interval '5 seconds'
       WHERE order_id = $1 RETURNING expires_at`, [order.id],
    )).rows[0].expires_at;
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, original.getTime() - Date.now()) + 100));
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 34720, currency: "INR" };
    assert.equal((await handleRazorpayWebhook(
      razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret",
    )).status, 200);
    const state = (await admin.query(
      `SELECT o.status, r.status AS reservation_status, r.expires_at > clock_timestamp() AS still_in_window
       FROM orders o JOIN inventory_reservations r ON r.order_id = o.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(state, { status: "paid", reservation_status: "confirmed", still_in_window: true });
  } finally { await pool.end(); }
});

test("missed capture webhook is recovered through provider reconciliation", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: paymentId, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /pending or requires reconciliation/i);
    assert.equal((await reconcilePayment(pool, order.id, adminId, provider)).outcome, "captured");
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, r.status AS reservation_status
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.order_id = o.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(state, { status: "paid", payment_status: "captured", reservation_status: "confirmed" });
    const audit = (await admin.query(
      `SELECT r.source, r.admin_user_id, r.outcome, c.source AS check_source, c.admin_user_id AS check_admin
       FROM payment_reconciliation_runs r JOIN payment_reconciliation_checks c
         ON c.payment_attempt_id = r.payment_attempt_id WHERE r.order_id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(audit, { source: "admin", admin_user_id: adminId, outcome: "captured",
      check_source: "admin", check_admin: adminId });
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM payment_webhook_events WHERE payment_attempt_id = (SELECT id FROM payment_attempts WHERE order_id = $1)", [order.id])).rows[0].count, 0);
  } finally { await pool.end(); }
});

test("runtime role cannot forge or alter reconciliation audit outcomes", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    const attemptId = (await admin.query("SELECT id FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].id;
    const runId = randomUUID();
    const claimToken = randomUUID();
    await admin.query(
      "INSERT INTO payment_reconciliation_claims (order_id, token, expires_at) VALUES ($1, $2, clock_timestamp() + interval '1 minute')",
      [order.id, claimToken],
    );
    await admin.query(
      "INSERT INTO payment_reconciliation_runs (id, order_id, payment_attempt_id, source) VALUES ($1, $2, $3, 'system')",
      [runId, order.id, attemptId],
    );
    await tx((c) => c.query(
      "UPDATE payment_attempts SET status = 'captured', captured_at = now(), provider_payment_id = $2 WHERE id = $1",
      [attemptId, `pay_${randomBytes(8).toString("hex")}`],
    ));
    await assert.rejects(tx((c) => c.query("SELECT secret FROM payment_reconciliation_audit_key")),
      (error) => error.code === "42501");
    await assert.rejects(tx((c) => c.query(
      "UPDATE payment_reconciliation_audit_key SET secret = decode($1, 'hex')", [randomBytes(32).toString("hex")],
    )), (error) => error.code === "42501");
    await assert.rejects(tx((c) => c.query(
      "INSERT INTO payment_reconciliation_checks (order_id, payment_attempt_id, source, outcome) VALUES ($1, $2, 'system', 'captured')",
      [order.id, attemptId],
    )), (error) => error.code === "42501");
    await assert.rejects(tx((c) => c.query(
      "UPDATE payment_reconciliation_checks SET outcome = 'captured' WHERE order_id = $1", [order.id],
    )), (error) => error.code === "42501");
    await assert.rejects(tx((c) => c.query(
      "INSERT INTO payment_reconciliation_runs (order_id, payment_attempt_id, source, outcome, finished_at) VALUES ($1, $2, 'system', 'captured', now())",
      [order.id, attemptId],
    )), (error) => error.code === "42501");
    await assert.rejects(tx((c) => c.query(
      "UPDATE payment_reconciliation_runs SET outcome = 'captured', finished_at = now() WHERE id = $1", [runId],
    )), (error) => error.code === "42501");
    const payload = JSON.stringify({ operation: "finish", runId, orderId: order.id, token: claimToken,
      outcome: "captured", checked: "captured", orderStatus: "paid", paymentStatuses: ["captured"],
      providerOrderId: saved.id });
    const forgedSignature = createHmac("sha256", randomBytes(32)).update(payload).digest("hex");
    await assert.rejects(tx((c) => c.query(
      "SELECT public.record_payment_reconciliation_audit($1, $2)", [payload, forgedSignature],
    )), /Invalid payment reconciliation audit attestation/);
    const signature = createHmac("sha256", Buffer.from(auditKey, "hex")).update(payload).digest("hex");
    const tampered = JSON.stringify({ ...JSON.parse(payload), providerOrderId: "order_Tampered" });
    await assert.rejects(tx((c) => c.query(
      "SELECT public.record_payment_reconciliation_audit($1, $2)", [tampered, signature],
    )), /Invalid payment reconciliation audit attestation/);
    const rows = (await admin.query(
      `SELECT r.outcome, (SELECT count(*)::int FROM payment_reconciliation_checks c WHERE c.order_id = r.order_id) AS checks
       FROM payment_reconciliation_runs r WHERE r.id = $1`, [runId],
    )).rows[0];
    assert.deepEqual(rows, { outcome: "started", checks: 0 });
  } finally { await pool.end(); }
});

test("reconciliation fails closed when the audit key is missing or mismatched", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let lookups = 0;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { lookups++; return saved; },
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    delete process.env.PAYMENT_RECONCILIATION_AUDIT_KEY;
    await assert.rejects(reconcilePayment(pool, order.id, adminId, provider), /audit key is not configured/i);
    process.env.PAYMENT_RECONCILIATION_AUDIT_KEY = randomBytes(32).toString("hex");
    await assert.rejects(reconcilePayment(pool, order.id, adminId, provider), /invalid payment reconciliation audit attestation/i);
    assert.equal(lookups, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM payment_reconciliation_runs WHERE order_id = $1", [order.id])).rows[0].n, 0);
    process.env.PAYMENT_RECONCILIATION_AUDIT_KEY = auditKey;
    assert.equal((await reconcilePayment(pool, order.id, adminId, provider)).outcome, "unresolved");
    assert.equal(lookups, 1);
  } finally {
    process.env.PAYMENT_RECONCILIATION_AUDIT_KEY = auditKey;
    await pool.end();
  }
});

async function agePaymentInitiation(orderId) {
  await admin.query(
    `UPDATE razorpay_order_initiations SET created_at = clock_timestamp() - interval '10 minutes'
     WHERE payment_attempt_id = (SELECT id FROM payment_attempts WHERE order_id = $1)`, [orderId],
  );
}

test("automated reconciliation recovers a missed capture and audits the system source", async () => {
  const pool = appPool(1);
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => ({ ...saved, status: "paid" }),
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    assert.deepEqual(await runPaymentReconciliationBatch(pool, provider), { processed: 0, failed: 0 });
    await agePaymentInitiation(order.id);
    assert.deepEqual(await runPaymentReconciliationBatch(pool, provider), { processed: 1, failed: 0 });
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, r.status AS reservation_status,
              c.source, c.admin_user_id, a.outcome, a.provider_order_status, a.provider_payment_statuses, h.transition_source
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.order_id = o.id
       JOIN payment_reconciliation_checks c ON c.payment_attempt_id = p.id
       JOIN payment_reconciliation_runs a ON a.payment_attempt_id = p.id
       JOIN order_status_history h ON h.order_id = o.id AND h.new_status = 'paid'
       WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(state, { status: "paid", payment_status: "captured", reservation_status: "confirmed",
      source: "system", admin_user_id: null, outcome: "captured", provider_order_status: "paid",
      provider_payment_statuses: ["captured"], transition_source: "system" });
    assert.deepEqual(await runPaymentReconciliationBatch(pool, provider), { processed: 0, failed: 0 });
  } finally { await pool.end(); }
});

test("automated reconciliation recovers a lost order-creation response by receipt", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let found = false;
    let creates = 0;
    const provider = {
      createOrder: async (receipt, amount) => {
        creates++;
        saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        throw new Error("lost response");
      },
      findOrder: async () => found ? saved : null,
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /lost response/i);
    await agePaymentInitiation(order.id);
    assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "unresolved");
    found = true;
    await admin.query("UPDATE payment_reconciliation_runs SET started_at = clock_timestamp() - interval '10 minutes' WHERE order_id = $1", [order.id]);
    assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "captured");
    const row = (await admin.query(
      "SELECT provider_order_id, status FROM payment_attempts WHERE order_id = $1", [order.id],
    )).rows[0];
    assert.deepEqual(row, { provider_order_id: saved.id, status: "captured" });
    assert.equal(creates, 1);
  } finally { await pool.end(); }
});

test("an interrupted reconciliation is audited and retried only after its backoff", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    await admin.query(
      `INSERT INTO payment_reconciliation_runs (order_id, payment_attempt_id, source)
       SELECT order_id, id, 'system' FROM payment_attempts WHERE order_id = $1`, [order.id],
    );
    assert.equal(await reconcilePaymentAutomatically(pool, order.id, provider), null);
    await admin.query("UPDATE payment_reconciliation_runs SET started_at = clock_timestamp() - interval '6 minutes' WHERE order_id = $1", [order.id]);
    await admin.query(
      `INSERT INTO payment_reconciliation_claims (order_id, token, expires_at)
       VALUES ($1, $2, clock_timestamp() - interval '1 minute')`, [order.id, randomUUID()],
    );
    assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "unresolved");
    assert.deepEqual((await admin.query(
      "SELECT outcome FROM payment_reconciliation_runs WHERE order_id = $1 ORDER BY started_at", [order.id],
    )).rows.map((row) => row.outcome), ["started", "unresolved"]);
    assert.equal((await admin.query(
      "SELECT count(*)::int AS n FROM payment_reconciliation_claims WHERE order_id = $1", [order.id],
    )).rows[0].n, 0);
  } finally { await pool.end(); }
});

test("automated reconciliation bounds failures and unresolved checks without releasing stock", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let available = false;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { if (!available) throw new Error("mock outage"); return saved; },
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    await assert.rejects(reconcilePaymentAutomatically(pool, order.id, provider), /mock outage/);
    assert.equal(await reconcilePaymentAutomatically(pool, order.id, provider), null);
    available = true;
    for (let n = 1; n < 6; n++) {
      await admin.query(
        `UPDATE payment_reconciliation_runs SET started_at = clock_timestamp() - interval '2 hours'
         WHERE order_id = $1`, [order.id],
      );
      assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "unresolved");
    }
    await admin.query(
      `UPDATE payment_reconciliation_runs SET started_at = clock_timestamp() - interval '2 hours'
       WHERE order_id = $1`, [order.id],
    );
    assert.equal(await reconcilePaymentAutomatically(pool, order.id, provider), null);
    const rows = (await admin.query(
      "SELECT outcome FROM payment_reconciliation_runs WHERE order_id = $1 ORDER BY outcome", [order.id],
    )).rows.map((row) => row.outcome);
    assert.deepEqual(rows, ["failed", "unresolved", "unresolved", "unresolved", "unresolved", "unresolved"]);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 3);
    const reservation = (await admin.query("SELECT id FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].id;
    await admin.query(
      `UPDATE inventory_reservations SET created_at = clock_timestamp() - interval '3 hours',
       expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1`, [reservation],
    );
    await assert.rejects(expireOrderReservation(pool, order.id, reservation), /reconciled/i);
    assert.equal((await admin.query("SELECT captured_at FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].captured_at, null);
  } finally { await pool.end(); }
});

test("automated reconciliation escalates mismatched captures and preserves stock", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 1, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "unresolved");
    assert.equal((await admin.query("SELECT outcome FROM payment_reconciliation_runs WHERE order_id = $1", [order.id])).rows[0].outcome, "conflict");
    await admin.query("UPDATE payment_reconciliation_runs SET started_at = clock_timestamp() - interval '2 hours' WHERE order_id = $1", [order.id]);
    assert.equal(await reconcilePaymentAutomatically(pool, order.id, provider), null);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 3);
    assert.equal((await admin.query("SELECT paid_at FROM orders WHERE id = $1", [order.id])).rows[0].paid_at, null);
  } finally { await pool.end(); }
});

test("automated reconciliation escalates a capture alongside another pending payment", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let pending = true;
    const capturedId = `pay_${randomBytes(8).toString("hex")}`;
    const authorizedId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [
        { id: capturedId, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" },
        ...(pending ? [{ id: authorizedId, orderId: saved.id, amount: 34720, currency: "INR", status: "authorized" }] : []),
      ],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "unresolved");
    const state = (await admin.query(
      `SELECT o.paid_at, r.outcome, b.quantity_reserved
       FROM orders o JOIN payment_reconciliation_runs r ON r.order_id = o.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product],
    )).rows[0];
    assert.deepEqual(state, { paid_at: null, outcome: "conflict", quantity_reserved: 3 });
    const escalated = () => tx(async (client) => (await client.query(
      `SELECT ${PAYMENT_RECONCILIATION_ESCALATED_SQL} AS escalated FROM payment_attempts p WHERE p.order_id = $1`,
      [order.id],
    )).rows[0].escalated);
    assert.equal(await escalated(), true);
    const payment = { id: capturedId, order_id: saved.id, amount: 34720, currency: "INR", status: "captured" };
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret")).status, 200);
    assert.equal(await escalated(), true);
    pending = false;
    assert.equal((await reconcilePayment(pool, order.id, adminId, provider)).outcome, "captured");
    assert.equal(await escalated(), false);
  } finally { await pool.end(); }
});

test("automated late capture goes to existing manual stock review", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    await admin.query(
      `UPDATE inventory_reservations SET created_at = clock_timestamp() - interval '3 hours',
       expires_at = clock_timestamp() - interval '1 minute' WHERE order_id = $1`, [order.id],
    );
    assert.equal((await reconcilePaymentAutomatically(pool, order.id, provider)).outcome, "captured");
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, b.quantity_reserved, m.status AS review_status
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN manual_payment_reviews m ON m.payment_attempt_id = p.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product],
    )).rows[0];
    assert.deepEqual(state, { status: "manual_payment_review", payment_status: "manual_review", quantity_reserved: 3, review_status: "pending" });
  } finally { await pool.end(); }
});

test("automated, admin and webhook reconciliation cannot process the same payment concurrently", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let startLookup;
    let finishLookup;
    const started = new Promise((resolve) => { startLookup = resolve; });
    const gate = new Promise((resolve) => { finishLookup = resolve; });
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { startLookup(); await gate; return saved; },
      orderPayments: async () => [{ id: paymentId, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    const automatic = reconcilePaymentAutomatically(pool, order.id, provider);
    await started;
    try {
      assert.equal(await reconcilePaymentAutomatically(pool, order.id, provider), null);
      await assert.rejects(reconcilePayment(pool, order.id, adminId, provider), /already in progress/i);
      const payment = { id: paymentId, order_id: saved.id, amount: 34720, currency: "INR", status: "captured" };
      const webhook = razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment);
      const body = await webhook.clone().text();
      const replay = () => new Request(webhook.url, { method: "POST", headers: webhook.headers, body });
      assert.equal((await handleRazorpayWebhook(webhook, pool, "webhook-secret")).status, 200);
      assert.equal((await handleRazorpayWebhook(replay(), pool, "webhook-secret")).status, 200);
    } finally { finishLookup(); }
    assert.equal((await automatic).outcome, "captured");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [order.id])).rows[0].n, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM payment_reconciliation_runs WHERE order_id = $1", [order.id])).rows[0].n, 1);
  } finally { await pool.end(); }
});

test("provider lookup runs without holding a database transaction or pool connection", async () => {
  const backing = appPool(1);
  let connectionPid;
  const pool = {
    connect: async () => {
      const client = await backing.connect();
      connectionPid = client.processID;
      return client;
    },
  };
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let startLookup;
    let finishLookup;
    const started = new Promise((resolve) => { startLookup = resolve; });
    const gate = new Promise((resolve) => { finishLookup = resolve; });
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { startLookup(); await gate; return saved; },
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    const pending = settled(reconcilePaymentAutomatically(pool, order.id, provider));
    await started;
    try {
      const state = (await admin.query(
        "SELECT state, xact_start FROM pg_stat_activity WHERE pid = $1", [connectionPid],
      )).rows[0];
      assert.deepEqual(state, { state: "idle", xact_start: null });
      const client = await pool.connect();
      try { assert.equal((await client.query("SELECT 1 AS n")).rows[0].n, 1); }
      finally { client.release(); }
    } finally { finishLookup(); }
    assert.equal((await pending).value.outcome, "unresolved");
  } finally { await backing.end(); }
});

test("expired reconciliation claims recover and stale provider responses cannot overwrite newer results", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let startLookup;
    let finishLookup;
    const started = new Promise((resolve) => { startLookup = resolve; });
    const gate = new Promise((resolve) => { finishLookup = resolve; });
    const oldPaymentId = `pay_${randomBytes(8).toString("hex")}`;
    const newPaymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { startLookup(); await gate; return saved; },
      orderPayments: async () => [{ id: oldPaymentId, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    const pending = settled(reconcilePaymentAutomatically(pool, order.id, provider));
    await started;
    try {
      const claim = (await admin.query(
        `SELECT expires_at > clock_timestamp() AS active,
                expires_at <= clock_timestamp() + interval '60 seconds' AS bounded
         FROM payment_reconciliation_claims WHERE order_id = $1`, [order.id],
      )).rows[0];
      assert.deepEqual(claim, { active: true, bounded: true });
      await admin.query(
        "UPDATE payment_reconciliation_claims SET expires_at = clock_timestamp() - interval '1 second' WHERE order_id = $1",
        [order.id],
      );
      const newer = {
        findOrder: async () => saved,
        orderPayments: async () => [{ id: newPaymentId, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
      };
      assert.equal((await reconcilePayment(pool, order.id, adminId, newer)).outcome, "captured");
    } finally { finishLookup(); }
    assert.match((await pending).error?.message ?? "", /lease expired/i);
    const row = (await admin.query(
      `SELECT o.status, p.provider_payment_id,
              (SELECT count(*)::int FROM payment_reconciliation_runs WHERE order_id = o.id AND outcome = 'started') AS stale,
              (SELECT count(*)::int FROM payment_reconciliation_runs WHERE order_id = o.id AND outcome = 'captured') AS captured
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(row, { status: "paid", provider_payment_id: newPaymentId, stale: 1, captured: 1 });
  } finally { await pool.end(); }
});

test("a stale reconciliation failure cannot release a replacement claim", async () => {
  const pool = appPool();
  let releaseOld;
  let releaseNew;
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let oldStarted;
    let newStarted;
    const oldReady = new Promise((resolve) => { oldStarted = resolve; });
    const newReady = new Promise((resolve) => { newStarted = resolve; });
    const oldGate = new Promise((resolve) => { releaseOld = resolve; });
    const newGate = new Promise((resolve) => { releaseNew = resolve; });
    const oldProvider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { oldStarted(); await oldGate; throw new Error("provider unavailable"); },
      orderPayments: async () => [],
    };
    const newProvider = {
      findOrder: async () => { newStarted(); await newGate; return saved; },
      orderPayments: async () => [],
    };
    await initiateRazorpayOrder(pool, order.id, token, oldProvider);
    await agePaymentInitiation(order.id);
    const oldCheck = settled(reconcilePaymentAutomatically(pool, order.id, oldProvider));
    await oldReady;
    await admin.query(
      "UPDATE payment_reconciliation_claims SET expires_at = clock_timestamp() - interval '1 second' WHERE order_id = $1",
      [order.id],
    );
    const newCheck = settled(reconcilePayment(pool, order.id, adminId, newProvider));
    await newReady;
    const claim = (await admin.query("SELECT token FROM payment_reconciliation_claims WHERE order_id = $1", [order.id])).rows[0].token;
    releaseOld();
    assert.match((await oldCheck).error?.message ?? "", /provider unavailable/i);
    assert.equal((await admin.query("SELECT token FROM payment_reconciliation_claims WHERE order_id = $1", [order.id])).rows[0].token, claim);
    releaseNew();
    assert.equal((await newCheck).value.outcome, "unresolved");
  } finally {
    if (releaseOld) releaseOld();
    if (releaseNew) releaseNew();
    await pool.end();
  }
});

test("reconciliation rolls back if its claim expires while waiting for the order lock", async () => {
  const backing = appPool(1);
  let connectionPid;
  const pool = {
    connect: async () => {
      const client = await backing.connect();
      connectionPid = client.processID;
      return client;
    },
  };
  let blocker;
  let finishLookup;
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let startLookup;
    const started = new Promise((resolve) => { startLookup = resolve; });
    const gate = new Promise((resolve) => { finishLookup = resolve; });
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { startLookup(); await gate; return saved; },
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    const pending = settled(reconcilePaymentAutomatically(pool, order.id, provider));
    await started;
    blocker = await connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE", [order.id]);
    await admin.query(
      "UPDATE payment_reconciliation_claims SET expires_at = clock_timestamp() + interval '5 seconds' WHERE order_id = $1",
      [order.id],
    );
    finishLookup();
    await waitForBlock({ processID: connectionPid }, blocker);
    await admin.query(
      `SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM (expires_at - clock_timestamp()))) + 0.1)
       FROM payment_reconciliation_claims WHERE order_id = $1`, [order.id],
    );
    await blocker.query("COMMIT");
    assert.match((await pending).error?.message ?? "", /lease expired/i);
    const row = (await admin.query(
      `SELECT o.paid_at, p.captured_at, r.outcome
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN payment_reconciliation_runs r ON r.payment_attempt_id = p.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(row, { paid_at: null, captured_at: null, outcome: "started" });
  } finally {
    if (finishLookup) finishLookup();
    if (blocker) await blocker.end();
    await backing.end();
  }
});

test("lost provider creation response recovers the original order and checks its payments", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool, [8], 1);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let creates = 0;
    let checks = 0;
    let lookupAvailable = false;
    const provider = {
      createOrder: async (receipt, amount) => {
        creates++;
        saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        throw new Error("lost response");
      },
      findOrder: async () => lookupAvailable ? saved : null,
      orderPayments: async () => { checks++; return []; },
    };
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /lost response/i);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /temporarily unavailable/i);
    assert.equal(creates, 1);
    lookupAvailable = true;
    const result = await initiateRazorpayOrder(pool, order.id, token, provider);
    assert.deepEqual(result, { providerOrderId: saved.id, amount: 34720 });
    assert.equal(creates, 1);
    assert.equal(checks, 1);
    assert.equal((await admin.query("SELECT provider_order_id FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].provider_order_id, saved.id);
  } finally { await pool.end(); }
});

test("Razorpay initiation and captured webhook are idempotent and use server totals", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    let calls = 0;
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => {
        calls++;
        saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        return saved;
      },
      findOrder: async () => saved ?? null,
      orderPayments: async () => [],
    };
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /accept a current shipping quote/i);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    const request = new Request("https://store.example.test/api/public/checkout/payment", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "initiate", orderId: order.id, amount: 1 }),
    });
    const response = await handleRazorpayGuestRequest(request, pool, true, "key_test", "key-secret", provider);
    assert.equal(response.status, 200);
    const initiated = await response.json();
    assert.equal(initiated.amount, 34720);
    assert.equal((await initiateRazorpayOrder(pool, order.id, token, provider)).providerOrderId, saved.id);
    assert.equal(calls, 1);
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const signature = createHmac("sha256", "key-secret").update(`${saved.id}|${paymentId}`).digest("hex");
    const verify = new Request("https://store.example.test/api/public/checkout/payment", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "verify", orderId: order.id, providerOrderId: saved.id, paymentId, signature }),
    });
    assert.equal((await handleRazorpayGuestRequest(verify, pool, true, "key_test", "key-secret", provider)).status, 200);
    const beforeCapture = (await admin.query("SELECT status, paid_at FROM orders WHERE id = $1", [order.id])).rows[0];
    assert.deepEqual(beforeCapture, { status: "pending_payment", paid_at: null });
    const payment = { id: paymentId, order_id: saved.id, status: "captured", amount: 34720, currency: "INR" };
    const failed = { ...payment, id: `pay_${randomBytes(8).toString("hex")}`, status: "failed" };
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.failed", failed), pool, "webhook-secret")).status, 200);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 3);
    const eventId = `evt_${randomBytes(8).toString("hex")}`;
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(eventId, "payment.captured", payment), pool, "webhook-secret")).status, 200);
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(eventId, "payment.captured", payment), pool, "webhook-secret")).status, 200);
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.failed", { ...payment, status: "failed" }), pool, "webhook-secret")).status, 200);
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, r.status AS reservation_status, b.quantity_on_hand, b.quantity_reserved
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.order_id = o.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product],
    )).rows[0];
    assert.deepEqual(state, { status: "paid", payment_status: "captured", reservation_status: "confirmed",
      quantity_on_hand: 5, quantity_reserved: 0 });
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [order.id])).rows[0].count, 1);
    const badId = `evt_${randomBytes(8).toString("hex")}`;
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(badId, "payment.captured", { ...payment, amount: 1 }), pool, "webhook-secret")).status, 200);
    assert.equal((await admin.query("SELECT processing_status FROM payment_webhook_events WHERE provider_event_id = $1", [badId])).rows[0].processing_status, "rejected");
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(badId, "payment.captured", payment), pool, "webhook-secret")).status, 409);
  } finally { await pool.end(); }
});

test("uncertain provider initiation retains stock and late capture goes to manual review", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let calls = 0;
    let providerOrder;
    const provider = {
      createOrder: async (receipt, amount) => {
        calls++;
        providerOrder = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        throw new Error("simulated lost provider response");
      },
      findOrder: async () => providerOrder,
      orderPayments: async () => [],
    };
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /simulated/);
    const reservation = (await admin.query("SELECT id FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].id;
    await admin.query("UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1", [reservation]);
    await assert.rejects(expireOrderReservation(pool, order.id, reservation), /reconciled/i);
    assert.equal(calls, 1);
    // Reconciliation discovers the existing provider order; expiry prevents opening checkout.
    // Its identifier is still persisted so a delayed capture can be reconciled.
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /order changed during payment setup/i);
    assert.equal((await admin.query("SELECT provider_order_id FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].provider_order_id, providerOrder.id);
    assert.equal(calls, 1);
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: providerOrder.id, status: "captured", amount: 34720, currency: "INR" };
    const [webhook, expiry] = await Promise.all([
      handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret"),
      expireOrderReservation(pool, order.id, reservation).then((value) => ({ value }), (error) => ({ error })),
    ]);
    assert.equal(webhook.status, 200);
    if (expiry.error) assert.match(expiry.error.message, /reconciled/i);
    else assert.equal(expiry.value.released, false);
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, b.quantity_on_hand, b.quantity_reserved
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product],
    )).rows[0];
    assert.deepEqual(state, { status: "manual_payment_review", payment_status: "manual_review", quantity_on_hand: 8, quantity_reserved: 3 });
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM manual_payment_reviews WHERE order_id = $1", [order.id])).rows[0].count, 1);
    const reviewId = (await admin.query("SELECT id FROM manual_payment_reviews WHERE order_id = $1", [order.id])).rows[0].id;
    await assert.rejects(tx((client) => decidePaymentReview(client, order.id, {
      action: "payment.review", reviewId, decision: "fulfil", note: "Review capture",
    }, adminId)), /reservation must be reconciled/i);
    await assert.rejects(tx((client) => releaseOrderStock(client, order.id, adminId, "test")), /reconciled/i);
  } finally { await pool.end(); }
});

test("concurrent payment initiation never issues duplicate provider orders", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let started;
    let complete;
    const startedPromise = new Promise((resolve) => { started = resolve; });
    const completePromise = new Promise((resolve) => { complete = resolve; });
    let calls = 0;
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => {
        calls++;
        started();
        await completePromise;
        saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        return saved;
      },
      findOrder: async () => saved ?? null,
      orderPayments: async () => [],
    };
    const first = initiateRazorpayOrder(pool, order.id, token, provider);
    await startedPromise;
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /temporarily unavailable/i);
    complete();
    assert.equal((await first).providerOrderId, saved.id);
    assert.equal((await initiateRazorpayOrder(pool, order.id, token, provider)).providerOrderId, saved.id);
    assert.equal(calls, 1);
  } finally { await pool.end(); }
});

test("late capture does not move an already cancelled order backwards", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => {
        saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        return saved;
      },
      findOrder: async () => saved,
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await admin.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [order.id]);
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 34720, currency: "INR" };
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret")).status, 200);
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.deepEqual(state, { status: "cancelled", payment_status: "manual_review" });
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM manual_payment_reviews WHERE order_id = $1", [order.id])).rows[0].count, 1);
  } finally { await pool.end(); }
});

test("separate confirmation capability survives payment but cannot authorize checkout", async () => {
  const pool = appPool();
  try {
    const { token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    const readToken = confirmationToken(token);
    const row = (await admin.query("SELECT token_hash FROM guest_payment_confirmation_access WHERE order_id = $1", [order.id])).rows[0];
    assert.equal(row.token_hash, createHash("sha256").update(readToken).digest("hex"));
    assert.notEqual(row.token_hash, readToken);
    await assert.rejects(readPaymentConfirmation(pool, token), /access is unavailable/i);
    await assert.rejects(readPaymentConfirmation(pool, randomBytes(32).toString("hex")), /access is unavailable/i);
    await assert.rejects(initiateRazorpayOrder(pool, order.id, readToken, provider), /access is unavailable/i);
    const other = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, other.order.id, other.token, other.quote.id);
    await initiateRazorpayOrder(pool, other.order.id, other.token, {
      createOrder: async (receipt, amount) => ({ id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { throw new Error("Unexpected provider lookup."); },
    });
    const otherConfirmation = await readPaymentConfirmation(pool, confirmationToken(other.token));
    assert.equal(otherConfirmation.orderNumber, other.order.orderNumber);
    assert.notEqual(otherConfirmation.orderNumber, order.orderNumber);
    assert.equal((await readPaymentConfirmation(pool, readToken)).orderNumber, order.orderNumber);
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 34720, currency: "INR" };
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret")).status, 200);
    assert.ok((await admin.query("SELECT revoked_at FROM guest_order_access WHERE order_id = $1", [order.id])).rows[0].revoked_at);
    const result = await readPaymentConfirmation(pool, readToken);
    assert.equal(result.orderNumber, order.orderNumber);
    assert.equal(result.status, "paid");
    assert.equal(result.paymentStatus, "captured");
    assert.equal(result.total, "347.20");
    assert.equal(result.paid, true);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].quantity, 3);
    assert.equal(result.items[0].unitPrice, "100.00");
    assert.equal(result.items[0].lineTotal, "300.00");
    assert.deepEqual(Object.keys(result.items[0]).sort(), ["lineTotal", "name", "quantity", "unitPrice"]);
    const request = new Request("https://store.example.test/api/public/checkout/payment/confirmation", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${readToken}` },
      body: JSON.stringify({}),
    });
    const response = await handlePaymentConfirmation(request, pool, true);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), result);
    await admin.query("UPDATE guest_payment_confirmation_access SET created_at = now() - interval '32 days', expires_at = now() - interval '1 day' WHERE order_id = $1", [order.id]);
    await assert.rejects(readPaymentConfirmation(pool, readToken), /access is unavailable/i);
  } finally { await pool.end(); }
});

test("admin provider checks reconcile capture once under concurrent webhooks", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: paymentId, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    const payment = { id: paymentId, order_id: saved.id, status: "captured", amount: 34720, currency: "INR" };
    const [first, second, webhook] = await Promise.all([
      settled(reconcilePayment(pool, order.id, adminId, provider)),
      settled(reconcilePayment(pool, order.id, adminId, provider)),
      handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret"),
    ]);
    const checks = [first, second];
    assert.ok(checks.some((result) => result.value?.outcome === "captured"));
    for (const result of checks) {
      if (result.error) assert.match(result.error.message, /already in progress/i);
      else assert.equal(result.value.outcome, "captured");
    }
    assert.equal(webhook.status, 200);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [order.id])).rows[0].count, 1);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM order_status_history WHERE order_id = $1 AND new_status = 'paid'", [order.id])).rows[0].count, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM payment_reconciliation_checks WHERE order_id = $1", [order.id])).rows[0].count,
      checks.filter((result) => result.value).length);
  } finally { await pool.end(); }
});

test("uncertain, failed and mismatched provider results preserve stock and cannot release", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    let payments = [];
    const provider = {
      createOrder: async (receipt, amount) => {
        saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" };
        throw new Error("lost response");
      },
      findOrder: async () => saved,
      orderPayments: async () => payments,
    };
    await assert.rejects(initiateRazorpayOrder(pool, order.id, token, provider), /lost response/i);
    assert.equal((await reconcilePayment(pool, order.id, adminId, provider)).outcome, "unresolved");
    payments = [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 34720, currency: "INR", status: "failed" }];
    assert.equal((await reconcilePayment(pool, order.id, adminId, provider)).outcome, "unresolved");
    payments = [{ ...payments[0], amount: 1, status: "captured" }];
    assert.equal((await reconcilePayment(pool, order.id, adminId, provider)).outcome, "unresolved");
    await assert.rejects(tx((client) => releaseOrderStock(client, order.id, adminId, "test")), /reconciled/i);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 3);
    assert.equal((await admin.query("SELECT provider_order_id FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].provider_order_id, saved.id);
  } finally { await pool.end(); }
});

test("reconciliation racing expiry retains stock for a late verified capture", async () => {
  const pool = appPool();
  try {
    const { f, token, order, quote } = await paymentFixture(pool);
    await acceptGuestShippingQuote(pool, order.id, token, quote.id);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 34720, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    const reservation = (await admin.query("SELECT id FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].id;
    await admin.query("UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1", [reservation]);
    const [review, expiry] = await Promise.all([
      reconcilePayment(pool, order.id, adminId, provider),
      expireOrderReservation(pool, order.id, reservation).then((value) => ({ value }), (error) => ({ error })),
    ]);
    assert.equal(review.outcome, "captured");
    if (expiry.error) assert.match(expiry.error.message, /reconciled/i);
    else assert.equal(expiry.value.released, false);
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, b.quantity_reserved
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product],
    )).rows[0];
    assert.deepEqual(state, { status: "manual_payment_review", payment_status: "manual_review", quantity_reserved: 3 });
  } finally { await pool.end(); }
});

async function lateStockFixture(pool, stock, release) {
  const fixture = await paymentFixture(pool, stock);
  const { order, token, quote } = fixture;
  await acceptGuestShippingQuote(pool, order.id, token, quote.id);
  let saved;
  const provider = {
    createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
    findOrder: async () => saved,
  };
  await initiateRazorpayOrder(pool, order.id, token, provider);
  const reservation = (await admin.query("SELECT id FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].id;
  await admin.query("UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1", [reservation]);
  if (release) {
    await admin.query(
      `UPDATE inventory_balances b SET quantity_reserved = b.quantity_reserved - x.quantity
       FROM (SELECT location_id, product_id, SUM(quantity)::integer AS quantity
             FROM inventory_reservation_items WHERE reservation_id = $1 GROUP BY location_id, product_id) x
       WHERE b.location_id = x.location_id AND b.product_id = x.product_id`, [reservation]);
    await admin.query("UPDATE inventory_reservations SET status = 'expired', resolved_at = now() WHERE id = $1", [reservation]);
  }
  const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 34720, currency: "INR" };
  assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret")).status, 200);
  return { ...fixture, reservation };
}

test("late capture consumes protected expired stock once without extending it", async () => {
  const pool = appPool();
  try {
    const { f, order, reservation } = await lateStockFixture(pool, [8], false);
    await assert.rejects(reconcilePaidOrderStock(pool, order.id, adminId, false, true), /confirm physical/i);
    const originalExpiry = (await admin.query("SELECT expires_at FROM inventory_reservations WHERE id = $1", [reservation])).rows[0].expires_at.getTime();
    const result = await Promise.all([
      reconcilePaidOrderStock(pool, order.id, adminId, true, true),
      reconcilePaidOrderStock(pool, order.id, adminId, true, true),
    ]);
    assert.deepEqual(result.map((entry) => entry.replayed).sort(), [false, true]);
    const state = (await admin.query(
      `SELECT o.status, p.status AS payment_status, r.status AS reservation_status, r.expires_at,
              b.quantity_on_hand, b.quantity_reserved
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.order_id = o.id
       JOIN inventory_balances b ON b.product_id = $2 WHERE o.id = $1`, [order.id, f.product])).rows[0];
    assert.equal(state.status, "paid");
    assert.equal(state.payment_status, "captured");
    assert.equal(state.reservation_status, "confirmed");
    assert.equal(state.expires_at.getTime(), originalExpiry);
    assert.equal(state.quantity_on_hand, 5);
    assert.equal(state.quantity_reserved, 0);
    await tx((client) => changeOrderStatus(client, {
      orderId: order.id, status: "processing", expectedStatus: "paid", reason: "Ready", adminUserId: adminId,
    }));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [order.id])).rows[0].n, 1);
  } finally { await pool.end(); }
});

test("released late capture allocates split active stock and fulfilment does not deduct twice", async () => {
  const pool = appPool();
  try {
    const { f, order } = await lateStockFixture(pool, [1, 4], true);
    assert.equal((await reconcilePaidOrderStock(pool, order.id, adminId, true, true)).outcome, "reconciled");
    const lines = (await admin.query(
      `SELECT location_id, quantity_delta FROM inventory_movements
       WHERE order_id = $1 AND movement_type = 'order_deduction' ORDER BY location_id`, [order.id])).rows;
    assert.equal(lines.length, 2);
    assert.equal(lines.reduce((sum, line) => sum - line.quantity_delta, 0), 3);
    assert.equal((await admin.query("SELECT status FROM order_packing WHERE order_id = $1", [order.id])).rows[0].status, "ready");
    await tx((client) => changeOrderStatus(client, {
      orderId: order.id, status: "processing", expectedStatus: "paid", reason: "Ready", adminUserId: adminId,
    }));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [order.id])).rows[0].n, 2);
    assert.equal((await admin.query("SELECT SUM(quantity_on_hand)::int AS n FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].n, 2);
    await tx((client) => changeOrderStatus(client, {
      orderId: order.id, status: "cancelled", expectedStatus: "processing", reason: "Customer requested cancellation", adminUserId: adminId,
    }));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE order_id = $1 AND movement_type = 'return'", [order.id])).rows[0].n, 2);
    assert.equal((await admin.query("SELECT SUM(quantity_on_hand)::int AS n FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].n, 5);
    assert.equal((await tx((client) => releaseOrderStock(client, order.id, adminId, "Repeated cancellation"))).returned, 0);
  } finally { await pool.end(); }
});

test("released late capture with insufficient stock stays in manual review", async () => {
  const pool = appPool();
  try {
    const { f, order } = await lateStockFixture(pool, [1, 4], true);
    await admin.query("UPDATE inventory_balances SET quantity_on_hand = 0 WHERE product_id = $1", [f.product]);
    const result = await reconcilePaidOrderStock(pool, order.id, adminId, true, true);
    assert.equal(result.outcome, "manual_resolution");
    assert.match(result.reason, /not enough stock/i);
    const state = (await admin.query(
      `SELECT o.status, o.paid_at, p.status AS payment_status, p.manual_review_reason
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE o.id = $1`, [order.id])).rows[0];
    assert.equal(state.status, "manual_payment_review");
    assert.equal(state.paid_at, null);
    assert.equal(state.payment_status, "manual_review");
    assert.match(state.manual_review_reason, /stock unavailable/i);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'", [order.id])).rows[0].n, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM order_status_history WHERE order_id = $1 AND reason LIKE 'Captured payment stock reconciliation requires manual resolution:%'", [order.id])).rows[0].n, 1);
    await admin.query("UPDATE inventory_balances SET quantity_on_hand = 3 WHERE product_id = $1 AND location_id = $2", [f.product, f.locations[0]]);
    assert.equal((await reconcilePaidOrderStock(pool, order.id, adminId, true, true)).outcome, "reconciled");
    assert.equal((await admin.query("SELECT status FROM orders WHERE id = $1", [order.id])).rows[0].status, "paid");
  } finally { await pool.end(); }
});

test("competing late allocation and reservation cannot oversell", async () => {
  const pool = appPool();
  try {
    const { f, order } = await lateStockFixture(pool, [1, 4], true);
    const other = await f.makeOrder(3, "paid");
    const [review, competing] = await Promise.all([
      reconcilePaidOrderStock(pool, order.id, adminId, true, true),
      tx((client) => reserveOrderStock(client, other.order)).then((value) => ({ value }), (error) => ({ error })),
    ]);
    assert.equal(review.outcome === "reconciled", Boolean(competing.error));
    if (competing.error) assert.match(competing.error.message, /not enough stock/i);
    const balances = (await admin.query(
      "SELECT quantity_on_hand, quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows;
    assert.ok(balances.every((balance) => balance.quantity_on_hand >= balance.quantity_reserved && balance.quantity_reserved >= 0));
    assert.equal(balances.reduce((sum, balance) => sum + balance.quantity_on_hand - balance.quantity_reserved, 0), 2);
  } finally { await pool.end(); }
});

test("expired packed reservations release once and require stock revalidation", async () => {
  const f = await publishedFixture([5]);
  const pool = appPool();
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 3 }] };
    const response = await handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true);
    const order = await response.json();
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    await startPacking(pool, order.id, { consolidated: true, extensionMinutes: 120 }, adminId);
    await recordParcel(pool, order.id, { id: randomUUID(), lengthCm: "20", widthCm: "10", heightCm: "5", grossWeightGrams: "400" }, adminId);
    const reservation = (await admin.query("SELECT id FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].id;
    await admin.query("UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1", [reservation]);
    assert.equal((await expireOrderReservation(pool, order.id, reservation)).released, true);
    assert.equal((await expireOrderReservation(pool, order.id, reservation)).released, false);
    assert.equal((await admin.query("SELECT status FROM order_packing WHERE order_id = $1", [order.id])).rows[0].status, "revalidation_required");
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 0);
    await assert.rejects(finishPacking(pool, order.id), /revalidation/i);
  } finally { await pool.end(); }
});

test("expired quotes, cross-order tokens, revoked tokens and changed pickups fail closed", async () => {
  const f = await publishedFixture([12]);
  const pool = appPool();
  const tokenA = randomBytes(32).toString("hex");
  const tokenB = randomBytes(32).toString("hex");
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 3 }] };
    const first = await handleGuestOrderRequest(orderRequest({ ...body, accessToken: tokenA }, randomUUID()), pool, true);
    const second = await handleGuestOrderRequest(orderRequest({ ...body, accessToken: tokenB }, randomUUID()), pool, true);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const orderA = await first.json();
    const orderB = await second.json();
    await assert.rejects(readGuestShippingQuote(pool, orderA.id, tokenB), /access is unavailable/i);
    await assert.rejects(readGuestShippingQuote(pool, orderB.id, tokenA), /access is unavailable/i);
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    await startPacking(pool, orderA.id, { consolidated: true, extensionMinutes: 120 }, adminId);
    await recordParcel(pool, orderA.id, { id: randomUUID(), lengthCm: "20", widthCm: "10", heightCm: "5", grossWeightGrams: "400" }, adminId);
    await finishPacking(pool, orderA.id);
    const carrier = { quote: async () => ({ amount: "47.20", chargeableWeightGrams: 400 }) };
    const old = await requestShippingQuote(pool, orderA.id, randomUUID(), carrier);
    await admin.query(
      "UPDATE order_shipping_quotes SET quoted_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1", [old.id],
    );
    assert.equal((await readGuestShippingQuote(pool, orderA.id, tokenA)).quote, null);
    await assert.rejects(acceptGuestShippingQuote(pool, orderA.id, tokenA, old.id), /expired or changed/i);
    const current = await requestShippingQuote(pool, orderA.id, randomUUID(), carrier);
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: false }, adminId);
    await assert.rejects(acceptGuestShippingQuote(pool, orderA.id, tokenA, current.id), /pickup/i);
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    await admin.query("UPDATE guest_order_access SET revoked_at = clock_timestamp() WHERE order_id = $1", [orderA.id]);
    await assert.rejects(acceptGuestShippingQuote(pool, orderA.id, tokenA, current.id), /access is unavailable/i);
    await admin.query("UPDATE guest_order_access SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE order_id = $1", [orderB.id]);
    await assert.rejects(readGuestShippingQuote(pool, orderB.id, tokenB), /access is unavailable/i);
    await admin.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [orderB.id]);
    assert.ok((await admin.query("SELECT revoked_at FROM guest_order_access WHERE order_id = $1", [orderB.id])).rows[0].revoked_at);
  } finally { await pool.end(); }
});

test("multiple measured parcels and uncertain payments block automatic quoting or release", async () => {
  const f = await publishedFixture([8]);
  const pool = appPool();
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 3 }] };
    const response = await handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true);
    const order = await response.json();
    await saveDelhiveryPickup(pool, { name: "Central", pincode: "110017", active: true }, adminId);
    await startPacking(pool, order.id, { consolidated: true, extensionMinutes: 120 }, adminId);
    const parcel = { lengthCm: "20", widthCm: "10", heightCm: "5", grossWeightGrams: "400" };
    await recordParcel(pool, order.id, { ...parcel, id: randomUUID() }, adminId);
    const extra = randomUUID();
    await recordParcel(pool, order.id, { ...parcel, id: extra }, adminId);
    await finishPacking(pool, order.id);
    let called = false;
    await assert.rejects(requestShippingQuote(pool, order.id, randomUUID(), {
      quote: async () => { called = true; return { amount: "47.20", chargeableWeightGrams: 400 }; },
    }), /exactly one measured parcel/i);
    assert.equal(called, false);
    assert.equal((await revisePacking(pool, order.id, { action: "reopen" }, adminId)).changed, true);
    assert.equal((await revisePacking(pool, order.id, { action: "void", parcelId: extra }, adminId)).changed, true);
    assert.equal((await revisePacking(pool, order.id, { action: "void", parcelId: extra }, adminId)).changed, false);
    await finishPacking(pool, order.id);
    assert.equal((await requestShippingQuote(pool, order.id, randomUUID(), {
      quote: async () => ({ amount: "47.20", chargeableWeightGrams: 400 }),
    })).amount, "47.20");
    await assert.rejects(revisePacking(pool, order.id, { action: "reopen" }, adminId), /after a quote/i);
    await admin.query("UPDATE orders SET status = 'pending_payment', shipping_amount = 10, total_amount = 310 WHERE id = $1", [order.id]);
    await admin.query("UPDATE payment_attempts SET status = 'created', amount = 310, provider_order_id = $2 WHERE order_id = $1", [order.id, `provider-${randomUUID()}`]);
    const reservation = (await admin.query("SELECT id FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].id;
    await admin.query("UPDATE inventory_reservations SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' WHERE id = $1", [reservation]);
    await assert.rejects(expireOrderReservation(pool, order.id, reservation), /reconciled/i);
    assert.equal((await admin.query("SELECT status FROM inventory_reservations WHERE id = $1", [reservation])).rows[0].status, "active");
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 3);
  } finally { await pool.end(); }
});

async function publishedFixture(stock = [2, 3]) {
  const f = await createFixture(stock);
  await admin.query("UPDATE products SET publication_status = 'published', minimum_order_quantity = 2 WHERE id = $1", [f.product]);
  await admin.query("INSERT INTO product_customisation_options (product_id, fragrance) VALUES ($1, true)", [f.product]);
  const fragrance = (await admin.query("INSERT INTO fragrances (name) VALUES ($1) RETURNING id", [`Rose-${randomUUID()}`])).rows[0];
  await admin.query("INSERT INTO product_fragrances (product_id, fragrance_id) VALUES ($1, $2)", [f.product, fragrance.id]);
  return { ...f, fragrance: fragrance.id };
}

test("restricted checkout catalog reads only published products and supported options", async () => {
  const f = await publishedFixture();
  const c = await connect(true);
  try {
    const products = await getCheckoutCatalog(c, [f.product]);
    assert.equal(products.length, 1);
    assert.equal(products[0].price, "100.00");
    assert.equal(products[0].minimumOrderQuantity, 2);
    assert.equal(products[0].availableQuantity, 5);
    assert.equal(products[0].customisations.fragrance, true);
    assert.equal(products[0].fragrances.length, 1);
    await admin.query("UPDATE fragrances SET is_active = false WHERE id = $1", [f.fragrance]);
    assert.deepEqual((await getCheckoutCatalog(c, [f.product]))[0].fragrances, []);
    await admin.query("UPDATE products SET publication_status = 'draft' WHERE id = $1", [f.product]);
    assert.deepEqual(await getCheckoutCatalog(c, [f.product]), []);
  } finally { await c.end(); }
});

test("guest bulk pricing is server-calculated, snapshotted and rejects stale or missing acceptance", async () => {
  const f = await publishedFixture([20]);
  const pool = appPool();
  try {
    const tier = (await admin.query(
      `INSERT INTO bulk_pricing_tiers (product_id, minimum_quantity, maximum_quantity, unit_price)
       VALUES ($1, 5, 9, 90.00) RETURNING id`, [f.product],
    )).rows[0];
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5, price: "0.01" }],
      expectedPrices: { [f.product]: "90.00" }, subtotal: "0.05" };
    const missing = new Request("https://store.example.test/api/public/checkout/orders", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({ details: guestDetails, items: body.items, accessToken: "a".repeat(64) }),
    });
    assert.equal((await handleGuestOrderRequest(missing, pool, true)).status, 400);
    const stale = await handleGuestOrderRequest(orderRequest({
      ...body, expectedPrices: { [f.product]: "100.00" },
    }, randomUUID()), pool, true);
    assert.equal(stale.status, 409);
    const response = await handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true);
    assert.equal(response.status, 201);
    const order = await response.json();
    const saved = (await admin.query(
      `SELECT o.items_subtotal::text, i.pricing_source, i.bulk_pricing_tier_id,
              i.unit_price_snapshot::text, i.line_total_snapshot::text, i.bulk_tier_snapshot
       FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.id = $1`, [order.id],
    )).rows[0];
    assert.equal(saved.items_subtotal, "450.00");
    assert.equal(saved.pricing_source, "bulk_tier");
    assert.equal(saved.bulk_pricing_tier_id, tier.id);
    assert.equal(saved.unit_price_snapshot, "90.00");
    assert.equal(saved.line_total_snapshot, "450.00");
    assert.equal(saved.bulk_tier_snapshot.minimumQuantity, 5);
    assert.equal(saved.bulk_tier_snapshot.maximumQuantity, 9);
    await admin.query("UPDATE bulk_pricing_tiers SET is_active = false WHERE id = $1", [tier.id]);
    await admin.query(
      "INSERT INTO bulk_pricing_tiers (product_id, minimum_quantity, maximum_quantity, unit_price) VALUES ($1, 5, 9, 80.00)",
      [f.product],
    );
    const changed = await handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true);
    assert.equal(changed.status, 409);
    assert.equal((await admin.query("SELECT unit_price_snapshot::text FROM order_items WHERE order_id = $1", [order.id])).rows[0].unit_price_snapshot, "90.00");
  } finally { await pool.end(); }
});

test("guest endpoint creates snapshots and split reservation, safely replays, and rejects conflicts", async () => {
  const f = await publishedFixture();
  const pool = appPool();
  try {
    const fragrance = (await admin.query("SELECT name FROM fragrances WHERE id = $1", [f.fragrance])).rows[0].name;
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5,
      price: "0.01", customisation: { fragrance } }], subtotal: "0.05", total: "0.05",
      expectedPrices: { [f.product]: "100.00" } };
    const staleKey = randomUUID();
    const stale = await handleGuestOrderRequest(orderRequest({
      ...body, expectedPrices: { [f.product]: "0.01" },
    }, staleKey), pool, true);
    assert.equal(stale.status, 409);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM payment_attempts WHERE idempotency_key = $1",
      [`guest-checkout:${staleKey}`])).rows[0].n, 0);
    const key = randomUUID();
    const response = await handleGuestOrderRequest(orderRequest(body, key), pool, true);
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(created.status, "pending_shipping");
    assert.equal(created.paymentStatus, "awaiting_shipping");
    const row = (await admin.query(
      `SELECT o.items_subtotal::text, o.shipping_amount, o.total_amount,
              p.amount, p.status AS payment_status, r.payment_attempt_id,
              p.id AS payment_id, i.unit_price_snapshot::text, i.line_total_snapshot::text,
              i.customisation_snapshot
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.order_id = o.id JOIN order_items i ON i.order_id = o.id
       WHERE o.id = $1`, [created.id],
    )).rows[0];
    assert.deepEqual(row, { items_subtotal: "500.00", shipping_amount: null, total_amount: null,
      amount: null, payment_status: "awaiting_shipping", payment_attempt_id: row.payment_id,
      payment_id: row.payment_id, unit_price_snapshot: "100.00", line_total_snapshot: "500.00",
      customisation_snapshot: { fragrance } });
    const lines = (await admin.query(
      "SELECT quantity FROM inventory_reservation_items WHERE order_id = $1", [created.id],
    )).rows;
    assert.equal(lines.length, 2);
    assert.equal(lines.reduce((sum, line) => sum + line.quantity, 0), 5);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM order_addresses WHERE order_id = $1", [created.id])).rows[0].n, 2);
    await admin.query("UPDATE products SET publication_status = 'draft' WHERE id = $1", [f.product]);
    const replay = await handleGuestOrderRequest(orderRequest(body, key.toUpperCase()), pool, true);
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).id, created.id);
    const conflict = await handleGuestOrderRequest(orderRequest({ ...body, details: { ...guestDetails, deliveryPin: "411002" } }, key), pool, true);
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, "idempotency_conflict");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM orders WHERE id = $1", [created.id])).rows[0].n, 1);
  } finally { await pool.end(); }
});

test("concurrent guest submissions use one reservation and reject invalid carts", async () => {
  const f = await publishedFixture([10]);
  const pool = appPool();
  try {
    const key = randomUUID();
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5 }] };
    const responses = await Promise.all([
      handleGuestOrderRequest(orderRequest(body, key), pool, true),
      handleGuestOrderRequest(orderRequest(body, key), pool, true),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
    const results = await Promise.all(responses.map((response) => response.json()));
    assert.equal(results[0].id, results[1].id);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 5);
    const low = await handleGuestOrderRequest(orderRequest({ ...body, items: [{ productId: f.product, quantity: 1 }] }, randomUUID()), pool, true);
    assert.equal(low.status, 409);
    const invalid = await handleGuestOrderRequest(orderRequest({ ...body, details: { ...guestDetails, deliveryPin: "1" } }, randomUUID()), pool, true);
    assert.equal(invalid.status, 400);
    const unsupported = await handleGuestOrderRequest(orderRequest({ ...body, items: [{ productId: f.product, quantity: 2, customisation: { packaging: "Gift" } }] }, randomUUID()), pool, true);
    assert.equal(unsupported.status, 409);
    const tooMany = await handleGuestOrderRequest(orderRequest({ ...body, items: [{ productId: f.product, quantity: 6 }] }, randomUUID()), pool, true);
    assert.equal(tooMany.status, 409);
  } finally { await pool.end(); }
});

test("concurrent different guest orders cannot oversell", async () => {
  const f = await publishedFixture([5]);
  const pool = appPool();
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5 }] };
    const responses = await Promise.all([
      handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true),
      handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 5);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM order_items WHERE product_id = $1", [f.product])).rows[0].n, 1);
  } finally { await pool.end(); }
});

test("concurrent conflicting guest requests sharing a key cannot create two orders", async () => {
  const f = await publishedFixture([10]);
  const pool = appPool();
  try {
    const key = randomUUID();
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5 }] };
    const responses = await Promise.all([
      handleGuestOrderRequest(orderRequest(body, key), pool, true),
      handleGuestOrderRequest(orderRequest({ ...body, details: { ...guestDetails, deliveryPin: "411002" } }, key), pool, true),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM order_items WHERE product_id = $1", [f.product])).rows[0].n, 1);
    assert.equal((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows[0].quantity_reserved, 5);
  } finally { await pool.end(); }
});

test("admin fulfilment deducts a guest reservation once after an isolated payment fixture", async () => {
  const f = await publishedFixture();
  const pool = appPool();
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5 }] };
    const response = await handleGuestOrderRequest(orderRequest(body, randomUUID()), pool, true);
    assert.equal(response.status, 201);
    const order = await response.json();
    await admin.query("UPDATE orders SET status = 'pending_payment', shipping_amount = 10, total_amount = 510 WHERE id = $1", [order.id]);
    await admin.query("UPDATE payment_attempts SET status = 'created', amount = 510 WHERE order_id = $1", [order.id]);
    await admin.query("UPDATE payment_attempts SET status = 'captured', captured_at = now() WHERE order_id = $1", [order.id]);
    await admin.query("UPDATE orders SET status = 'paid', paid_at = now() WHERE id = $1", [order.id]);
    const input = { orderId: order.id, status: "processing", expectedStatus: "paid", reason: "Test", adminUserId: adminId };
    await tx((c) => changeOrderStatus(c, input));
    await assert.rejects(tx((c) => changeOrderStatus(c, input)), /status has changed/i);
    assert.equal((await tx((c) => deductReservedStock(c, order.id, adminId))).deducted, false);
    const movements = (await admin.query(
      "SELECT count(*)::int AS n, sum(quantity_delta)::int AS quantity FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction'",
      [order.id],
    )).rows[0];
    assert.deepEqual(movements, { n: 2, quantity: -5 });
  } finally { await pool.end(); }
});

test("guest order creation rolls back all snapshots when a reservation line fails", async () => {
  const f = await publishedFixture();
  const pool = appPool();
  await admin.query(`CREATE FUNCTION public.test_fail_guest_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected guest failure'; END $$`);
  await admin.query(`CREATE TRIGGER test_fail_guest_allocation BEFORE INSERT ON public.inventory_reservation_items
    FOR EACH ROW WHEN (NEW.product_id = '${f.product}'::uuid AND NEW.location_id = '${f.locations[1]}'::uuid)
    EXECUTE FUNCTION public.test_fail_guest_allocation()`);
  try {
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5 }] };
    const key = randomUUID();
    const ordersBefore = (await admin.query("SELECT count(*)::int AS n FROM orders")).rows[0].n;
    const response = await handleGuestOrderRequest(orderRequest(body, key), pool, true);
    assert.equal(response.status, 503);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM orders")).rows[0].n, ordersBefore);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM payment_attempts WHERE idempotency_key = $1", [`guest-checkout:${key}`])).rows[0].n, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM order_items WHERE product_id = $1", [f.product])).rows[0].n, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_reservation_items WHERE product_id = $1", [f.product])).rows[0].n, 0);
    assert.deepEqual((await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows.map((row) => row.quantity_reserved), [0, 0]);
  } finally {
    await pool.end();
    await admin.query("DROP TRIGGER test_fail_guest_allocation ON public.inventory_reservation_items");
    await admin.query("DROP FUNCTION public.test_fail_guest_allocation()");
  }
});

test("runtime role can create unquoted guest snapshots and link an attempt", async () => {
  const f = await createFixture([5]);
  const result = await tx(async (c) => {
    const order = (await c.query(
      `INSERT INTO orders (order_number, status, contact_name, contact_email, contact_phone_e164,
                           items_subtotal, shipping_amount, total_amount)
       VALUES ($1, 'pending_shipping', 'Guest', 'guest@example.test', '+919999999999', 500, NULL, NULL) RETURNING id`,
      [`guest-${randomUUID()}`],
    )).rows[0].id;
    await c.query(
      `INSERT INTO order_addresses (order_id, address_type, recipient_name, phone_e164, email, address_line_1,
                                    address_line_2, city, state_or_union_territory, postal_code)
       VALUES ($1, 'shipping', 'Guest', '+919999999999', 'guest@example.test', 'Street', NULL, 'City', 'State', '123456')`,
      [order],
    );
    await c.query(
      `INSERT INTO order_items (order_id, product_id, product_name_snapshot, sku_snapshot, unit_snapshot,
                               quantity, pricing_source, unit_price_snapshot, line_total_snapshot,
                               product_snapshot, customisation_snapshot)
       VALUES ($1, $2, 'Product', 'SKU', 'Piece', 5, 'product_price', 100, 500, '{}', '{}')`,
      [order, f.product],
    );
    const attempt = (await c.query(
      `INSERT INTO payment_attempts (order_id, idempotency_key, status, amount)
       VALUES ($1, $2, 'awaiting_shipping', NULL) RETURNING id`,
      [order, randomUUID()],
    )).rows[0].id;
    return { order, attempt, reservation: await reserveOrderStock(c, order, { paymentAttemptId: attempt }) };
  });
  const row = (await admin.query(
    "SELECT payment_attempt_id FROM inventory_reservations WHERE id = $1 AND order_id = $2",
    [result.reservation.reservationId, result.order],
  )).rows[0];
  assert.equal(row.payment_attempt_id, result.attempt);
});

test("competing transactions serialize on balances and cannot oversell", async () => {
  const f = await createFixture([5], 4);
  const first = await f.makeOrder();
  const second = await f.makeOrder();
  const a = await connect(true);
  const b = await connect(true);
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    await reserveOrderStock(a, first.order);
    const competing = settled(reserveOrderStock(b, second.order));
    await waitForBlock(b, a);
    await a.query("COMMIT");
    const result = await competing;
    assert.match(result.error?.message ?? "", /not enough stock/i);
    assert.equal(result.error.status, 409);
    await b.query("ROLLBACK");
    const balance = (await admin.query(
      "SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product],
    )).rows[0];
    assert.equal(balance.quantity_reserved, 4);
  } finally {
    await a.end();
    await b.end();
  }
});

test("concurrent retries for the same order reuse the same reservation", async () => {
  const f = await createFixture([5]);
  const order = await f.makeOrder();
  const a = await connect(true);
  const b = await connect(true);
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    const first = await reserveOrderStock(a, order.order);
    const retry = settled(reserveOrderStock(b, order.order));
    await waitForBlock(b, a);
    await a.query("COMMIT");
    const result = await retry;
    assert.deepEqual(result.value, { reservationId: first.reservationId, created: false });
    await b.query("COMMIT");
    assert.equal((await admin.query(
      "SELECT count(*)::int AS n FROM inventory_reservations WHERE order_id = $1", [order.order],
    )).rows[0].n, 1);
  } finally {
    await a.end();
    await b.end();
  }
});

test("allocation blocks deactivation; committed reservations prevent deactivation", async () => {
  const f = await createFixture([5]);
  const order = await f.makeOrder();
  const a = await connect(true);
  const b = await connect();
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    await reserveOrderStock(a, order.order);
    const held = (await admin.query(
      `SELECT mode FROM pg_locks WHERE pid = $1 AND locktype = 'advisory'
       AND classid = 1112169281 AND objid = 1280262987 AND granted`,
      [a.processID],
    )).rows;
    assert.deepEqual(held.map((row) => row.mode), ["ShareLock"]);
    const deactivation = settled(b.query("UPDATE inventory_locations SET is_active = false WHERE id = $1", [f.locations[0]]));
    await waitForBlock(b, a);
    const waiting = (await admin.query(
      `SELECT mode, granted FROM pg_locks WHERE pid = $1 AND locktype = 'advisory'
       AND classid = 1112169281 AND objid = 1280262987`,
      [b.processID],
    )).rows;
    assert.deepEqual(waiting, [{ mode: "ExclusiveLock", granted: false }]);
    await a.query("COMMIT");
    const result = await deactivation;
    assert.equal(result.error?.code, "23514");
    assert.match(result.error.message, /reserved stock/i);
    await b.query("ROLLBACK");
    assert.equal((await admin.query("SELECT is_active FROM inventory_locations WHERE id = $1", [f.locations[0]])).rows[0].is_active, true);
  } finally {
    await a.end();
    await b.end();
  }
});

test("allocation holds PostgreSQL location-row locks until commit", async () => {
  const f = await createFixture([5]);
  const order = await f.makeOrder();
  const a = await connect(true);
  const b = await connect();
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    await reserveOrderStock(a, order.order);
    const rowLock = settled(b.query("SELECT id FROM inventory_locations WHERE id = $1 FOR UPDATE", [f.locations[0]]));
    await waitForBlock(b, a);
    await a.query("COMMIT");
    assert.equal((await rowLock).value.rows[0].id, f.locations[0]);
    await b.query("ROLLBACK");
  } finally {
    await a.end();
    await b.end();
  }
});

test("deactivation blocks allocation; unused locations can be deactivated", async () => {
  const f = await createFixture([5]);
  const order = await f.makeOrder();
  const a = await connect();
  const b = await connect(true);
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    await a.query("UPDATE inventory_locations SET is_active = false WHERE id = $1", [f.locations[0]]);
    const allocation = settled(reserveOrderStock(b, order.order));
    await waitForBlock(b, a);
    await a.query("COMMIT");
    const result = await allocation;
    assert.match(result.error?.message ?? "", /not enough stock/i);
    await b.query("ROLLBACK");
    assert.equal((await admin.query("SELECT is_active FROM inventory_locations WHERE id = $1", [f.locations[0]])).rows[0].is_active, false);
  } finally {
    await a.end();
    await b.end();
  }
});

test("deactivation explicitly rejects repeatable-read isolation", async () => {
  const f = await createFixture([1]);
  const c = await connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await assert.rejects(c.query("UPDATE inventory_locations SET is_active = false WHERE id = $1", [f.locations[0]]), /requires READ COMMITTED/);
    await c.query("ROLLBACK");
  } finally {
    await c.end();
  }
});

test("split-location deductions and returns are idempotent", async () => {
  const f = await createFixture([3, 4], 5);
  const order = await f.makeOrder();
  const reservation = await tx((c) => reserveOrderStock(c, order.order));
  assert.equal((await tx((c) => reserveOrderStock(c, order.order))).created, false);
  const lines = (await admin.query(
    "SELECT location_id, quantity FROM inventory_reservation_items WHERE reservation_id = $1 ORDER BY location_id",
    [reservation.reservationId],
  )).rows;
  assert.equal(lines.length, 2);
  assert.equal(lines.reduce((sum, line) => sum + line.quantity, 0), 5);
  assert.equal((await tx((c) => deductReservedStock(c, order.order, adminId))).deducted, true);
  assert.equal((await tx((c) => deductReservedStock(c, order.order, adminId))).deducted, false);
  assert.equal((await tx((c) => releaseOrderStock(c, order.order, adminId, "return"))).returned, 5);
  assert.equal((await tx((c) => releaseOrderStock(c, order.order, adminId, "repeat"))).returned, 0);
  const movements = (await admin.query(
    "SELECT movement_type, location_id, quantity_delta FROM inventory_movements WHERE order_id = $1 ORDER BY movement_type, location_id",
    [order.order],
  )).rows;
  assert.equal(movements.length, 4);
  for (const line of lines) {
    assert.equal(movements.find((m) => m.location_id === line.location_id && m.movement_type === "order_deduction").quantity_delta, -line.quantity);
    assert.equal(movements.find((m) => m.location_id === line.location_id && m.movement_type === "return").quantity_delta, line.quantity);
  }
});

test("incomplete and expired reservations cannot be reused or deducted", async () => {
  for (const expired of [false, true]) {
    const f = await createFixture([5]);
    const order = await f.makeOrder();
    const reservation = (await admin.query(
      `INSERT INTO inventory_reservations (order_id, status, created_at, expires_at)
       VALUES ($1, 'active', CASE WHEN $2 THEN now() - interval '30 minutes' ELSE now() END,
               CASE WHEN $2 THEN now() - interval '20 minutes' ELSE now() + interval '10 minutes' END)
       RETURNING id`,
      [order.order, expired],
    )).rows[0].id;
    const quantity = expired ? 5 : 2;
    await admin.query(
      `INSERT INTO inventory_reservation_items (reservation_id, order_id, order_item_id, location_id, product_id, quantity)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [reservation, order.order, order.item, f.locations[0], f.product, quantity],
    );
    await admin.query("UPDATE inventory_balances SET quantity_reserved = $3 WHERE location_id = $1 AND product_id = $2",
      [f.locations[0], f.product, quantity]);
    await assert.rejects(tx((c) => reserveOrderStock(c, order.order)), expired ? /expired/i : /reservation/i);
    await assert.rejects(tx((c) => deductReservedStock(c, order.order, adminId)), expired ? /expired/i : /reservation/i);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_movements WHERE order_id = $1", [order.order])).rows[0].n, 0);
  }
});

test("expired linked reservations release stock once", async () => {
  const f = await createFixture([5], 5, "pending_payment");
  const order = await f.makeOrder();
  const attempt = (await admin.query(
    `INSERT INTO payment_attempts (order_id, idempotency_key, status, amount)
     VALUES ($1, $2, 'created', 500) RETURNING id`, [order.order, randomUUID()],
  )).rows[0].id;
  const reservation = (await admin.query(
    `INSERT INTO inventory_reservations (order_id, payment_attempt_id, status, created_at, expires_at)
     VALUES ($1, $2, 'active', now() - interval '30 minutes', now() - interval '20 minutes') RETURNING id`,
    [order.order, attempt],
  )).rows[0].id;
  await admin.query(
    `INSERT INTO inventory_reservation_items (reservation_id, order_id, order_item_id, location_id, product_id, quantity)
     VALUES ($1, $2, $3, $4, $5, 5)`,
    [reservation, order.order, order.item, f.locations[0], f.product],
  );
  await admin.query("UPDATE inventory_balances SET quantity_reserved = 5 WHERE location_id = $1 AND product_id = $2",
    [f.locations[0], f.product]);
  const pool = new pg.Pool({ ...config, max: 1 });
  try {
    const client = await pool.connect();
    try { await client.query("SET ROLE beaulakrafts_app"); } finally { client.release(); }
    assert.deepEqual(await expireOrderReservation(pool, order.order, reservation), { released: true });
    assert.deepEqual(await expireOrderReservation(pool, order.order, reservation), { released: false });
    const row = (await admin.query(
      `SELECT o.status AS order_status, p.status AS payment_status, r.status AS reservation_status,
              b.quantity_reserved
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.payment_attempt_id = p.id
       JOIN inventory_balances b ON b.location_id = $2 AND b.product_id = $3 WHERE o.id = $1`,
      [order.order, f.locations[0], f.product],
    )).rows[0];
    assert.deepEqual(row, { order_status: "expired_payment", payment_status: "expired",
      reservation_status: "expired", quantity_reserved: 0 });
  } finally {
    await pool.end();
  }
});

test("database failure during the second allocation rolls back every write", async () => {
  const f = await createFixture([2, 3]);
  const order = await f.makeOrder();
  await admin.query(`CREATE FUNCTION public.test_fail_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected allocation failure'; END $$`);
  await admin.query(`CREATE TRIGGER test_fail_allocation BEFORE INSERT ON public.inventory_reservation_items
    FOR EACH ROW WHEN (NEW.product_id = '${f.product}'::uuid AND NEW.location_id = '${f.locations[1]}'::uuid)
    EXECUTE FUNCTION public.test_fail_allocation()`);
  try {
    await assert.rejects(tx((c) => reserveOrderStock(c, order.order)), /injected allocation failure/);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM inventory_reservations WHERE order_id = $1", [order.order])).rows[0].n, 0);
    const balances = (await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1", [f.product])).rows;
    assert.deepEqual(balances.map((row) => row.quantity_reserved), [0, 0]);
  } finally {
    await admin.query("DROP TRIGGER test_fail_allocation ON public.inventory_reservation_items");
    await admin.query("DROP FUNCTION public.test_fail_allocation()");
  }
});

async function expiredGuest(pool) {
  const fixture = await publishedFixture();
  const response = await handleGuestOrderRequest(orderRequest({
    details: guestDetails, items: [{ productId: fixture.product, quantity: 5 }],
  }, randomUUID()), pool, true);
  assert.equal(response.status, 201);
  const order = await response.json();
  const reservation = (await admin.query(
    `UPDATE inventory_reservations SET created_at = now() - interval '20 minutes',
      expires_at = now() - interval '5 minutes' WHERE order_id = $1 RETURNING id`,
    [order.id],
  )).rows[0].id;
  return { ...fixture, order: order.id, reservation };
}

test("duplicate workers release split guest reservations once and fulfilment cannot release twice", async () => {
  const first = appPool();
  const second = appPool();
  try {
    const f = await expiredGuest(first);
    await Promise.all([runCheckoutExpiryBatch(first), runCheckoutExpiryBatch(second)]);
    await runCheckoutExpiryBatch(first);
    const row = (await admin.query(
      `SELECT r.status, sum(b.quantity_reserved)::int AS reserved, sum(b.quantity_on_hand)::int AS on_hand
       FROM inventory_reservations r JOIN inventory_reservation_items i ON i.reservation_id = r.id
       JOIN inventory_balances b ON b.location_id = i.location_id AND b.product_id = i.product_id
       WHERE r.id = $1 GROUP BY r.status`, [f.reservation],
    )).rows[0];
    assert.deepEqual(row, { status: "expired", reserved: 0, on_hand: 5 });
    assert.equal((await tx((c) => releaseOrderStock(c, f.order, adminId, "repeat"))).released, false);
    await assert.rejects(tx((c) => deductReservedStock(c, f.order, adminId)), /reservation/i);
  } finally { await first.end(); await second.end(); }
});

test("expiry skips a locked order while a payment transaction records capture", async () => {
  const pool = appPool();
  const payment = await connect();
  try {
    const f = await expiredGuest(pool);
    await admin.query("UPDATE orders SET status = 'pending_payment', shipping_amount = 10, total_amount = 510 WHERE id = $1", [f.order]);
    await admin.query("UPDATE payment_attempts SET status = 'created', amount = 510 WHERE order_id = $1", [f.order]);
    await payment.query("BEGIN");
    await payment.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE", [f.order]);
    await payment.query("UPDATE payment_attempts SET status = 'captured', captured_at = now() WHERE order_id = $1", [f.order]);
    await payment.query("UPDATE orders SET status = 'paid', paid_at = now() WHERE id = $1", [f.order]);
    await runCheckoutExpiryBatch(pool);
    await payment.query("COMMIT");
    await runCheckoutExpiryBatch(pool);
    const row = (await admin.query(
      `SELECT r.status, sum(b.quantity_reserved)::int AS reserved FROM inventory_reservations r
       JOIN inventory_reservation_items i ON i.reservation_id = r.id
       JOIN inventory_balances b ON b.location_id = i.location_id AND b.product_id = i.product_id
       WHERE r.id = $1 GROUP BY r.status`, [f.reservation],
    )).rows[0];
    assert.deepEqual(row, { status: "active", reserved: 5 });
  } finally { await payment.end(); await pool.end(); }
});

test("expiry retains reservations when payment evidence exists despite a pending order status", async () => {
  const pool = appPool();
  try {
    const captured = await expiredGuest(pool);
    await admin.query("UPDATE orders SET status = 'pending_payment', shipping_amount = 10, total_amount = 510 WHERE id = $1", [captured.order]);
    await admin.query("UPDATE payment_attempts SET status = 'created', amount = 510 WHERE order_id = $1", [captured.order]);
    await admin.query("UPDATE payment_attempts SET status = 'captured', captured_at = now() WHERE order_id = $1", [captured.order]);
    const paidAt = await expiredGuest(pool);
    await admin.query("UPDATE orders SET paid_at = now() WHERE id = $1", [paidAt.order]);
    await runCheckoutExpiryBatch(pool);
    for (const fixture of [captured, paidAt]) {
      assert.equal((await admin.query("SELECT status FROM inventory_reservations WHERE id = $1", [fixture.reservation])).rows[0].status, "active");
      assert.equal((await admin.query("SELECT sum(quantity_reserved)::int AS n FROM inventory_balances WHERE product_id = $1", [fixture.product])).rows[0].n, 5);
    }
  } finally { await pool.end(); }
});

test("a payment transaction locking after expiry sees the expired reservation", async () => {
  const pool = appPool();
  const expiry = await connect(true);
  const payment = await connect();
  try {
    const f = await expiredGuest(pool);
    await expiry.query("BEGIN");
    await expireOrderReservationInTransaction(expiry, f.order, f.reservation);
    await payment.query("BEGIN");
    const pending = payment.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [f.order]);
    await waitForBlock(payment, expiry);
    await expiry.query("COMMIT");
    assert.equal((await pending).rows[0].status, "expired_payment");
    assert.equal((await payment.query("SELECT status FROM inventory_reservations WHERE id = $1", [f.reservation])).rows[0].status, "expired");
    await payment.query("ROLLBACK");
  } finally { await expiry.end(); await payment.end(); await pool.end(); }
});

test("unsafe payment state is retained and expiry failure is recorded for retry", async () => {
  const pool = appPool();
  try {
    const f = await expiredGuest(pool);
    await admin.query("UPDATE orders SET status = 'pending_payment', shipping_amount = 10, total_amount = 510 WHERE id = $1", [f.order]);
    await admin.query("UPDATE payment_attempts SET status = 'created', amount = 510 WHERE order_id = $1", [f.order]);
    await admin.query("UPDATE payment_attempts SET provider_order_id = $2 WHERE order_id = $1", [f.order, `provider-${randomUUID()}`]);
    await runCheckoutExpiryBatch(pool);
    await runCheckoutExpiryBatch(pool);
    const row = (await admin.query(
      `SELECT r.status, f.attempts, f.error_code FROM inventory_reservations r
       JOIN checkout_expiry_failures f ON f.reservation_id = r.id WHERE r.id = $1`, [f.reservation],
    )).rows[0];
    assert.deepEqual(row, { status: "active", attempts: 1, error_code: "conflict" });
  } finally { await pool.end(); }
});

test("failed release rolls back every location and retries after the problem is repaired", async () => {
  const pool = appPool();
  try {
    const f = await expiredGuest(pool);
    const lines = (await admin.query(
      `SELECT location_id, quantity FROM inventory_reservation_items
       WHERE reservation_id = $1 ORDER BY product_id, location_id`, [f.reservation],
    )).rows;
    await admin.query("UPDATE inventory_balances SET quantity_reserved = 0 WHERE product_id = $1 AND location_id = $2",
      [f.product, lines[1].location_id]);
    await runCheckoutExpiryBatch(pool);
    const first = (await admin.query("SELECT quantity_reserved FROM inventory_balances WHERE product_id = $1 AND location_id = $2",
      [f.product, lines[0].location_id])).rows[0];
    assert.equal(first.quantity_reserved, lines[0].quantity);
    assert.equal((await admin.query("SELECT attempts FROM checkout_expiry_failures WHERE reservation_id = $1",
      [f.reservation])).rows[0].attempts, 1);
    await admin.query("UPDATE inventory_balances SET quantity_reserved = $3 WHERE product_id = $1 AND location_id = $2",
      [f.product, lines[1].location_id, lines[1].quantity]);
    await admin.query("UPDATE checkout_expiry_failures SET next_retry_at = now() - interval '1 second' WHERE reservation_id = $1",
      [f.reservation]);
    await runCheckoutExpiryBatch(pool);
    assert.equal((await admin.query("SELECT status FROM inventory_reservations WHERE id = $1", [f.reservation])).rows[0].status, "expired");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM checkout_expiry_failures WHERE reservation_id = $1",
      [f.reservation])).rows[0].n, 0);
    assert.equal((await admin.query("SELECT sum(quantity_reserved)::int AS n FROM inventory_balances WHERE product_id = $1",
      [f.product])).rows[0].n, 0);
  } finally { await pool.end(); }
});

test("shared rate limits are atomic across independent application processes", async () => {
  const first = appPool();
  const second = appPool();
  const secret = "test-only-random-secret-at-least-32-bytes";
  try {
    const script = `
      import pg from "pg";
      import { checkCheckoutRateLimit } from "./src/lib/checkout-rate-limit.ts";
      let raw = "";
      for await (const chunk of process.stdin) raw += chunk;
      const { config, secret } = JSON.parse(raw);
      const pool = new pg.Pool(config);
      const app = { connect: async () => {
        const client = await pool.connect();
        await client.query("SET ROLE beaulakrafts_app");
        return client;
      } };
      try {
        let allowed = 0;
        for (let i = 0; i < 21; i++) {
          const result = await checkCheckoutRateLimit(app, { ip: "192.0.2.1", secret, kind: "validate" });
          if (result.allowed) allowed++;
          else if (result.retryAfter < 1) throw new Error("Missing retry delay");
        }
        console.log(allowed);
      } finally { await pool.end(); }
    `;
    function runInstance() {
      return new Promise((resolveInstance, reject) => {
        const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script],
          { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        let output = "";
        child.stdout.on("data", (chunk) => { output += chunk; });
        child.stderr.resume();
        child.on("error", reject);
        child.on("close", (code) => code === 0 ? resolveInstance(Number(output.trim())) :
          reject(new Error(`Rate-limit application process failed (${code}).`)));
        child.stdin.end(JSON.stringify({ config, secret }));
      });


    }
    const results = await Promise.all([runInstance(), runInstance()]);
    assert.equal(results[0] + results[1], 40);
    const key = randomUUID();
    for (let i = 0; i < 10; i++) {
      assert.equal((await checkCheckoutRateLimit(i % 2 ? first : second, {
        ip: i % 2 ? "198.51.100.1" : "198.51.100.2", secret, kind: "order", idempotencyKey: key,
      })).allowed, true);
    }
    assert.equal((await checkCheckoutRateLimit(first, {
      ip: "198.51.100.3", secret, kind: "order", idempotencyKey: key,
    })).allowed, false);
    const stored = (await admin.query("SELECT subject_hash FROM checkout_rate_limits")).rows;
    assert.ok(stored.every((row) => /^[0-9a-f]{64}$/.test(row.subject_hash)));
  } finally { await first.end(); await second.end(); }
});

test("browser guest checkout recovers an uncertain response without duplicating an order", {
  skip: process.env.TEST_CHECKOUT_BROWSER ? false : "Set TEST_CHECKOUT_BROWSER to a local Chromium executable.", timeout: 90000,
}, async () => {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright-core");
  const bundle = await build({
    stdin: {
      contents: `import React from "react";
        import { createRoot } from "react-dom/client";
        import { CartProvider } from "./src/components/cart-provider";
        import { CheckoutPage } from "./src/components/checkout-page";
        createRoot(document.getElementById("root")).render(
          React.createElement(CartProvider, null, React.createElement(CheckoutPage, { checkoutEnabled: true })));`,
      resolveDir: process.cwd(), loader: "tsx",
    },
    bundle: true, write: false, platform: "browser", format: "iife",
    alias: { "@": resolve("src") },
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [{
      name: "next-test-components",
      setup(builder) {
        builder.onResolve({ filter: /^next\/(link|image)$/ }, (args) => ({ path: args.path, namespace: "next-test" }));
        builder.onLoad({ filter: /.*/, namespace: "next-test" }, (args) => ({
          contents: args.path === "next/link"
            ? `import React from "react"; export default function Link({href, children, ...props}) { return React.createElement("a", {href, ...props}, children); }`
            : `import React from "react"; export default function Image({src, alt}) { return React.createElement("img", {src, alt}); }`,
          loader: "js", resolveDir: process.cwd(),
        }));
      },
    }],
  });
  const pool = appPool();
  const fixture = await publishedFixture();
  const keys = [];
  let dropped = false;
  const getProducts = async (ids) => {
    const client = await pool.connect();
    try { return (await getCheckoutCatalog(client, ids)).map((product) => ({ ...product, images: [] })); }
    finally { client.release(); }
  };
  const server = createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end('<!doctype html><html><body><div id="root"></div><script src="/checkout.js"></script></body></html>');
        return;
      }
      if (url.pathname === "/checkout.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        res.end(bundle.outputFiles[0].contents);
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const init = { method: req.method, headers: req.headers };
      if (chunks.length) init.body = Buffer.concat(chunks);
      const request = new Request(url, init);
      let response;
      if (url.pathname === "/api/public/cart-products") {
        response = Response.json(await getProducts((url.searchParams.get("ids") ?? "").split(",")));
      } else if (url.pathname === "/api/public/checkout/validate") {
        response = await validateCheckoutRequest(request, getProducts);
      } else if (url.pathname === "/api/public/checkout/orders") {
        keys.push(request.headers.get("idempotency-key"));
        response = await handlePublicGuestOrderRequest(request, pool, true);
        if (!dropped && response.status === 201) {
          dropped = true;
          response = Response.json({ error: "The test gateway could not confirm the response." }, { status: 503 });
        }
      } else {
        response = new Response("Not found", { status: 404 });
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error("Local browser test server failed.", error);
      res.writeHead(500);
      res.end();
    }
  });
  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ executablePath: process.env.TEST_CHECKOUT_BROWSER, headless: true });
    const page = await browser.newPage();
    await page.goto(origin);
    await page.evaluate((productId) => localStorage.setItem("beaulakrafts-cart", JSON.stringify([{
      productId, quantity: 5, name: "Test", slug: "test", price: "100.00", imageUrl: null,
    }])), fixture.product);
    await page.reload();
    await page.getByLabel("Fragrance").selectOption({ index: 1 });
    const fillDetails = async () => {
      await page.getByLabel("Full name").fill("Test Guest");
      await page.getByLabel("Mobile number").fill("9876543210");
      await page.getByLabel("Email address").fill("guest@example.test");
      await page.getByLabel("Address line 1").fill("1 Market Road");
      await page.getByLabel("City").fill("Pune");
      await page.getByLabel("State").fill("Maharashtra");
      await page.getByLabel("PIN code").fill("411001");
    };
    await fillDetails();
    await page.getByRole("button", { name: "Place order" }).click();
    await page.getByRole("heading", { name: /test gateway could not confirm/i }).waitFor({ timeout: 10000 });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("beaulakrafts-cart")).length), 1);
    await page.reload();
    await fillDetails();
    await page.getByRole("button", { name: "Retry order" }).click();
    await page.getByRole("heading", { name: "Order received" }).waitFor();
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("beaulakrafts-cart")).length), 1);
    const result = (await admin.query(
      `SELECT count(*)::int AS n, max(o.order_number) AS order_number
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id WHERE p.idempotency_key = $1`,
      [`guest-checkout:${keys[0]}`],
    )).rows[0];
    assert.equal(result.n, 1);
    assert.ok(await page.getByText(result.order_number).isVisible());
    assert.ok(await page.getByText(/shipping is pending and payment has not been initiated/i).isVisible());
    assert.notDeepEqual((await admin.query(
      `SELECT customisation_snapshot FROM order_items i JOIN payment_attempts p ON p.order_id = i.order_id
       WHERE p.idempotency_key = $1`, [`guest-checkout:${keys[0]}`],
    )).rows[0].customisation_snapshot, {});
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await pool.end();
  }
});
