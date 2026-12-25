import "server-only";

import { revalidatePath } from "next/cache";
import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { deleteImageRecord, findImage, listImages, renameImage, replaceImageFile } from "@/lib/image-library-core";
import { ProductCatalogError } from "@/lib/product-input";
import {
  ProductMediaError,
  deletePhotoFiles,
  deleteProductImageObject,
  getProductImageUrl,
  listStoredKeys,
  putStoredPhoto,
  readStoredPhoto,
  uploadProductImage,
  type UploadedProductImage,
} from "@/lib/product-media";
import type { LibraryImage } from "@/app/admin/images/library-image";
import { PROTECTION_VERSION } from "@/lib/photo-config";
import { loadPhotos, needsProtection, protectBatch, type PhotoStorage } from "@/lib/photo-protection-run";

const storedPhotos: PhotoStorage = {
  get: async (key) => (await readStoredPhoto(key))?.bytes ?? null,
  put: putStoredPhoto,
  remove: (key) => deleteProductImageObject(key),
  list: () => listStoredKeys("products/"),
};

// How many saved photos still need their new copy (photos from before 25 December).
export async function countUnprotectedPhotos(): Promise<number> {
  await requireAdmin();
  await requirePermission("products.view");
  return (await loadPhotos(db)).filter(needsProtection).length;
}

// Gives older photos the new copy: at most 1600px, WebP, no hidden details,
// with the untouched file kept as the private original. Three at a time.
export async function protectExistingPhotos() {
  await requireAdmin();
  await requirePermission("products.update");
  const result = await protectBatch(db, storedPhotos, 3);
  if (result.protectedNow) revalidatePath("/", "layout");
  return result;
}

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

async function discardUpload({ objectKey, originalObjectKey, bucketName }: UploadedProductImage) {
  await deletePhotoFiles(bucketName, [objectKey, originalObjectKey]).catch((error) =>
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
         byte_size, checksum_sha256, uploaded_by,
         original_object_key, protection_version
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        uploaded.bucketName,
        uploaded.objectKey,
        uploaded.originalFilename,
        uploaded.contentType,
        uploaded.byteSize,
        uploaded.checksumSha256,
        adminUserId,
        uploaded.originalObjectKey,
        PROTECTION_VERSION,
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

// The photo editor opens the untouched original, so edits start from the full-quality file.
export async function openLibraryImage(imageId: string): Promise<Response> {
  await requireAdmin();
  await requirePermission("products.update");
  const { objectKey, originalObjectKey } = await findImage(db, imageId);
  const photo = await readStoredPhoto(originalObjectKey ?? objectKey);
  if (!photo) {
    throw new ProductMediaError(502, "The photo could not be opened. Please try again.");
  }
  return new Response(new Uint8Array(photo.bytes), {
    headers: { "Content-Type": photo.contentType, "Cache-Control": "private, no-store" },
  });
}

// The earlier file stays in storage: open pages and saved baskets may still show it.
export async function replaceLibraryImage(imageId: string, request: Request) {
  await requireAdmin();
  await requirePermission("products.update");
  await findImage(db, imageId);
  const uploaded = await uploadFromForm(request);
  try {
    await replaceImageFile(db, imageId, { ...uploaded, protectionVersion: PROTECTION_VERSION });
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
  const { bucketName, objectKey, originalObjectKey } = deleted;
  // The photo is already gone from the library; a leftover file is harmless.
  await deletePhotoFiles(bucketName, [objectKey, originalObjectKey]).catch((error) =>
    console.error("A deleted photo was left in storage.", { objectKey, error }),
  );
  return { id: imageId };
}
