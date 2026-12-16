import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const migration = require("../migrations/20261212070000_prepare_guest_checkout.js");
const originalOrders = require("../migrations/20261205225500_orders_payment_core.js");
const originalHistory = require("../migrations/20261205225700_webhooks_history_refunds.js");
const originalProtection = require("../migrations/20261205230100_history_protection.js");

function sqlFor(module, direction = "up") {
  const statements = [];
  module[direction]({ sql: (sql) => statements.push(sql) });
  assert.equal(statements.length, 1);
  return statements[0];
}

const up = sqlFor(migration);
const down = sqlFor(migration, "down");
const normalise = (value) => value.replace(/\s+/g, " ").trim();

function checkStatuses(sql, name) {
  const column = name === "orders_status_check" || name === "payment_attempts_status_check"
    ? "status" : name.includes("previous") ? "previous_status" : "new_status";
  const check = `CHECK\\s*\\(${column}\\s+IN\\s*\\(([^)]*)\\)\\)`;
  const match = sql.match(new RegExp(`CONSTRAINT\\s+${name}\\s+${check}`)) ??
    sql.match(new RegExp(check));
  assert.ok(match, `${name} status constraint`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]).sort();
}

function functionBody(sql, name) {
  const match = sql.match(new RegExp(
    `FUNCTION\\s+(?:public\\.)?${name}\\(\\)[\\s\\S]*?AS\\s*\\$\\$([\\s\\S]*?)\\$\\$;`,
  ));
  assert.ok(match, `${name} function`);
  return normalise(match[1]);
}

function columnGrants(sql, verb) {
  const grants = new Map();
  const expression = new RegExp(
    `${verb}\\s+INSERT\\s*\\(([^)]+)\\)\\s+ON\\s+public\\.(\\w+)\\s+(?:TO|FROM)\\s+beaulakrafts_app\\s*;`,
    "g",
  );
  for (const match of sql.matchAll(expression)) {
    assert.equal(grants.has(match[2]), false);
    grants.set(match[2], match[1].split(",").map((column) => column.trim()).sort());
  }
  return grants;
}

test("pending shipping preserves existing statuses and history constraints", () => {
  const orders = sqlFor(originalOrders);
  const history = sqlFor(originalHistory);
  const oldOrderStatuses = checkStatuses(orders, "orders_status_check");
  const oldPaymentStatuses = checkStatuses(orders.slice(orders.indexOf("CREATE TABLE payment_attempts")), "payment_attempts_status_check");
  const oldPrevious = checkStatuses(history, "order_status_history_previous_status_check");
  const oldNew = checkStatuses(history, "order_status_history_new_status_check");
  assert.deepEqual(checkStatuses(up, "orders_status_check"), [...oldOrderStatuses, "pending_shipping"].sort());
  assert.deepEqual(checkStatuses(up, "payment_attempts_status_check"), [...oldPaymentStatuses, "awaiting_shipping"].sort());
  assert.deepEqual(checkStatuses(up, "order_status_history_previous_status_check"), [...oldPrevious, "pending_shipping"].sort());
  assert.deepEqual(checkStatuses(up, "order_status_history_new_status_check"), [...oldNew, "pending_shipping"].sort());
  assert.deepEqual(checkStatuses(down, "orders_status_check"), oldOrderStatuses);
  assert.deepEqual(checkStatuses(down, "payment_attempts_status_check"), oldPaymentStatuses);
  assert.deepEqual(checkStatuses(down, "order_status_history_previous_status_check"), oldPrevious);
  assert.deepEqual(checkStatuses(down, "order_status_history_new_status_check"), oldNew);
});

test("unquoted orders and payment attempts require null amounts and cannot carry provider identifiers", () => {
  const sql = normalise(up);
  assert.match(sql, /shipping_amount IS NULL AND total_amount IS NULL AND status IN \('pending_shipping', 'payment_failed', 'expired_payment', 'cancelled'\)/);
  assert.match(sql, /shipping_amount IS NOT NULL AND total_amount IS NOT NULL AND status <> 'pending_shipping' AND total_amount = items_subtotal \+ shipping_amount/);
  assert.match(sql, /amount IS NULL AND status IN \('awaiting_shipping', 'failed', 'expired'\) AND provider_order_id IS NULL AND provider_payment_id IS NULL AND checkout_signature_verified_at IS NULL AND captured_at IS NULL/);
  assert.match(sql, /amount IS NOT NULL AND status <> 'awaiting_shipping'/);
});

test("financial snapshots can only receive their first quote on the corresponding state transition", () => {
  const order = functionBody(up, "protect_order_record");
  const payment = functionBody(up, "protect_payment_attempt_record");
  assert.match(order, /OLD.status = 'pending_shipping' AND NEW.status = 'pending_payment' AND OLD.shipping_amount IS NULL AND OLD.total_amount IS NULL AND NEW.shipping_amount IS NOT NULL AND NEW.total_amount IS NOT NULL/);
  assert.match(payment, /OLD.status = 'awaiting_shipping' AND NEW.status = 'created' AND OLD.amount IS NULL AND NEW.amount IS NOT NULL/);
  const original = sqlFor(originalProtection);
  assert.equal(functionBody(down, "protect_order_record"), functionBody(original, "protect_order_record"));
  assert.equal(functionBody(down, "protect_payment_attempt_record"), functionBody(original, "protect_payment_attempt_record"));
});

test("reservation items can be split by location and rollback guards incompatible records", () => {
  assert.match(normalise(up), /ADD PRIMARY KEY \(reservation_id, order_item_id, location_id\)/);
  assert.match(normalise(down), /GROUP BY reservation_id, order_item_id HAVING count\(\*\) > 1/);
  assert.match(normalise(down), /ADD PRIMARY KEY \(reservation_id, order_item_id\)/);
  assert.match(normalise(down), /previous_status = 'pending_shipping' OR new_status = 'pending_shipping'/);
  assert.match(down, /RAISE EXCEPTION 'Cannot roll back guest checkout preparation while incompatible records exist'/);
});

test("new checkout grants are column-limited and exactly reversed without revoking existing grants", () => {
  const expected = new Map(Object.entries({
    orders: "order_number status contact_name contact_email contact_phone_e164 items_subtotal shipping_amount total_amount",
    order_addresses: "order_id address_type recipient_name phone_e164 email address_line_1 address_line_2 city state_or_union_territory postal_code",
    order_items: "order_id product_id product_name_snapshot sku_snapshot unit_snapshot quantity pricing_source unit_price_snapshot line_total_snapshot product_snapshot customisation_snapshot",
    payment_attempts: "order_id idempotency_key status amount",
    inventory_reservations: "payment_attempt_id",
  }).map(([table, columns]) => [table, columns.split(" ").sort()]));
  assert.deepEqual(columnGrants(up, "GRANT"), expected);
  assert.deepEqual(columnGrants(down, "REVOKE"), expected);
  assert.equal((up.match(/\bGRANT\b/g) ?? []).length, expected.size);
  assert.equal((down.match(/\bREVOKE\b/g) ?? []).length, expected.size);
});
