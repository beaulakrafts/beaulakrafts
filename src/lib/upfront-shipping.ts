import type { StockQueryClient } from "./inventory-validation.ts";
import { DEFAULT_SETTINGS, parseDeliveryFee } from "./settings-validation.ts";

// The flat delivery charge the shop owner sets in admin Settings.
export async function currentDeliveryFee(client: StockQueryClient): Promise<string> {
  const result = await client.query(
    "SELECT value->>'deliveryFee' AS fee FROM store_settings WHERE setting_key = 'storefront'", [],
  );
  return parseDeliveryFee(result.rows[0]?.fee) ?? DEFAULT_SETTINGS.storefront.deliveryFee;
}

export async function upfrontShipping(client: StockQueryClient, orderId: string) {
  const result = await client.query(
    "SELECT amount::text FROM order_upfront_shipping WHERE order_id = $1", [orderId],
  );
  return result.rows.length === 1 ? { amount: result.rows[0].amount as string } : null;
}
