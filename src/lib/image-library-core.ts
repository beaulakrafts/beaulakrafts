import { isUuid } from "./inventory-validation.ts";
import { ProductCatalogError } from "./product-input.ts";

type Queryable = {
  query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

export type LibraryImageRow = {
  id: string;
  name: string;
  objectKey: string;
  products: string[];
};

// Every saved photo, newest first, with the products that show it.
export async function listImages(client: Queryable): Promise<LibraryImageRow[]> {
  const result = await client.query(
    `SELECT asset.id, asset.object_key, asset.original_filename,
            COALESCE(
              array_agg(DISTINCT p.name) FILTER (WHERE p.removed_at IS NULL AND p.id IS NOT NULL),
              '{}'
            ) AS products
     FROM media_assets AS asset
     LEFT JOIN product_images AS image ON image.media_asset_id = asset.id
     LEFT JOIN products AS p ON p.id = image.product_id
     GROUP BY asset.id
     ORDER BY asset.created_at DESC, asset.id`,
    [],
  );
  return result.rows.map((row) => ({
    id: row.id as string,
    name: (row.original_filename as string | null) ?? "Photo",
    objectKey: row.object_key as string,
    products: row.products as string[],
  }));
}

// A photo still shown somewhere is kept, so deleting one never leaves a gap.
export async function deleteImageRecord(client: Queryable, imageId: string) {
  if (!isUuid(imageId)) throw new ProductCatalogError(404, "The photo was not found.");
  const result = await client.query(
    `DELETE FROM media_assets AS asset
     WHERE asset.id = $1
       AND NOT EXISTS (
         SELECT 1 FROM product_images AS image WHERE image.media_asset_id = asset.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM website_content_media AS media WHERE media.media_asset_id = asset.id
       )
     RETURNING asset.bucket_name, asset.object_key`,
    [imageId],
  );
  if (result.rows.length === 1) {
    return {
      bucketName: result.rows[0].bucket_name as string,
      objectKey: result.rows[0].object_key as string,
    };
  }
  const existing = await client.query(`SELECT id FROM media_assets WHERE id = $1`, [imageId]);
  throw existing.rows.length
    ? new ProductCatalogError(409, "This photo is used by a product, by one you removed, or in your Christmas theme, so it was kept.")
    : new ProductCatalogError(404, "This photo has already been deleted. Reload the page.");
}
