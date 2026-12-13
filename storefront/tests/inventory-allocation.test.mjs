import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  deductReservedStock,
  releaseOrderStock,
  reserveOrderStock,
} from "../src/lib/order-fulfilment-core.ts";

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const key = (product, location) => `${product}:${location}`;
const require = createRequire(import.meta.url);

class MockLocationLocks {
  constructor() {
    this.readers = 0;
    this.writer = false;
    this.waiters = [];
  }

  acquire(mode) {
    return new Promise((resolve) => {
      this.waiters.push({ mode, resolve });
      this.drain();
    });
  }

  drain() {
    if (this.writer) return;
    while (this.waiters.length) {
      const next = this.waiters[0];
      if (next.mode === "exclusive" && this.readers) return;
      this.waiters.shift();
      if (next.mode === "exclusive") this.writer = true;
      else this.readers++;
      next.resolve(() => {
        if (next.mode === "exclusive") this.writer = false;
        else this.readers--;
        this.drain();
      });
      if (this.writer) return;
    }
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  return {
    orders: {
      first: { id: "first", status: "paid", order_number: "1" },
      second: { id: "second", status: "paid", order_number: "2" },
    },
    items: {
      first: [{ id: "item1", product_id: "product", quantity: 5 }],
      second: [{ id: "item2", product_id: "product", quantity: 5 }],
    },
    locations: { a: true, b: true, main: true },
    balances: {},
    reservations: [],
    lines: [],
    movements: [],
  };
}

// Serializes allocation transactions and models the location advisory lock.
// This does not model PostgreSQL snapshots or row-lock behavior.
class MockPool {
  constructor(state) {
    this.state = state;
    this.queue = Promise.resolve();
    this.locks = [];
    this.locationLocks = new MockLocationLocks();
    this.locationLockOrder = [];
  }

  async deactivate(id, afterLock = async () => {}) {
    const release = await this.locationLocks.acquire("exclusive");
    try {
      await afterLock();
      if (Object.entries(this.state.balances).some(([balanceId, balance]) =>
        balanceId.split(":")[1] === id && balance.reserved > 0)) {
        throw new Error("Cannot deactivate a location with reserved stock");
      }
      this.state.locations[id] = false;
    } finally {
      release();
    }
  }

  async tx(work) {
    const previous = this.queue;
    let unlock;
    this.queue = new Promise((resolve) => { unlock = resolve; });
    await previous;
    const snapshot = structuredClone(this.state);
    let releaseLocations;
    const client = {
      query: async (sql, params = []) => {
        const q = sql.replace(/\s+/g, " ").trim();
        const s = this.state;
        if (q.startsWith("SELECT id, status, order_number, paid_at FROM orders")) {
          assert.match(q, /FOR UPDATE/);
          return { rows: s.orders[params[0]] ? [s.orders[params[0]]] : [] };
        }
        if (q.startsWith("SELECT id, status, payment_attempt_id, expires_at")) {
          return { rows: s.reservations.filter((r) => r.order_id === params[0] &&
            ["active", "confirmed"].includes(r.status)).slice(0, 1) };
        }
        if (q.startsWith("SELECT 1 FROM inventory_reservations")) {
          return { rows: s.reservations.some((r) => r.id === params[0] && r.status === "active" && !r.is_expired) ? [{}] : [] };
        }
        if (q.startsWith("SELECT id, product_id, quantity FROM order_items")) {
          return { rows: [...(s.items[params[0]] ?? [])].sort((a, b) =>
            compare(a.product_id, b.product_id) || compare(a.id, b.id)) };
        }
        if (q.startsWith("SELECT b.product_id, b.location_id FROM inventory_balances")) {
          assert.match(q, /ORDER BY b\.product_id, b\.location_id/);
          return { rows: Object.entries(s.balances)
            .filter(([id]) => {
              const [product, location] = id.split(":");
              return params[0].includes(product) && s.locations[location];
            })
            .map(([id]) => {
              const [product_id, location_id] = id.split(":");
              return { product_id, location_id };
            })
            .sort((a, b) => compare(a.product_id, b.product_id) || compare(a.location_id, b.location_id)) };
        }
        if (q.startsWith("SELECT public.lock_active_inventory_locations(")) {
          releaseLocations = await this.locationLocks.acquire("shared");
          this.locationLockOrder.push(...[...params[0]].sort(compare));
          if (this.afterLocationsLocked) await this.afterLocationsLocked();
          return { rows: params[0].filter((id) => this.state.locations[id])
            .sort(compare).map((id) => ({ id })) };
        }
        if (q.startsWith("SELECT b.quantity_on_hand, b.quantity_reserved")) {
          assert.match(q, /FOR UPDATE OF b/);
          this.locks.push(key(params[0], params[1]));
          const balance = s.balances[key(params[0], params[1])];
          return { rows: balance && s.locations[params[1]]
            ? [{ quantity_on_hand: balance.onHand, quantity_reserved: balance.reserved }] : [] };
        }
        if (q.startsWith("INSERT INTO inventory_reservations")) {
          const reservation = {
            id: `reservation${s.reservations.length + 1}`,
            order_id: params[0], payment_attempt_id: params[1] ?? null,
            status: "active", is_expired: false,
          };
          s.reservations.push(reservation);
          return { rows: [{ id: reservation.id }] };
        }
        if (q.startsWith("INSERT INTO inventory_reservation_items")) {
          if (this.failSecondLine && s.lines.length === 1) throw new Error("reservation item insert failed");
          s.lines.push({ reservation_id: params[0], order_id: params[1], order_item_id: params[2],
            location_id: params[3], product_id: params[4], quantity: params[5] });
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_reserved = quantity_reserved +")) {
          s.balances[key(params[1], params[0])].reserved += params[2];
          return { rows: [] };
        }
        if (q.startsWith("SELECT order_item_id, location_id, product_id, quantity")) {
          return { rows: s.lines.filter((line) => line.reservation_id === params[0]).sort((a, b) =>
            compare(a.product_id, b.product_id) || compare(a.location_id, b.location_id) ||
            compare(a.order_item_id, b.order_item_id)) };
        }
        if (q.startsWith("SELECT quantity_on_hand, quantity_reserved FROM inventory_balances")) {
          this.locks.push(key(params[1], params[0]));
          const balance = s.balances[key(params[1], params[0])];
          return { rows: balance ? [{ quantity_on_hand: balance.onHand, quantity_reserved: balance.reserved }] : [] };
        }
        if (q.startsWith("SELECT 1 FROM inventory_movements")) {
          return { rows: s.movements.some((m) => m.order === params[0] && m.type === "order_deduction") ? [{}] : [] };
        }
        if (q.startsWith("SELECT d.location_id, d.product_id, d.order_item_id")) {
          const deductions = s.movements.filter((m) => m.order === params[0] && m.type === "order_deduction");
          return { rows: deductions.map((m) => ({
            location_id: m.location, product_id: m.product, order_item_id: m.item,
            deducted: -m.quantity, invalid_deduction: false,
            returned: s.movements.filter((r) => r.order === m.order && r.item === m.item &&
              r.product === m.product && r.location === m.location && r.type === "return")
              .reduce((sum, r) => sum + r.quantity, 0),
            invalid_returns: 0,
          })).sort((a, b) => compare(a.product_id, b.product_id) || compare(a.location_id, b.location_id)) };
        }
        if (q.startsWith("INSERT INTO inventory_movements")) {
          const deduction = q.includes("'order_deduction'");
          const movement = { type: deduction ? "order_deduction" : "return", location: params[0],
            product: params[1], quantity: params[2], order: params[4], item: params[5],
            idempotencyKey: params[deduction ? 7 : 6] };
          if (s.movements.some((m) => m.idempotencyKey === movement.idempotencyKey)) throw new Error("duplicate key");
          s.movements.push(movement);
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_on_hand = $3, quantity_reserved")) {
          const balance = s.balances[key(params[1], params[0])];
          balance.onHand = params[2];
          balance.reserved -= params[3];
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_reserved = quantity_reserved -")) {
          s.balances[key(params[1], params[0])].reserved -= params[2];
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_balances SET quantity_on_hand = $3")) {
          s.balances[key(params[1], params[0])].onHand = params[2];
          return { rows: [] };
        }
        if (q.startsWith("UPDATE inventory_reservations SET status =")) {
          const reservation = s.reservations.find((r) => r.id === params[0]);
          reservation.status = q.includes("'confirmed'") ? "confirmed" : "released";
          return { rows: q.includes("RETURNING id") ? [{ id: reservation.id }] : [] };
        }
        throw new Error(`Unexpected SQL: ${q}`);
      },
    };
    try {
      return await work(client);
    } catch (error) {
      const locations = this.state.locations;
      this.state = snapshot;
      this.state.locations = locations;
      throw error;
    } finally {
      if (releaseLocations) releaseLocations();
      unlock();
    }
  }
}

test("allocates a single active location and links a guest reservation", async () => {
  const state = fixture();
  state.balances[key("product", "main")] = { onHand: 8, reserved: 2 };
  const pool = new MockPool(state);
  const result = await pool.tx((c) => reserveOrderStock(c, "first", { paymentAttemptId: "payment" }));
  assert.equal(result.created, true);
  assert.equal(pool.state.reservations[0].payment_attempt_id, "payment");
  assert.deepEqual(pool.state.lines.map(({ location_id, quantity }) => [location_id, quantity]), [["main", 5]]);
  assert.deepEqual(pool.state.balances[key("product", "main")], { onHand: 8, reserved: 7 });
  assert.equal((await pool.tx((c) => reserveOrderStock(c, "first", { paymentAttemptId: "payment" }))).created, false);
  await assert.rejects(pool.tx((c) => reserveOrderStock(c, "first", { paymentAttemptId: "other" })), /different payment attempt/);
});

test("allocates, deducts and returns split stock once at each original location", async () => {
  const state = fixture();
  state.balances[key("product", "b")] = { onHand: 8, reserved: 4 };
  state.balances[key("product", "a")] = { onHand: 3, reserved: 1 };
  const pool = new MockPool(state);
  await pool.tx((c) => reserveOrderStock(c, "first"));
  assert.deepEqual(pool.locks, ["product:a", "product:b"]);
  assert.deepEqual(pool.state.lines.map(({ location_id, quantity }) => [location_id, quantity]), [["a", 2], ["b", 3]]);
  await pool.tx((c) => deductReservedStock(c, "first", "admin"));
  assert.equal((await pool.tx((c) => deductReservedStock(c, "first", "admin"))).deducted, false);
  assert.deepEqual(pool.state.balances, {
    "product:b": { onHand: 5, reserved: 4 }, "product:a": { onHand: 1, reserved: 1 },
  });
  assert.equal((await pool.tx((c) => releaseOrderStock(c, "first", "admin", "cancel"))).returned, 5);
  assert.equal((await pool.tx((c) => releaseOrderStock(c, "first", "admin", "retry"))).returned, 0);
  assert.deepEqual(pool.state.balances, {
    "product:b": { onHand: 8, reserved: 4 }, "product:a": { onHand: 3, reserved: 1 },
  });
  assert.deepEqual(pool.state.movements.map((m) => [m.type, m.location]), [
    ["order_deduction", "a"], ["order_deduction", "b"], ["return", "a"], ["return", "b"],
  ]);
});

test("rejects insufficient aggregate active stock without reserving any", async () => {
  const state = fixture();
  state.balances[key("product", "a")] = { onHand: 2, reserved: 1 };
  state.balances[key("product", "b")] = { onHand: 3, reserved: 0 };
  const pool = new MockPool(state);
  await assert.rejects(pool.tx((c) => reserveOrderStock(c, "first")), /4 available, 5 needed/);
  assert.equal(pool.state.reservations.length, 0);
  assert.equal(pool.state.lines.length, 0);
  assert.deepEqual(pool.state.balances, state.balances);
});

test("ignores inactive locations", async () => {
  const state = fixture();
  state.locations.a = false;
  state.balances[key("product", "a")] = { onHand: 20, reserved: 0 };
  state.balances[key("product", "b")] = { onHand: 5, reserved: 0 };
  const pool = new MockPool(state);
  await pool.tx((c) => reserveOrderStock(c, "first"));
  assert.deepEqual(pool.locks, ["product:b"]);
  assert.equal(pool.state.lines[0].location_id, "b");
});

test("mock concurrent orders cannot reserve the same available stock", async () => {
  const state = fixture();
  state.balances[key("product", "a")] = { onHand: 3, reserved: 0 };
  state.balances[key("product", "b")] = { onHand: 4, reserved: 0 };
  const pool = new MockPool(state);
  const results = await Promise.allSettled([
    pool.tx((c) => reserveOrderStock(c, "first")),
    pool.tx((c) => reserveOrderStock(c, "second")),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.equal(pool.state.reservations.length, 1);
  assert.equal(pool.state.lines.reduce((sum, line) => sum + line.quantity, 0), 5);
});

test("mock concurrent retries for the same order reuse the reservation", async () => {
  const state = fixture();
  state.balances[key("product", "a")] = { onHand: 5, reserved: 0 };
  const pool = new MockPool(state);
  const results = await Promise.all([
    pool.tx((c) => reserveOrderStock(c, "first", { paymentAttemptId: "payment" })),
    pool.tx((c) => reserveOrderStock(c, "first", { paymentAttemptId: "payment" })),
  ]);
  assert.deepEqual(results.map((result) => result.created), [true, false]);
  assert.equal(pool.state.reservations.length, 1);
  assert.equal(pool.state.balances[key("product", "a")].reserved, 5);
});

test("rolls back all locations when saving a reservation fails", async () => {
  const state = fixture();
  state.balances[key("product", "a")] = { onHand: 2, reserved: 0 };
  state.balances[key("product", "b")] = { onHand: 3, reserved: 0 };
  const pool = new MockPool(state);
  pool.failSecondLine = true;
  await assert.rejects(pool.tx((c) => reserveOrderStock(c, "first")), /insert failed/);
  assert.deepEqual(pool.state.reservations, []);
  assert.deepEqual(pool.state.lines, []);
  assert.deepEqual(pool.state.balances, {
    "product:a": { onHand: 2, reserved: 0 }, "product:b": { onHand: 3, reserved: 0 },
  });
});

test("locks all requested products and locations in deterministic order", async () => {
  const state = fixture();
  state.items.first = [
    { id: "item2", product_id: "z", quantity: 1 },
    { id: "item1", product_id: "a", quantity: 2 },
  ];
  state.balances = {
    "z:b": { onHand: 1, reserved: 0 }, "a:b": { onHand: 1, reserved: 0 },
    "z:a": { onHand: 1, reserved: 0 }, "a:a": { onHand: 1, reserved: 0 },
  };
  const pool = new MockPool(state);
  await pool.tx((c) => reserveOrderStock(c, "first"));
  assert.deepEqual(pool.locationLockOrder, ["a", "b"]);
  assert.deepEqual(pool.locks, ["a:a", "a:b", "z:a", "z:b"]);
  assert.deepEqual(pool.state.lines.map(({ product_id, location_id, quantity }) =>
    [product_id, location_id, quantity]), [["a", "a", 1], ["a", "b", 1], ["z", "a", 1]]);
});

test("mock deactivation waits for allocation and rejects its reserved location", async () => {
  const state = fixture();
  state.balances[key("product", "a")] = { onHand: 5, reserved: 0 };
  const pool = new MockPool(state);
  const locked = deferred();
  const proceed = deferred();
  pool.afterLocationsLocked = async () => { locked.resolve(); await proceed.promise; };
  const allocation = pool.tx((c) => reserveOrderStock(c, "first"));
  await locked.promise;
  let deactivationFinished = false;
  const deactivation = pool.deactivate("a").then(
    () => { deactivationFinished = true; return null; },
    (error) => { deactivationFinished = true; return error; },
  );
  await new Promise(setImmediate);
  assert.equal(deactivationFinished, false);
  proceed.resolve();
  await allocation;
  assert.match((await deactivation).message, /reserved stock/);
  assert.equal(pool.state.locations.a, true);
  assert.equal(pool.state.balances[key("product", "a")].reserved, 5);
});

test("mock allocation waits for deactivation and excludes the location", async () => {
  const state = fixture();
  state.balances[key("product", "a")] = { onHand: 5, reserved: 0 };
  const pool = new MockPool(state);
  const locked = deferred();
  const proceed = deferred();
  const deactivation = pool.deactivate("a", async () => { locked.resolve(); await proceed.promise; });
  await locked.promise;
  let allocationFinished = false;
  const allocation = pool.tx((c) => reserveOrderStock(c, "first")).then(
    () => { allocationFinished = true; return null; },
    (error) => { allocationFinished = true; return error; },
  );
  await new Promise(setImmediate);
  assert.equal(allocationFinished, false);
  proceed.resolve();
  await deactivation;
  assert.match((await allocation).message, /not enough stock/i);
  assert.equal(pool.state.locations.a, false);
  assert.equal(pool.state.reservations.length, 0);
  assert.equal(pool.state.balances[key("product", "a")].reserved, 0);
});

test("location guard migration uses restricted functions and reversible locking triggers", () => {
  const migration = require("../migrations/20261212080000_guard_inventory_location_deactivation.js");
  let up = "";
  let down = "";
  migration.up({ sql: (sql) => { up = sql; } });
  migration.down({ sql: (sql) => { down = sql; } });
  assert.match(up, /SECURITY DEFINER\s+SET search_path = pg_catalog/g);
  assert.match(up, /pg_advisory_xact_lock_shared\(1112169281, 1280262987\)/);
  assert.match(up, /pg_advisory_xact_lock\(1112169281, 1280262987\)/);
  assert.match(up, /ORDER BY l\.id\s+FOR SHARE/);
  assert.match(up, /ORDER BY b\.product_id\s+FOR UPDATE/);
  assert.match(up, /quantity_reserved > 0/);
  assert.match(up, /current_setting\('transaction_isolation'\) <> 'read committed'/);
  assert.match(up, /REVOKE ALL ON FUNCTION public\.lock_active_inventory_locations\(uuid\[\]\) FROM PUBLIC/);
  assert.match(up, /GRANT EXECUTE ON FUNCTION public\.lock_active_inventory_locations\(uuid\[\]\) TO beaulakrafts_app/);
  assert.doesNotMatch(up, /GRANT UPDATE/i);
  for (const name of ["serialize_inventory_location_activation", "prevent_reserved_location_deactivation"]) {
    assert.match(up, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\(\\) FROM PUBLIC`));
  }
  for (const name of ["inventory_locations_prevent_reserved_deactivation", "inventory_locations_serialize_activation"]) {
    assert.match(down, new RegExp(`DROP TRIGGER ${name}`));
  }
  for (const name of ["prevent_reserved_location_deactivation", "serialize_inventory_location_activation", "lock_active_inventory_locations"]) {
    assert.match(down, new RegExp(`DROP FUNCTION public\\.${name}\\(`));
  }
});

test("reuses an existing MAIN reservation and releases it at MAIN", async () => {
  const state = fixture();
  state.balances[key("product", "main")] = { onHand: 8, reserved: 5 };
  state.reservations.push({ id: "legacy", order_id: "first", status: "active", is_expired: false, payment_attempt_id: null });
  state.lines.push({ reservation_id: "legacy", order_id: "first", order_item_id: "item1",
    location_id: "main", product_id: "product", quantity: 5 });
  const pool = new MockPool(state);
  assert.deepEqual(await pool.tx((c) => reserveOrderStock(c, "first")), { reservationId: "legacy", created: false });
  await assert.rejects(pool.deactivate("main"), /reserved stock/);
  assert.equal((await pool.tx((c) => releaseOrderStock(c, "first", "admin", "cancel"))).released, true);
  assert.equal(pool.state.balances[key("product", "main")].reserved, 0);
  assert.equal(pool.state.balances[key("product", "main")].onHand, 8);
  await pool.deactivate("main");
  assert.equal(pool.state.locations.main, false);
});
