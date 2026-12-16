import type { StockQueryClient } from "./inventory-validation.ts";
import { OrderValidationError } from "./order-validation.ts";
import { mergeStoredSettings } from "./settings-validation.ts";

// Stops new orders from customers who still had the shop open when it closed.
// Orders that already exist can still be paid.
export async function assertShopOpen(client: StockQueryClient) {
  const result = await client.query("SELECT value FROM store_settings WHERE setting_key = 'closure'", []);
  const { closure } = mergeStoredSettings({ closure: result.rows[0]?.value });
  if (closure.closed) {
    throw new OrderValidationError(`The shop is closed right now. ${closure.message}`, 409);
  }
}
