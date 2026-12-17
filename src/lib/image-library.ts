import "server-only";

import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { deleteImageRecord, listImages } from "@/lib/image-library-core";
import { ProductCatalogError } from "@/lib/product-input";
import {
  deleteProductImageObject,
  getProductImageUrl,
  uploadProductImage,
} from "@/lib/product-media";
import type { LibraryImage } from "@/app/admin/images/library-image";

export async function getImageLibrary(): Promise<LibraryImage[]> {
  await requireAdmin();
  await requirePermission("products.view");
  return (await listImages(db)).map(({ objectKey, ...image }) => ({
    ...image,
    url: getProductImageUrl(objectKey),
  }));
}

export async function addLibraryImage(request: Request): Promise<LibraryImage> {
  const { adminUserId } = await requireAdmin();
  await requirePermission("products.update");
  const file = (await request.formData()).get("image");
  if (!file || typeof file === "string") {
    throw new ProductCatalogError(400, "Choose a photo to upload.");
  }
  const uploaded = await uploadProductImage(file);
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO media_assets (
         bucket_name, object_key, original_filename, content_type,
         byte_size, checksum_sha256, uploaded_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        uploaded.bucketName,
        uploaded.objectKey,
        uploaded.originalFilename,
        uploaded.contentType,
        uploaded.byteSize,
        uploaded.checksumSha256,
        adminUserId,
      ],
    );
    return {
      id: result.rows[0].id,
      name: uploaded.originalFilename,
      url: getProductImageUrl(uploaded.objectKey),
      products: [],
    };
  } catch (error) {
    await deleteProductImageObject(uploaded.objectKey, uploaded.bucketName).catch(
      (cleanupError) => console.error("An unsaved photo was left in storage.", cleanupError),
    );
    throw error;
  }
}

export async function removeLibraryImage(imageId: string) {
  await requireAdmin();
  await requirePermission("products.update");
  const { bucketName, objectKey } = await deleteImageRecord(db, imageId);
  // The photo is already gone from the library; a leftover file is harmless.
  await deleteProductImageObject(objectKey, bucketName).catch((error) =>
    console.error("A deleted photo was left in storage.", { objectKey, error }),
  );
  return { id: imageId };
}
