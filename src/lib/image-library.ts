import "server-only";

import { revalidatePath } from "next/cache";
import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { deleteImageRecord, findImage, listImages, renameImage, replaceImageFile } from "@/lib/image-library-core";
import { ProductCatalogError } from "@/lib/product-input";
import {
  ProductMediaError,
  deleteProductImageObject,
  getProductImageUrl,
  uploadProductImage,
  type UploadedProductImage,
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

async function uploadFromForm(request: Request) {
  const file = (await request.formData()).get("image");
  if (!file || typeof file === "string") {
    throw new ProductCatalogError(400, "Choose a photo to upload.");
  }
  return uploadProductImage(file);
}

async function discardUpload({ objectKey, bucketName }: UploadedProductImage) {
  await deleteProductImageObject(objectKey, bucketName).catch((error) =>
    console.error("An unsaved photo was left in storage.", error),
  );
}

export async function addLibraryImage(request: Request): Promise<LibraryImage> {
  const { adminUserId } = await requireAdmin();
  await requirePermission("products.update");
  const uploaded = await uploadFromForm(request);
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
      places: [],
    };
  } catch (error) {
    await discardUpload(uploaded);
    throw error;
  }
}

// The browser may only edit a photo that comes from this site, so it is passed through here.
export async function openLibraryImage(imageId: string): Promise<Response> {
  await requireAdmin();
  await requirePermission("products.update");
  const { objectKey, contentType } = await findImage(db, imageId);
  const photo = await fetch(getProductImageUrl(objectKey), {
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!photo?.ok) {
    throw new ProductMediaError(502, "The photo could not be opened. Please try again.");
  }
  return new Response(photo.body, {
    headers: { "Content-Type": contentType, "Cache-Control": "private, no-store" },
  });
}

// The earlier file stays in storage: open pages and saved baskets may still show it.
export async function replaceLibraryImage(imageId: string, request: Request) {
  await requireAdmin();
  await requirePermission("products.update");
  await findImage(db, imageId);
  const uploaded = await uploadFromForm(request);
  try {
    await replaceImageFile(db, imageId, uploaded);
  } catch (error) {
    await discardUpload(uploaded);
    throw error;
  }
  revalidatePath("/", "layout");
  return { id: imageId, url: getProductImageUrl(uploaded.objectKey) };
}

export async function renameLibraryImage(imageId: string, input: unknown) {
  await requireAdmin();
  await requirePermission("products.update");
  return renameImage(db, imageId, (input as { name?: unknown } | null)?.name);
}

export async function removeLibraryImage(imageId: string) {
  await requireAdmin();
  await requirePermission("products.update");
  const client = await db.connect();
  let deleted;
  try {
    await client.query("BEGIN");
    deleted = await deleteImageRecord(client, imageId);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  const { bucketName, objectKey } = deleted;
  // The photo is already gone from the library; a leftover file is harmless.
  await deleteProductImageObject(objectKey, bucketName).catch((error) =>
    console.error("A deleted photo was left in storage.", { objectKey, error }),
  );
  return { id: imageId };
}
