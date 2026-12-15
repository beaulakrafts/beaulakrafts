import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import type { StockQueryClient } from "./inventory-validation.ts";
import { OrderValidationError } from "./order-validation.ts";

export type RateCarrier = {
  rate: (input: { pickupPin: string; destinationPin: string; chargeableWeightGrams: number }) =>
    Promise<{ amount: string; chargeableWeightGrams: number }>;
};
type Item = { productId: string; quantity: number };
export type PackedLine = Item & { weightG: string; lengthCm: string; widthCm: string; heightCm: string };
export type UpfrontQuote = {
  amount: string; chargeableWeightGrams: number; pickupPin: string; destinationPin: string; lines: PackedLine[];
};

// Adds up every unit's packed weight and volume. The courier charges whichever is
// larger: gross grams, or length x width x height in cm divided by 5.
export async function packedOrder(client: StockQueryClient, items: Item[]) {
  const result = await client.query(
    `SELECT id, name, packed_weight_g::text, packed_length_cm::text, packed_width_cm::text, packed_height_cm::text
     FROM products WHERE id = ANY($1::uuid[])`,
    [items.map((item) => item.productId)],
  );
  const byId = new Map(result.rows.map((row) => [(row.id as string).toLowerCase(), row]));
  const missing: string[] = [];
  const lines: PackedLine[] = [];
  let gross = 0;
  let volumetric = 0;
  for (const item of items) {
    const row = byId.get(item.productId.toLowerCase());
    if (!row) throw new OrderValidationError("A product is no longer available.", 409);
    const values = [row.packed_weight_g, row.packed_length_cm, row.packed_width_cm, row.packed_height_cm].map(Number);
    if (row.packed_weight_g == null || values.some((value) => !Number.isFinite(value) || value <= 0)) {
      missing.push(row.name as string);
      continue;
    }
    gross += values[0] * item.quantity;
    volumetric += values[1] * values[2] * values[3] / 5 * item.quantity;
    lines.push({
      productId: item.productId.toLowerCase(), quantity: item.quantity, weightG: row.packed_weight_g as string,
      lengthCm: row.packed_length_cm as string, widthCm: row.packed_width_cm as string,
      heightCm: row.packed_height_cm as string,
    });
  }
  if (missing.length) {
    throw new OrderValidationError(
      `We can't work out shipping for ${missing.join(", ")} yet. Please contact us to order.`, 409);
  }
  // Rounding first stops binary fractions from adding a stray gram.
  const grams = Math.ceil(Number(Math.max(gross, volumetric).toFixed(4)));
  if (!Number.isSafeInteger(grams) || grams < 1 || grams > 2_147_483_647) {
    throw new OrderValidationError("This order is too large to ship in one parcel. Please contact us.", 409);
  }
  return { chargeableWeightGrams: grams, lines };
}

export async function quoteUpfrontShipping(
  pool: CheckoutPool, items: Item[], destinationPin: string, carrier: RateCarrier,
): Promise<UpfrontQuote> {
  const { pickupPin, packed } = await checkoutTransaction(pool, async (client) => {
    const pickup = await client.query(
      "SELECT pickup_pincode FROM delhivery_pickup_settings WHERE singleton AND is_active",
    );
    if (pickup.rows.length !== 1) {
      throw new OrderValidationError("Shipping is not set up yet. Please contact us to order.", 409);
    }
    return { pickupPin: pickup.rows[0].pickup_pincode as string, packed: await packedOrder(client, items) };
  });
  const rate = await carrier.rate({ pickupPin, destinationPin, chargeableWeightGrams: packed.chargeableWeightGrams });
  if (!/^\d{1,10}\.\d{2}$/.test(rate.amount) || Number(rate.amount) <= 0) {
    throw new OrderValidationError("Delhivery returned an invalid price. Please try again.", 503);
  }
  return { amount: rate.amount, pickupPin, destinationPin, ...packed };
}

export async function upfrontShipping(client: StockQueryClient, orderId: string) {
  const result = await client.query(
    "SELECT amount::text FROM order_upfront_shipping WHERE order_id = $1", [orderId],
  );
  return result.rows.length === 1 ? { amount: result.rows[0].amount as string } : null;
}
