// Watermarks the photos that were saved before photo protection existed.
//
//   node --experimental-strip-types scripts/protect-existing-photos.mjs <mode>
//
// Modes:
//   --dry-run          (default) lists what would change; changes nothing.
//   --sample 3         makes the new copies of 3 photos in the backup
//                      folder only, so they can be checked first.
//   --apply            backs everything up, then processes every photo not yet
//                      done. Safe to run twice: done photos are skipped.
//   --remove-orphans   after --apply: deletes old public files that no photo
//                      points at any more (dry run unless --apply is also given).
//
// Needs DATABASE_URL and the R2 settings (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME) in the environment. R2_ENDPOINT may
// point at a local stand-in for testing. BACKUP_DIR sets the backup folder.
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { makePublicCopy } from "../src/lib/photo-processing.ts";
import { findOrphans, loadPhotos, needsProtection, protectPhoto } from "../src/lib/photo-protection-run.ts";
import { PROTECTION_VERSION } from "../src/lib/photo-config.ts";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const removeOrphans = args.includes("--remove-orphans");
const sampleIndex = args.indexOf("--sample");
const sample = sampleIndex >= 0 ? Number(args[sampleIndex + 1] ?? 3) : 0;
const env = process.env;
const backupDir = env.BACKUP_DIR ?? join(process.cwd(), `photo-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);

for (const name of ["DATABASE_URL", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]) {
  if (!env[name]) throw new Error(`${name} is not set.`);
}
if (!env.R2_ENDPOINT && !env.R2_ACCOUNT_ID) throw new Error("R2_ACCOUNT_ID is not set.");
const endpoint = new URL(env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
const bucket = env.R2_BUCKET_NAME;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// Signs a storage request the same way src/lib/product-media.ts does.
async function storage(method, key, { body = Buffer.alloc(0), contentType, query = "" } = {}) {
  const path = `/${encode(bucket)}${key ? `/${key.split("/").map(encode).join("/")}` : ""}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const bodyHash = sha256(body);
  const headers = { host: endpoint.host, "x-amz-content-sha256": bodyHash, "x-amz-date": amzDate };
  if (contentType) headers["content-type"] = contentType;
  const names = Object.keys(headers).sort();
  const canonical = [method, path, query, names.map((n) => `${n}:${headers[n]}\n`).join(""), names.join(";"), bodyHash].join("\n");
  const scope = `${day}/auto/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${env.R2_SECRET_ACCESS_KEY}`, day), "auto"), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
  const sent = { ...headers };
  delete sent.host;
  const response = await fetch(`${endpoint.origin}${path}${query ? `?${query}` : ""}`, {
    method,
    headers: {
      ...sent,
      ...(method === "PUT" ? { "cache-control": "public, max-age=31536000, immutable" } : {}),
      authorization: `AWS4-HMAC-SHA256 Credential=${env.R2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
    },
    ...(method === "PUT" ? { body } : {}),
  });
  if (method === "GET" && response.status === 404) return null;
  if (!response.ok) throw new Error(`Storage refused ${method} ${key || "(list)"}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function listKeys() {
  const keys = [];
  let token = "";
  do {
    const query = `list-type=2${token ? `&continuation-token=${encode(token)}` : ""}`;
    const xml = (await storage("GET", "", { query })).toString("utf8");
    keys.push(...[...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]));
    token = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? "";
  } while (token);
  return keys;
}

const store = {
  get: (key) => storage("GET", key),
  put: async (key, body, contentType) => { await storage("PUT", key, { body, contentType }); },
  remove: async (key) => { await storage("DELETE", key); },
  list: listKeys,
};

const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();
try {
  const photos = await loadPhotos(db);
  const todo = photos.filter(needsProtection);
  console.log(`${photos.length} photos, ${todo.length} not yet protected (version ${PROTECTION_VERSION}).`);

  if (sample) {
    mkdirSync(join(backupDir, "samples"), { recursive: true });
    for (const photo of todo.slice(0, sample)) {
      const source = await store.get(photo.original_object_key ?? photo.object_key);
      if (!source) { console.log(`missing file: ${photo.object_key}`); continue; }
      writeFileSync(join(backupDir, "samples", `${photo.id}-before${photo.object_key.slice(photo.object_key.lastIndexOf("."))}`), source);
      writeFileSync(join(backupDir, "samples", `${photo.id}-after.webp`), await makePublicCopy(source));
      console.log(`sample: ${photo.id}`);
    }
    console.log(`Samples are in ${join(backupDir, "samples")}. Nothing in storage or the database changed.`);
  } else if (!apply) {
    for (const photo of todo) console.log(`would protect ${photo.id} (${photo.object_key})`);
  }

  if (apply) {
    // Back up every stored file and every photo row before changing anything.
    mkdirSync(join(backupDir, "files"), { recursive: true });
    writeFileSync(join(backupDir, "media_assets.json"), JSON.stringify(photos, null, 1));
    const allKeys = await listKeys();
    for (const key of allKeys) {
      const bytes = await store.get(key);
      if (!bytes) continue;
      mkdirSync(join(backupDir, "files", key.slice(0, key.lastIndexOf("/") + 1)), { recursive: true });
      writeFileSync(join(backupDir, "files", key), bytes);
    }
    console.log(`Backed up ${allKeys.length} files and ${photos.length} photo rows to ${backupDir}.`);
    let done = 0;
    for (const photo of todo) {
      if (await protectPhoto(db, store, photo)) { done += 1; console.log(`protected ${photo.id}`); }
      else console.log(`already protected by another run: ${photo.id}`);
    }
    console.log(`Protected ${done} photos.`);
  }

  if (removeOrphans) {
    const orphans = await findOrphans(db, store);
    for (const key of orphans) {
      if (apply) await store.remove(key);
      console.log(`${apply ? "deleted" : "would delete"} old file: ${key}`);
    }
    console.log(`${orphans.length} old public files ${apply ? "deleted" : "found"}.`);
  }
  if (!apply) console.log("Dry run: nothing in storage or the database changed. Add --apply to make the changes.");
} finally {
  await db.end();
}
