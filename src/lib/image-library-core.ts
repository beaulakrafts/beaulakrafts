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
  // Other places on the website that show it, such as the home page top photo.
  places: string[];
};

// Every saved photo, newest first, with the products and website places that show it.
export async function listImages(client: Queryable): Promise<LibraryImageRow[]> {
  const result = await client.query(
    `SELECT asset.id, asset.object_key, asset.original_filename,
            COALESCE(
              array_agg(DISTINCT p.name) FILTER (WHERE p.removed_at IS NULL AND p.id IS NOT NULL),
              '{}'
            ) AS products,
            ARRAY(
              SELECT place FROM (
              SELECT CASE
                WHEN w.content_key = 'homepage' AND m.slot_key = 'hero-mobile' THEN 'Home page top photo (phones)'
                WHEN w.content_key = 'homepage' THEN 'Home page top photo (computers)'
                WHEN w.content_key = 'homepage.draft' THEN 'Home page draft (not published)'
                WHEN w.content_key = 'season' THEN 'Christmas photo'
                ELSE 'Website content'
              END
              FROM website_content_media AS m
              JOIN website_content AS w ON w.id = m.website_content_id
              WHERE m.media_asset_id = asset.id
                AND NOT (
                  w.content_key = 'homepage.draft' AND EXISTS (
                    SELECT 1 FROM website_content_media AS live
                    JOIN website_content AS lw ON lw.id = live.website_content_id
                    WHERE lw.content_key = 'homepage' AND live.media_asset_id = asset.id
                  )
                )
              UNION
              SELECT 'Category cover: ' || c.name
              FROM categories AS c
              WHERE c.cover_media_id = asset.id
              ) AS used_in (place)
              ORDER BY 1
            ) AS places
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
    places: row.places as string[],
  }));
}

export async function findImage(client: Queryable, imageId: string) {
  const result = isUuid(imageId)
    ? await client.query(
        "SELECT object_key, content_type, original_object_key FROM media_assets WHERE id = $1",
        [imageId],
      )
    : { rows: [] };
  if (!result.rows.length) throw new ProductCatalogError(404, "The photo was not found.");
  return {
    objectKey: result.rows[0].object_key as string,
    contentType: result.rows[0].content_type as string,
    // The untouched upload, which the photo editor opens so edits start clean.
    originalObjectKey: (result.rows[0].original_object_key as string | null) ?? null,
  };
}

// Only the label changes: the file, its address and its products stay the same.
export async function renameImage(client: Queryable, imageId: string, value: unknown) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) throw new ProductCatalogError(400, "Enter a name for the photo.");
  if (name.length > 255) throw new ProductCatalogError(400, "Use 255 characters or fewer for the name.");
  const result = isUuid(imageId)
    ? await client.query(
        "UPDATE media_assets SET original_filename = $2 WHERE id = $1 RETURNING id",
        [imageId, name],
      )
    : { rows: [] };
  if (!result.rows.length) throw new ProductCatalogError(404, "The photo was not found.");
  return { id: imageId, name };
}

// Products point at the saved photo, so every one that uses it gets the new version.
export async function replaceImageFile(
  client: Queryable,
  imageId: string,
  file: {
    bucketName: string; objectKey: string; contentType: string; byteSize: number; checksumSha256: string;
    originalObjectKey?: string | null; protectionVersion?: number;
  },
) {
  const result = await client.query(
    `UPDATE media_assets
     SET bucket_name = $2, object_key = $3, content_type = $4,
         byte_size = $5, checksum_sha256 = $6,
         original_object_key = $7, protection_version = $8
     WHERE id = $1
     RETURNING id`,
    [
      imageId, file.bucketName, file.objectKey, file.contentType, file.byteSize, file.checksumSha256,
      file.originalObjectKey ?? null, file.protectionVersion ?? 0,
    ],
  );
  if (!result.rows.length) throw new ProductCatalogError(404, "The photo was not found.");
}

// A photo still shown somewhere is kept, so deleting one never leaves a gap.
// Products that were removed let go of it. Run in a transaction, so a refusal undoes that.
export async function deleteImageRecord(client: Queryable, imageId: string) {
  if (!isUuid(imageId)) throw new ProductCatalogError(404, "The photo was not found.");
  await client.query("SET CONSTRAINTS ALL DEFERRED", []);
  await client.query(
    `UPDATE products AS p
     SET main_image_id = (
       SELECT other.id FROM product_images AS other
       WHERE other.product_id = p.id AND other.media_asset_id <> $1
       ORDER BY other.display_order LIMIT 1
     )
     FROM product_images AS image
     WHERE image.id = p.main_image_id AND image.media_asset_id = $1 AND p.removed_at IS NOT NULL`,
    [imageId],
  );
  await client.query(
    `DELETE FROM product_images AS image
     USING products AS p
     WHERE p.id = image.product_id AND image.media_asset_id = $1 AND p.removed_at IS NOT NULL`,
    [imageId],
  );
  const result = await client.query(
    `DELETE FROM media_assets AS asset
     WHERE asset.id = $1
       AND NOT EXISTS (
         SELECT 1 FROM product_images AS image WHERE image.media_asset_id = asset.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM website_content_media AS media WHERE media.media_asset_id = asset.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM categories AS c WHERE c.cover_media_id = asset.id
       )
     RETURNING asset.bucket_name, asset.object_key, asset.original_object_key`,
    [imageId],
  );
  if (result.rows.length === 1) {
    return {
      bucketName: result.rows[0].bucket_name as string,
      objectKey: result.rows[0].object_key as string,
      originalObjectKey: (result.rows[0].original_object_key as string | null) ?? null,
    };
  }
  const existing = await client.query(`SELECT id FROM media_assets WHERE id = $1`, [imageId]);
  throw existing.rows.length
    ? new ProductCatalogError(409, "This photo is used by a product, on your home page, as a category cover or in your Christmas theme, so it was kept.")
    : new ProductCatalogError(404, "This photo has already been deleted. Reload the page.");
}
