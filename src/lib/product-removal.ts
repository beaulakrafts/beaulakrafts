import { isUuid } from "./inventory-validation.ts";
import { ProductCatalogError } from "./product-input.ts";

type Queryable = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// Removed products stay in the database because past orders and stock movements
// refer to them, but the shop and the admin lists no longer show them.
export async function removeProduct(client: Queryable, productId: string, adminUserId: string) {
  if (!isUuid(productId)) throw new ProductCatalogError(404, "The product was not found.");
  const result = await client.query(
    `UPDATE products
     SET removed_at = now(), removed_by = $2, publication_status = 'draft',
         updated_by = $2, updated_at = now()
     WHERE id = $1 AND removed_at IS NULL
     RETURNING id`,
    [productId, adminUserId],
  );
  if (result.rows.length !== 1) {
    throw new ProductCatalogError(404, "This product has already been removed. Reload the page.");
  }
  return { id: productId };
}
