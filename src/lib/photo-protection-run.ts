import { createHash, randomUUID } from "node:crypto";
import { makePublicCopy } from "./photo-processing.ts";
import { PROTECTION_VERSION } from "./photo-config.ts";

type Queryable = { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
export type PhotoStorage = {
  get: (key: string) => Promise<Buffer | null>;
  put: (key: string, body: Buffer, contentType: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
  list: () => Promise<string[]>;
};
type Photo = {
  id: string; object_key: string; content_type: string;
  original_object_key: string | null; protection_version: number;
};

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export async function loadPhotos(db: Queryable): Promise<Photo[]> {
  return (await db.query(
    `SELECT id, object_key, content_type, original_object_key, protection_version
     FROM media_assets ORDER BY created_at, id`,
  )).rows as Photo[];
}

export const needsProtection = (photo: Photo) => photo.protection_version < PROTECTION_VERSION;

// Protects one photo: keeps its file as the private original, publishes a new
// public copy (at most 1600px, WebP, no hidden details), then removes the old
// public file. Returns false when another run got there first.
export async function protectPhoto(db: Queryable, storage: PhotoStorage, photo: Photo): Promise<boolean> {
  const sourceKey = photo.original_object_key ?? photo.object_key;
  const source = await storage.get(sourceKey);
  if (!source) throw new Error(`The file ${sourceKey} is missing.`);
  const id = randomUUID();
  const keys = {
    original: photo.original_object_key ?? `originals/${id}.${sourceKey.slice(sourceKey.lastIndexOf(".") + 1)}`,
    public: `products/${id}.webp`,
  };
  const copy = await makePublicCopy(source);
  if (!photo.original_object_key) await storage.put(keys.original, source, photo.content_type);
  await storage.put(keys.public, copy, "image/webp");
  // The version check makes a second run, or two runs at once, change nothing.
  const updated = await db.query(
    `UPDATE media_assets
     SET object_key = $2, content_type = 'image/webp', byte_size = $3, checksum_sha256 = $4,
         original_object_key = $5, protection_version = $6
     WHERE id = $1 AND protection_version < $6
     RETURNING id`,
    [photo.id, keys.public, copy.byteLength, sha256(copy), keys.original, PROTECTION_VERSION],
  );
  if (!updated.rows.length) {
    await storage.remove(keys.public);
    return false;
  }
  if (photo.object_key !== keys.original) await storage.remove(photo.object_key);
  return true;
}

// Old public files no photo points at any more, such as earlier edits.
export async function findOrphans(db: Queryable, storage: PhotoStorage): Promise<string[]> {
  const rows = (await db.query(`SELECT object_key, original_object_key FROM media_assets`)).rows;
  const kept = new Set(rows.flatMap((r) => [r.object_key, r.original_object_key]).filter(Boolean));
  return (await storage.list()).filter((key) => !kept.has(key) && key.startsWith("products/"));
}

// Moves old public files out of reach: each is copied to archive/, which is
// never served, and then removed from products/. Nothing is lost.
export async function archiveOrphans(db: Queryable, storage: PhotoStorage, limit: number): Promise<number> {
  const orphans = (await findOrphans(db, storage)).slice(0, limit);
  for (const key of orphans) {
    const body = await storage.get(key);
    if (body) await storage.put(`archive/${key}`, body, "application/octet-stream");
    await storage.remove(key);
  }
  return orphans.length;
}

// One small batch, so each request stays well inside the server's time limit.
// Run it again until remaining is 0: done photos are skipped every time.
export async function protectBatch(db: Queryable, storage: PhotoStorage, size: number) {
  const todo = (await loadPhotos(db)).filter(needsProtection);
  let protectedNow = 0;
  for (const photo of todo.slice(0, size)) if (await protectPhoto(db, storage, photo)) protectedNow += 1;
  const remaining = todo.length - Math.min(todo.length, size);
  // Old copies are only tidied once every photo has its new copy.
  const archived = remaining === 0 ? await archiveOrphans(db, storage, size * 5) : 0;
  return { protectedNow, remaining, archived };
}
