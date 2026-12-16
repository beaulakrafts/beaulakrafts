import type { PoolClient } from "pg";

export type ProductInputTier = {
  minimumQuantity: number;
  maximumQuantity: number | null;
  unitPrice: string;
};

type ActiveTier = {
  id: string;
  minimum_quantity: number;
  maximum_quantity: number | null;
  unit_price: string;
};

export class BulkPricingConflictError extends Error {
  constructor() {
    super("Bulk pricing changed while you were editing. Reload the page and try again.");
    this.name = "BulkPricingConflictError";
  }
}

export function isValidOriginalTierIds(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const id of value) {
    if (
      typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ||
      ids.has(id.toLowerCase())
    ) {
      return false;
    }
    ids.add(id.toLowerCase());
  }
  return true;
}

function tierKey(minimum: number, maximum: number | null, price: string) {
  const [whole, fraction = ""] = price.split(".");
  const normalizedPrice = `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(2, "0")}`;
  return JSON.stringify([minimum, maximum, normalizedPrice]);
}

export async function syncBulkPricingTiers(
  client: Pick<PoolClient, "query">,
  productId: string,
  originalTierIds: string[],
  submittedTiers: ProductInputTier[],
) {
  const result = await client.query<ActiveTier>(
    `SELECT id, minimum_quantity, maximum_quantity, unit_price::text
     FROM bulk_pricing_tiers
     WHERE product_id = $1 AND is_active
     FOR UPDATE`,
    [productId],
  );
  const currentIds = result.rows.map((tier) => tier.id).sort();
  const originalIds = [...originalTierIds].sort();
  if (
    currentIds.length !== originalIds.length ||
    currentIds.some((id, index) => id !== originalIds[index])
  ) {
    throw new BulkPricingConflictError();
  }

  const existingByValue = new Map(
    result.rows.map((tier) => [
      tierKey(tier.minimum_quantity, tier.maximum_quantity, tier.unit_price),
      tier,
    ]),
  );
  const retainedIds = new Set<string>();
  const newTiers: ProductInputTier[] = [];

  for (const tier of submittedTiers) {
    const existing = existingByValue.get(
      tierKey(tier.minimumQuantity, tier.maximumQuantity, tier.unitPrice),
    );
    if (existing) {
      retainedIds.add(existing.id);
    } else {
      newTiers.push(tier);
    }
  }

  const retiredIds = currentIds.filter((id) => !retainedIds.has(id));
  if (retiredIds.length) {
    const retired = await client.query(
      `UPDATE bulk_pricing_tiers SET is_active = false
       WHERE product_id = $1 AND is_active AND id = ANY($2::uuid[])
       RETURNING id`,
      [productId, retiredIds],
    );
    if (retired.rows.length !== retiredIds.length) {
      throw new BulkPricingConflictError();
    }
  }

  for (const tier of newTiers) {
    await client.query(
      `INSERT INTO bulk_pricing_tiers (
         product_id, minimum_quantity, maximum_quantity, unit_price
       )
       VALUES ($1, $2, $3, $4)`,
      [productId, tier.minimumQuantity, tier.maximumQuantity, tier.unitPrice],
    );
  }
}
