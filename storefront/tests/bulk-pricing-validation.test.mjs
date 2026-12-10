import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BulkPricingConflictError,
  isValidOriginalTierIds,
  syncBulkPricingTiers,
} from "../src/lib/bulk-pricing.ts";

test("a product with more than 20 tiers can retire excess tiers without losing IDs", async () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    id: `${(index + 10).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
    minimum_quantity: index + 1,
    maximum_quantity: index + 1,
    unit_price: "80.00",
    is_active: true,
  }));
  const originalIds = rows.map((row) => row.id.toUpperCase());
  const normalizedIds = originalIds.map((id) => id.toLowerCase());
  assert.equal(isValidOriginalTierIds(originalIds), true);

  const client = {
    async query(statement, parameters) {
      if (statement.trimStart().startsWith("SELECT")) {
        return { rows: rows.filter((row) => row.is_active) };
      }
      if (statement.trimStart().startsWith("UPDATE")) {
        const retired = rows.filter((row) => parameters[1].includes(row.id));
        for (const row of retired) row.is_active = false;
        return { rows: retired.map((row) => ({ id: row.id })) };
      }
      throw new Error("Unexpected tier mutation");
    },
  };
  const retained = rows.slice(0, 20).map((row) => ({
    minimumQuantity: row.minimum_quantity,
    maximumQuantity: row.maximum_quantity,
    unitPrice: row.unit_price,
  }));

  await syncBulkPricingTiers(client, "product", normalizedIds, retained);
  assert.deepEqual(
    rows.filter((row) => row.is_active).map((row) => row.id),
    normalizedIds.slice(0, 20),
  );
  assert.deepEqual(
    rows.filter((row) => !row.is_active).map((row) => row.id),
    normalizedIds.slice(20),
  );
  assert.equal(rows.length, 25);

  await assert.rejects(
    syncBulkPricingTiers(client, "product", normalizedIds, retained),
    BulkPricingConflictError,
  );
  assert.equal(rows.filter((row) => row.is_active).length, 20);
});

test("original tier IDs must remain valid and unique, ignoring case", () => {
  const id = "0000000a-0000-4000-8000-000000000000";
  assert.equal(isValidOriginalTierIds([]), true);
  assert.equal(isValidOriginalTierIds([id, id.toUpperCase()]), false);
  assert.equal(isValidOriginalTierIds([id, "invalid"]), false);
  assert.equal(isValidOriginalTierIds([id, 1]), false);
  assert.equal(isValidOriginalTierIds(null), false);
});
