import type { StockQueryClient } from "./inventory-validation.ts";

type TransactionClient = StockQueryClient & { release: (discard?: boolean) => void };
export type CheckoutPool = { connect: () => Promise<TransactionClient> };

export async function checkoutTransaction<T>(
  pool: CheckoutPool,
  work: (client: TransactionClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // Never hand an unfinished transaction to the next customer.
      broken = true;
      console.error("Checkout transaction rollback failed.", rollbackError);
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
