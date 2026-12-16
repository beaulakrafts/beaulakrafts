import type { StockQueryClient } from "./inventory-validation.ts";

type TransactionClient = StockQueryClient & { release: () => void };
export type CheckoutPool = { connect: () => Promise<TransactionClient> };

export async function checkoutTransaction<T>(
  pool: CheckoutPool,
  work: (client: TransactionClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Checkout transaction rollback failed.", rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}
