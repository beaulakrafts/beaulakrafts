import { isUuid } from "./inventory-validation.ts";
import { ProductCatalogError } from "./product-input.ts";

type Queryable = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// An archived product leaves the shop but keeps its photos, price and stock.
// It comes back as it was: on sale if it was on sale, hidden if it was hidden.
export async function setProductArchived(
  client: Queryable,
  productId: string,
  adminUserId: string,
  archived: boolean,
) {
  if (!isUuid(productId)) throw new ProductCatalogError(404, "The product was not found.");
  const result = await client.query(
    `UPDATE products
     SET sales_status = $3, updated_by = $2, updated_at = now()
     WHERE id = $1 AND removed_at IS NULL
     RETURNING publication_status`,
    [productId, adminUserId, archived ? "discontinued" : "available"],
  );
  if (result.rows.length !== 1) {
    throw new ProductCatalogError(404, "The product was not found. Reload the page.");
  }
  return { id: productId, inShop: !archived && result.rows[0].publication_status === "published" };
}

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

export function readProductIds(body: unknown): string[] {
  const ids = (body as { ids?: unknown } | null)?.ids;
  if (
    !Array.isArray(ids) || !ids.length || ids.length > 1000 ||
    !ids.every(isUuid) || new Set(ids).size !== ids.length
  ) {
    throw new ProductCatalogError(400, "The list of products is invalid. Reload the page and try again.");
  }
  return ids;
}

// Unlike restoring one product, making products active also puts drafts on sale.
export async function setProductsActive(
  client: Queryable,
  productIds: string[],
  adminUserId: string,
  active: boolean,
) {
  const result = await client.query(
    `UPDATE products
     SET ${active ? "publication_status = 'published', sales_status = 'available'" : "sales_status = 'discontinued'"},
         updated_by = $2, updated_at = now()
     WHERE id = ANY($1::uuid[]) AND removed_at IS NULL
     RETURNING id`,
    [productIds, adminUserId],
  );
  if (!result.rows.length) {
    throw new ProductCatalogError(404, "The products were not found. Reload the page.");
  }
  return { changed: result.rows.length };
}

// The products themselves don't change, so updated_at is left alone.
export async function saveProductOrder(client: Queryable, productIds: string[]) {
  await client.query(
    `UPDATE products AS p
     SET sort_order = placed.position
     FROM unnest($1::uuid[]) WITH ORDINALITY AS placed(id, position)
     WHERE p.id = placed.id AND p.removed_at IS NULL`,
    [productIds],
  );
  return { saved: true };
}
