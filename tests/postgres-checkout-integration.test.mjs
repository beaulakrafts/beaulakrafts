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
import {
  accountOrders, findAccount, handleDeleteAccount, handleSaveDetails, handleSendCode, handleSignIn, handleSignOut,
  lastOrderDetails, sendSignInCode, signInWithCode,
} from "../src/lib/customer-account.ts";
import { saveProductOrder, setProductsActive } from "../src/lib/product-removal.ts";
import { readGuestOrder } from "../src/lib/guest-access.ts";
import { handleRazorpayGuestRequest, handleRazorpayWebhook } from "../src/lib/razorpay-request.ts";
import { initiateRazorpayOrder } from "../src/lib/razorpay-workflow.ts";
import { confirmationToken, readPaymentConfirmation } from "../src/lib/payment-confirmation.ts";
import { handlePaymentConfirmation } from "../src/lib/payment-confirmation-request.ts";
import { PAYMENT_RECONCILIATION_ESCALATED_SQL, reconcilePayment as checkPayment, reconcilePaymentAutomatically as checkPaymentAutomatically } from "../src/lib/payment-reconciliation.ts";
import { releaseAbandonedPayments, runPaymentReconciliationBatch as runPaymentBatch } from "../src/lib/payment-reconciliation-worker.ts";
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
  // The live role was given this before migrations were recorded; the storefront reads it on every page.
  await admin.query("GRANT SELECT ON public.website_content TO beaulakrafts_app");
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
  assert.equal(migrationsApplied.at(-1), "20261229120000_product_burn_time_and_care.js");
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
    reserve_stock: true, extend_directly: false,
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
       'revoke_finished_guest_access',
       'guard_initial_reservation_expiry',
       'record_payment_reconciliation_audit')
    ORDER BY p.proname
  `)).rows;
  assert.equal(functions.length, 7);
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
    body: JSON.stringify({ expectedShipping: "79.00", policyVersion: 1, ...body,
      expectedPrices: body.expectedPrices ?? Object.fromEntries((body.items ?? []).map((item) => [item.productId, "100.00"])),
      accessToken: body.accessToken ?? createHash("sha256").update(key.toLowerCase()).digest("hex") }),
  });
}

async function paymentFixture(pool, stock = [8], tierPrice = null) {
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
  return { f, token, order };
}

test("payment rejects changed bulk tiers and product prices before contacting Razorpay", async () => {
  const pool = appPool();
  try {
    const { f, token, order } = await paymentFixture(pool);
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
    assert.equal((await initiateRazorpayOrder(pool, order.id, token, provider)).amount, 37900);
    assert.equal(providerCalls, 1);
    const bulk = await paymentFixture(pool, [8], "90.00");
    assert.equal((await initiateRazorpayOrder(pool, bulk.order.id, bulk.token, provider)).amount, 34900);
    assert.equal(providerCalls, 2);
  } finally { await pool.end(); }
});

test("catalog updates wait for payment creation and changed prices are rejected before checkout", async () => {
  const pool = appPool();
  try {
    for (const change of ["price", "tier"]) {
      const { f, token, order } = await paymentFixture(pool);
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
    const { f, token, order } = await paymentFixture(pool);
    let providerOrder;
    await initiateRazorpayOrder(pool, order.id, token, {
      createOrder: async (receipt, amount) => (providerOrder = {
        id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR",
      }),
      findOrder: async () => providerOrder,
    });
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: providerOrder.id,
      amount: 37900, currency: "INR", captured: false };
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

test("failed payment retries require a current quote and provider reconciliation", async () => {
  const pool = appPool();
  try {
    const { token, order } = await paymentFixture(pool);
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
    assert.equal((await readGuestOrder(pool, order.id, token)).quote.total, "379.00");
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
    // The payment countdown moves between calls.
    assert.deepEqual({ ...await initiateRazorpayOrder(pool, order.id, token, provider), secondsLeft: initial.secondsLeft }, initial);
    assert.equal(creates, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS count FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].count, 1);
    assert.equal((await admin.query("SELECT total_amount::text FROM orders WHERE id = $1", [order.id])).rows[0].total_amount, "379.00");
  } finally { await pool.end(); }
});

test("missed capture webhook is recovered through provider reconciliation", async () => {
  const pool = appPool();
  try {
    const { token, order } = await paymentFixture(pool);
    let saved;
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: paymentId, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
    const { token, order } = await paymentFixture(pool);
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
    const { token, order } = await paymentFixture(pool);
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
    const { token, order } = await paymentFixture(pool);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => ({ ...saved, status: "paid" }),
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
    const { token, order } = await paymentFixture(pool);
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
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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

test("an abandoned payment window gives its stock back as soon as Razorpay confirms nothing was paid", async () => {
  const pool = appPool();
  try {
    const { token, order } = await paymentFixture(pool);
    let saved;
    let payments = [];
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async (receipt) => receipt === saved.receipt ? saved : null,
      orderPayments: async () => payments,
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    const status = async () => (await admin.query(
      "SELECT status FROM inventory_reservations WHERE order_id = $1", [order.id])).rows[0].status;
    const age = (minutes) => admin.query(
      `UPDATE inventory_reservations SET created_at = clock_timestamp() - interval '1 hour',
              expires_at = clock_timestamp() - $2 * interval '1 minute' WHERE order_id = $1`, [order.id, minutes]);
    await agePaymentInitiation(order.id);
    await releaseAbandonedPayments(pool, provider);
    assert.equal(await status(), "active", "still in its 15 minutes");
    await age(2);
    await releaseAbandonedPayments(pool, provider);
    assert.equal(await status(), "active", "a late payment can still arrive");
    await age(6);
    payments = [{ id: "pay_pending", orderId: saved.id, amount: saved.amount, currency: "INR", status: "authorized" }];
    await releaseAbandonedPayments(pool, provider);
    assert.equal(await status(), "active", "a payment is still in progress");
    await admin.query("UPDATE payment_reconciliation_runs SET started_at = clock_timestamp() - interval '6 minutes' WHERE order_id = $1", [order.id]);
    payments = [];
    await releaseAbandonedPayments(pool, provider);
    assert.equal(await status(), "expired");
  } finally { await pool.end(); }
});

test("an interrupted reconciliation is audited and retried only after its backoff", async () => {
  const pool = appPool();
  try {
    const { token, order } = await paymentFixture(pool);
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
    const { f, token, order } = await paymentFixture(pool);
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
    const { f, token, order } = await paymentFixture(pool);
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
    const { f, token, order } = await paymentFixture(pool);
    let saved;
    let pending = true;
    const capturedId = `pay_${randomBytes(8).toString("hex")}`;
    const authorizedId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [
        { id: capturedId, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" },
        ...(pending ? [{ id: authorizedId, orderId: saved.id, amount: 37900, currency: "INR", status: "authorized" }] : []),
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
    const payment = { id: capturedId, order_id: saved.id, amount: 37900, currency: "INR", status: "captured" };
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
    const { f, token, order } = await paymentFixture(pool);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
    const { token, order } = await paymentFixture(pool);
    let saved;
    let startLookup;
    let finishLookup;
    const started = new Promise((resolve) => { startLookup = resolve; });
    const gate = new Promise((resolve) => { finishLookup = resolve; });
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { startLookup(); await gate; return saved; },
      orderPayments: async () => [{ id: paymentId, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    await agePaymentInitiation(order.id);
    const automatic = reconcilePaymentAutomatically(pool, order.id, provider);
    await started;
    try {
      assert.equal(await reconcilePaymentAutomatically(pool, order.id, provider), null);
      await assert.rejects(reconcilePayment(pool, order.id, adminId, provider), /already in progress/i);
      const payment = { id: paymentId, order_id: saved.id, amount: 37900, currency: "INR", status: "captured" };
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
    const { token, order } = await paymentFixture(pool);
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
    const { token, order } = await paymentFixture(pool);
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
      orderPayments: async () => [{ id: oldPaymentId, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
        orderPayments: async () => [{ id: newPaymentId, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
    const { token, order } = await paymentFixture(pool);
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
    const { token, order } = await paymentFixture(pool);
    let saved;
    let startLookup;
    const started = new Promise((resolve) => { startLookup = resolve; });
    const gate = new Promise((resolve) => { finishLookup = resolve; });
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { startLookup(); await gate; return saved; },
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
    const { token, order } = await paymentFixture(pool);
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
    assert.equal(result.providerOrderId, saved.id);
    assert.equal(result.amount, 37900);
    assert.equal(creates, 1);
    assert.equal(checks, 1);
    assert.equal((await admin.query("SELECT provider_order_id FROM payment_attempts WHERE order_id = $1", [order.id])).rows[0].provider_order_id, saved.id);
  } finally { await pool.end(); }
});

test("Razorpay initiation and captured webhook are idempotent and use server totals", async () => {
  const pool = appPool();
  try {
    const { f, token, order } = await paymentFixture(pool);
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
    const request = new Request("https://store.example.test/api/public/checkout/payment", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "initiate", orderId: order.id, amount: 1 }),
    });
    const response = await handleRazorpayGuestRequest(request, pool, true, "key_test", "key-secret", provider);
    assert.equal(response.status, 200);
    const initiated = await response.json();
    assert.equal(initiated.amount, 37900);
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
    const payment = { id: paymentId, order_id: saved.id, status: "captured", amount: 37900, currency: "INR" };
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
    const { f, token, order } = await paymentFixture(pool);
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
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: providerOrder.id, status: "captured", amount: 37900, currency: "INR" };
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
    const { token, order } = await paymentFixture(pool);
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
    // The second attempt waits on the order lock, then reuses the first one.
    const second = settled(initiateRazorpayOrder(pool, order.id, token, provider));
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(calls, 1);
    complete();
    assert.equal((await first).providerOrderId, saved.id);
    assert.equal((await second).value?.providerOrderId, saved.id);
    assert.equal((await initiateRazorpayOrder(pool, order.id, token, provider)).providerOrderId, saved.id);
    assert.equal(calls, 1);
  } finally { await pool.end(); }
});

test("late capture does not move an already cancelled order backwards", async () => {
  const pool = appPool();
  try {
    const { token, order } = await paymentFixture(pool);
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
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 37900, currency: "INR" };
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
    const { token, order } = await paymentFixture(pool);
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
    await initiateRazorpayOrder(pool, other.order.id, other.token, {
      createOrder: async (receipt, amount) => ({ id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => { throw new Error("Unexpected provider lookup."); },
    });
    const otherConfirmation = await readPaymentConfirmation(pool, confirmationToken(other.token));
    assert.equal(otherConfirmation.orderNumber, other.order.orderNumber);
    assert.notEqual(otherConfirmation.orderNumber, order.orderNumber);
    assert.equal((await readPaymentConfirmation(pool, readToken)).orderNumber, order.orderNumber);
    const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 37900, currency: "INR" };
    assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret")).status, 200);
    assert.ok((await admin.query("SELECT revoked_at FROM guest_order_access WHERE order_id = $1", [order.id])).rows[0].revoked_at);
    const result = await readPaymentConfirmation(pool, readToken);
    assert.equal(result.orderNumber, order.orderNumber);
    assert.equal(result.status, "paid");
    assert.equal(result.paymentStatus, "captured");
    assert.equal(result.total, "379.00");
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
    const { f, token, order } = await paymentFixture(pool);
    let saved;
    const paymentId = `pay_${randomBytes(8).toString("hex")}`;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: paymentId, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
    };
    await initiateRazorpayOrder(pool, order.id, token, provider);
    const payment = { id: paymentId, order_id: saved.id, status: "captured", amount: 37900, currency: "INR" };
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
    const { f, token, order } = await paymentFixture(pool);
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
    payments = [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 37900, currency: "INR", status: "failed" }];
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
    const { f, token, order } = await paymentFixture(pool);
    let saved;
    const provider = {
      createOrder: async (receipt, amount) => (saved = { id: `order_${randomBytes(8).toString("hex")}`, receipt, amount, currency: "INR" }),
      findOrder: async () => saved,
      orderPayments: async () => [{ id: `pay_${randomBytes(8).toString("hex")}`, orderId: saved.id, amount: 37900, currency: "INR", status: "captured" }],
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
  const { order, token } = fixture;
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
  const payment = { id: `pay_${randomBytes(8).toString("hex")}`, order_id: saved.id, status: "captured", amount: 37900, currency: "INR" };
  assert.equal((await handleRazorpayWebhook(razorpayWebhook(`evt_${randomBytes(8).toString("hex")}`, "payment.captured", payment), pool, "webhook-secret")).status, 200);
  return { ...fixture, reservation };
}

test("late capture consumes protected expired stock once without extending it", async () => {
  const pool = appPool();
  try {
    const { f, order, reservation } = await lateStockFixture(pool, [8], false);
    await assert.rejects(reconcilePaidOrderStock(pool, order.id, adminId, false), /confirm that you have the items/i);
    const originalExpiry = (await admin.query("SELECT expires_at FROM inventory_reservations WHERE id = $1", [reservation])).rows[0].expires_at.getTime();
    const result = await Promise.all([
      reconcilePaidOrderStock(pool, order.id, adminId, true),
      reconcilePaidOrderStock(pool, order.id, adminId, true),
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
    assert.equal((await reconcilePaidOrderStock(pool, order.id, adminId, true)).outcome, "reconciled");
    const lines = (await admin.query(
      `SELECT location_id, quantity_delta FROM inventory_movements
       WHERE order_id = $1 AND movement_type = 'order_deduction' ORDER BY location_id`, [order.id])).rows;
    assert.equal(lines.length, 2);
    assert.equal(lines.reduce((sum, line) => sum - line.quantity_delta, 0), 3);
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
    const result = await reconcilePaidOrderStock(pool, order.id, adminId, true);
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
    assert.equal((await reconcilePaidOrderStock(pool, order.id, adminId, true)).outcome, "reconciled");
    assert.equal((await admin.query("SELECT status FROM orders WHERE id = $1", [order.id])).rows[0].status, "paid");
  } finally { await pool.end(); }
});

test("competing late allocation and reservation cannot oversell", async () => {
  const pool = appPool();
  try {
    const { f, order } = await lateStockFixture(pool, [1, 4], true);
    const other = await f.makeOrder(3, "paid");
    const [review, competing] = await Promise.all([
      reconcilePaidOrderStock(pool, order.id, adminId, true),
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

test("the admin can order products and change several at once, but not removed ones", async () => {
  const [a, b, gone] = [await publishedFixture(), await publishedFixture(), await publishedFixture()].map((f) => f.product);
  const read = async (id) =>
    (await admin.query("SELECT sort_order, publication_status, sales_status, updated_at FROM products WHERE id = $1", [id])).rows[0];
  await admin.query("UPDATE products SET removed_at = now(), publication_status = 'draft' WHERE id = $1", [gone]);
  const before = await read(a);
  assert.equal(before.sort_order, 0);
  await saveProductOrder(admin, [b, gone, a]);
  assert.deepEqual([(await read(b)).sort_order, (await read(a)).sort_order, (await read(gone)).sort_order], [1, 3, 0]);
  assert.deepEqual((await read(a)).updated_at, before.updated_at);

  assert.deepEqual(await setProductsActive(admin, [a, b, gone], adminId, false), { changed: 2 });
  assert.equal((await read(a)).sales_status, "discontinued");
  await admin.query("UPDATE products SET publication_status = 'draft' WHERE id = $1", [b]);
  assert.deepEqual(await setProductsActive(admin, [a, b, gone], adminId, true), { changed: 2 });
  for (const id of [a, b]) {
    const row = await read(id);
    assert.deepEqual([row.publication_status, row.sales_status], ["published", "available"]);
  }
  assert.equal((await read(gone)).publication_status, "draft");
  await assert.rejects(setProductsActive(admin, [gone], adminId, true), { status: 404 });
});

test("a guest order keeps the chosen colours and refuses invented ones", async () => {
  const f = await publishedFixture([6]);
  await admin.query("UPDATE products SET colours = '{Red,White}' WHERE id = $1", [f.product]);
  const pool = appPool();
  try {
    const place = (customisation) => handleGuestOrderRequest(orderRequest({
      details: guestDetails, items: [{ productId: f.product, quantity: 3, customisation }],
      expectedPrices: { [f.product]: "100.00" },
    }, randomUUID()), pool, true);
    assert.equal((await place({})).status, 409);
    assert.equal((await place({ colour: "Blue × 3" })).status, 409);
    const response = await place({ colour: "Red × 2, White × 1" });
    assert.equal(response.status, 201);
    const { rows: [saved] } = await admin.query(
      `SELECT i.product_name_snapshot AS name, p.name AS product, i.customisation_snapshot AS choice, i.quantity
       FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = $1`,
      [(await response.json()).id],
    );
    assert.equal(saved.name, `${saved.product} (Red × 2, White × 1)`);
    assert.deepEqual([saved.choice, saved.quantity], [{ colour: "Red × 2, White × 1" }, 3]);
  } finally { await pool.end(); }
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
      body: JSON.stringify({ details: guestDetails, items: body.items, accessToken: "a".repeat(64), expectedShipping: "79.00", policyVersion: 1 }),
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
    assert.equal(created.status, "pending_payment");
    assert.equal(created.paymentStatus, "created");
    const row = (await admin.query(
      `SELECT o.items_subtotal::text, o.shipping_amount, o.total_amount,
              p.amount, p.status AS payment_status, r.payment_attempt_id,
              p.id AS payment_id, i.unit_price_snapshot::text, i.line_total_snapshot::text,
              i.customisation_snapshot
       FROM orders o JOIN payment_attempts p ON p.order_id = o.id
       JOIN inventory_reservations r ON r.order_id = o.id JOIN order_items i ON i.order_id = o.id
       WHERE o.id = $1`, [created.id],
    )).rows[0];
    assert.deepEqual(row, { items_subtotal: "500.00", shipping_amount: "79.00", total_amount: "579.00",
      amount: "579.00", payment_status: "created", payment_attempt_id: row.payment_id,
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
    await admin.query("UPDATE orders SET status = 'pending_payment' WHERE id = $1", [order.id]);
    await admin.query("UPDATE payment_attempts SET status = 'created' WHERE order_id = $1", [order.id]);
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
    await admin.query("UPDATE orders SET status = 'pending_payment' WHERE id = $1", [f.order]);
    await admin.query("UPDATE payment_attempts SET status = 'created' WHERE order_id = $1", [f.order]);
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
    await admin.query("UPDATE orders SET status = 'pending_payment' WHERE id = $1", [captured.order]);
    await admin.query("UPDATE payment_attempts SET status = 'created' WHERE order_id = $1", [captured.order]);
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
    await admin.query("UPDATE orders SET status = 'pending_payment' WHERE id = $1", [f.order]);
    await admin.query("UPDATE payment_attempts SET status = 'created' WHERE order_id = $1", [f.order]);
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

const accountSecret = "a".repeat(40);
function accountPool() {
  const pool = appPool();
  return { ...pool, query: async (sql, values) => {
    const client = await pool.connect();
    try { return await client.query(sql, values); } finally { client.release(); }
  } };
}
const accountRequest = (body, token) => new Request("https://shop.example.test/api/public/account/x", {
  method: "POST", body: JSON.stringify(body),
  headers: { "Content-Type": "application/json", ...(token ? { Cookie: `other=1; beaulakrafts-account=${token}` } : {}) },
});

// Asks for a code, and returns the one that would have been emailed.
async function emailedCode(pool, email) {
  let code;
  await admin.query("UPDATE customer_login_codes SET created_at = created_at - interval '2 minutes' WHERE email = $1", [email]);
  const request = await sendSignInCode(pool, email, async (to, value) => { assert.equal(to, email); code = value; }, accountSecret);
  assert.match(code, /^\d{6}$/);
  return [request.id, code];
}
const otherCode = (code) => (code === "000000" ? "000001" : "000000");

async function accountOrder(email, paid, city = "Pune") {
  sequence++;
  const order = (await admin.query(
    `INSERT INTO orders (order_number, status, contact_name, contact_email, contact_phone_e164,
                         items_subtotal, shipping_amount, total_amount, paid_at)
     VALUES ($1, $2, 'Guest', $3, '+919999999999', 200, 0, 200, CASE WHEN $4 THEN now() END) RETURNING id`,
    [`order-${sequence}`, paid ? "paid" : "pending_payment", email, paid],
  )).rows[0].id;
  await admin.query(
    `INSERT INTO order_items (order_id, product_id, product_name_snapshot, sku_snapshot, unit_snapshot, quantity,
                              pricing_source, unit_price_snapshot, line_total_snapshot, product_snapshot)
     VALUES ($1, $2, 'Product', 'SKU', 'Piece', 2, 'product_price', 100, 200, '{}')`,
    [order, (await createFixture([1])).product],
  );
  await admin.query(
    `INSERT INTO order_addresses (order_id, address_type, recipient_name, phone_e164, address_line_1, city, state_or_union_territory, postal_code)
     VALUES ($1, 'shipping', 'Priya', '+919876543210', '1 Market Road', $2, 'Maharashtra', '411001')`, [order, city],
  );
  return (await admin.query("SELECT order_number FROM orders WHERE id = $1", [order])).rows[0].order_number;
}

test("customer sign-in codes work once, expire, and allow five tries", async () => {
  const pool = accountPool();
  const email = "codes@example.test";
  try {
    let [id, code] = await emailedCode(pool, email);
    const stored = (await admin.query("SELECT code_hash FROM customer_login_codes WHERE email = $1", [email])).rows[0].code_hash;
    assert.ok(!stored.includes(code));
    assert.equal(await signInWithCode(pool, "someone-else@example.test", id, code, accountSecret), null);
    assert.equal(await signInWithCode(pool, email, id, otherCode(code), accountSecret), null);
    const token = await signInWithCode(pool, email, id, code, accountSecret);
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.equal(await signInWithCode(pool, email, id, code, accountSecret), null, "used");
    assert.equal((await findAccount(pool, token)).email, email);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM customer_sessions WHERE token_hash = $1", [token])).rows[0].n, 0);
    await admin.query("UPDATE customer_sessions SET expires_at = now() - interval '1 second'");
    assert.equal(await findAccount(pool, token), null, "old session");

    [id, code] = await emailedCode(pool, email);
    assert.equal(await signInWithCode(pool, email, randomUUID(), code, accountSecret), null, "another page");
    await admin.query("UPDATE customer_login_codes SET expires_at = now() - interval '1 second' WHERE email = $1", [email]);
    assert.equal(await signInWithCode(pool, email, id, code, accountSecret), null, "expired");

    // Guesses arriving together still share the same five tries.
    [id, code] = await emailedCode(pool, email);
    const guesses = await Promise.all(Array.from({ length: 8 }, () => signInWithCode(pool, email, id, otherCode(code), accountSecret)));
    assert.ok(guesses.every((guess) => guess === null));
    assert.equal((await admin.query("SELECT max(attempts) AS n FROM customer_login_codes WHERE email = $1", [email])).rows[0].n, 5);
    assert.equal(await signInWithCode(pool, email, id, code, accountSecret), null, "too many tries");

    // A stranger asking for a code and guessing it doesn't spoil the customer's own code.
    await admin.query("DELETE FROM customer_login_codes WHERE email = $1", [email]);
    const [mine, myCode] = await emailedCode(pool, email);
    const [theirs] = await emailedCode(pool, email);
    for (let guess = 0; guess < 5; guess++) await signInWithCode(pool, email, theirs, otherCode(myCode), accountSecret);
    assert.match(await signInWithCode(pool, email, mine, myCode, accountSecret), /^[0-9a-f]{64}$/);

    [id, code] = await emailedCode(pool, email);
    const together = await Promise.all(Array.from({ length: 4 }, () => signInWithCode(pool, email, id, code, accountSecret)));
    assert.equal(together.filter(Boolean).length, 1, "one code, one sign-in");
  } finally {
    await pool.end();
  }
});

test("customer sign-in codes are limited for each email and for the shop", async () => {
  const pool = accountPool();
  const sent = [];
  const send = async (email) => { sent.push(email); };
  try {
    await admin.query("DELETE FROM customer_login_codes");
    const burst = await Promise.all(Array.from({ length: 4 }, () => sendSignInCode(pool, "limit@example.test", send, accountSecret)));
    assert.deepEqual(burst.map((result) => typeof result === "string" ? result : "sent").sort(), ["sent", "wait", "wait", "wait"]);
    for (let count = 1; count < 5; count++) await emailedCode(pool, "limit@example.test");
    await admin.query("UPDATE customer_login_codes SET created_at = created_at - interval '2 minutes'");
    assert.equal(await sendSignInCode(pool, "limit@example.test", send, accountSecret), "wait", "five an hour");
    await admin.query(
      `INSERT INTO customer_login_codes (email, code_hash, expires_at)
       SELECT 'filler' || n || '@example.test', 'x', now() FROM generate_series(1, 45) n`,
    );
    assert.equal(await sendSignInCode(pool, "new@example.test", send, accountSecret), "busy");
    await admin.query("DELETE FROM customer_login_codes WHERE email = 'filler1@example.test'");
    let warnings = 0;
    await sendSignInCode(pool, "new@example.test", send, accountSecret, () => { warnings++; });
    assert.equal(warnings, 1, "the owner hears about it near the limit");
    sent.pop();
    assert.equal(sent.length, 1);
    await admin.query("DELETE FROM customer_login_codes");

    // A failed email doesn't make the customer wait.
    const failed = await handleSendCode(accountRequest({ email: "Fail@Example.test" }), pool, async () => { throw new Error("down"); }, accountSecret);
    assert.equal(failed.status, 503);
    const known = await handleSendCode(accountRequest({ email: "guest@example.test" }), pool, send, accountSecret);
    const unknown = await handleSendCode(accountRequest({ email: " Fail@Example.test " }), pool, send, accountSecret);
    assert.equal(sent.at(-1), "fail@example.test");
    const shown = async (response) => [response.status, (await response.text()).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, "id")];
    assert.deepEqual(await shown(known), await shown(unknown), "never says who is a customer");
    assert.equal((await handleSendCode(accountRequest({ email: "not an email" }), pool, send, accountSecret)).status, 400);
  } finally {
    await pool.end();
  }
});

test("an account shows only its own paid orders, and deleting it keeps them", async () => {
  const pool = accountPool();
  try {
    const mine = await accountOrder(" Priya@Example.test ", true);
    await accountOrder("priya@example.test", false, "Unpaid city");
    const theirs = await accountOrder("rahul@example.test", true, "Delhi");
    const tokens = {};
    for (const email of ["priya@example.test", "rahul@example.test"]) {
      const [requestId, code] = await emailedCode(pool, email);
      const response = await handleSignIn(accountRequest({ email, code, requestId }), pool, accountSecret);
      const cookie = response.headers.get("set-cookie");
      assert.match(cookie, /; HttpOnly; SameSite=Lax; Secure$/);
      tokens[email] = /=([0-9a-f]{64});/.exec(cookie)[1];
    }
    const [priya, rahul] = [tokens["priya@example.test"], tokens["rahul@example.test"]];
    const orders = await accountOrders(pool, (await findAccount(pool, priya)).email);
    assert.deepEqual(orders.map(({ orderNumber }) => orderNumber), [mine]);
    assert.equal(orders[0].items[0].lineTotal, "200.00");
    assert.deepEqual((await accountOrders(pool, "rahul@example.test")).map(({ orderNumber }) => orderNumber), [theirs]);
    assert.equal((await lastOrderDetails(pool, "priya@example.test")).deliveryCity, "Pune");

    const details = { name: " Priya ", mobile: "098765 43210", deliveryLine1: "1 Market Road", deliveryLine2: "",
      deliveryCity: "Pune", deliveryState: "Maharashtra", deliveryPin: "411001" };
    assert.equal((await handleSaveDetails(accountRequest(details), pool)).status, 401);
    const wrong = await handleSaveDetails(accountRequest({ ...details, deliveryPin: "12" }, priya), pool);
    assert.equal(wrong.status, 400);
    assert.deepEqual(Object.keys((await wrong.json()).errors), ["deliveryPin"]);
    // An email or id in the request can't reach another customer's account.
    assert.equal((await handleSaveDetails(accountRequest({ ...details, email: "rahul@example.test",
      id: (await findAccount(pool, rahul)).id }, priya), pool)).status, 200);
    assert.deepEqual((await findAccount(pool, priya)).details, { ...details, name: "Priya", mobile: "+919876543210" });
    assert.equal((await findAccount(pool, rahul)).details, null);
    assert.equal((await handleSaveDetails(accountRequest({ remove: true }, priya), pool)).status, 200);
    assert.equal((await findAccount(pool, priya)).details, null);

    assert.equal((await handleSignOut(accountRequest({}, rahul), pool)).status, 200);
    assert.equal(await findAccount(pool, rahul), null);
    assert.equal((await handleDeleteAccount(accountRequest({}, rahul), pool)).status, 401);
    assert.equal((await handleDeleteAccount(accountRequest({}, priya), pool)).status, 200);
    assert.equal(await findAccount(pool, priya), null);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM customer_accounts WHERE email = 'priya@example.test'")).rows[0].n, 0);
    assert.equal((await accountOrders(pool, "priya@example.test")).length, 1, "orders stay");
  } finally {
    await pool.end();
  }
});

test("one visitor gets only part of the shop's sign-in codes", async () => {
  const pool = appPool();
  const ask = (ip) => checkCheckoutRateLimit(pool, { ip, secret: accountSecret, kind: "codeEmail" });
  const later = (time) => admin.query("UPDATE checkout_rate_limits SET window_started_at = window_started_at - $1::interval WHERE scope LIKE 'codeEmail:%'", [time]);
  try {
    for (let count = 0; count < 8; count++) assert.equal((await ask("203.0.113.1")).allowed, true);
    const refused = await ask("203.0.113.1");
    assert.equal(refused.allowed, false, "eight an hour");
    assert.ok(refused.retryAfter > 3000);
    assert.equal((await ask("203.0.113.2")).allowed, true, "other visitors are not affected");
    await later("61 minutes");
    let allowed = 0;
    for (let count = 0; count < 8; count++) if ((await ask("203.0.113.1")).allowed) allowed++;
    assert.equal(allowed, 6, "fifteen a day, counting the refused one");
    await later("1 day");
    assert.equal((await ask("203.0.113.1")).allowed, true);
  } finally { await pool.end(); }
});

test("one visitor can hold stock with only a few unpaid orders", async () => {
  const pool = appPool();
  const visitor = "b".repeat(64);
  try {
    const f = await publishedFixture();
    await admin.query("UPDATE inventory_balances SET quantity_on_hand = 500 WHERE product_id = $1", [f.product]);
    const body = { details: guestDetails, items: [{ productId: f.product, quantity: 5 }], expectedPrices: { [f.product]: "100.00" } };
    const place = (who = visitor, key = randomUUID()) => handleGuestOrderRequest(orderRequest(body, key), pool, true, who);
    const together = await Promise.all(Array.from({ length: 5 }, () => place()));
    assert.deepEqual(together.map(({ status }) => status).sort(), [201, 201, 201, 403, 403], "three at once");
    const refused = await (await place()).json();
    assert.equal(refused.code, "unpaid_limit");
    const key = randomUUID();
    assert.equal((await place("c".repeat(64), key)).status, 201, "other visitors can order");
    assert.equal((await place("c".repeat(64), key)).status, 200, "a repeat of the same order is not a new one");

    const orders = `SELECT substr(scope, 14)::uuid FROM checkout_rate_limits WHERE subject_hash = '${visitor}'`;
    const free = () => admin.query(`UPDATE inventory_reservations SET status = 'released', resolved_at = now() WHERE status = 'active' AND order_id IN (${orders})`);
    await free();
    for (let count = 0; count < 3; count++) assert.equal((await place()).status, 201);
    await free();
    assert.equal((await place()).status, 403, "six unpaid a day");
    await admin.query(`UPDATE orders SET paid_at = now(), status = 'paid' WHERE id IN (${orders})`);
    assert.equal((await place()).status, 201, "paid orders don't count");
  } finally { await pool.end(); }
});

test("the customer accounts migration can be undone and applied again", async () => {
  const migration = require("../migrations/20261220180000_customer_accounts.js");
  for (const step of ["down", "up"]) {
    await admin.query("BEGIN");
    for (const sql of (() => { const list = []; migration[step]({ sql: (text) => list.push(text) }); return list; })()) await admin.query(sql);
    await admin.query("COMMIT");
  }
  assert.equal((await admin.query("SELECT to_regclass('public.customer_sessions') IS NOT NULL AS there")).rows[0].there, true);
});
