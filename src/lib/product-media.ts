import "server-only";

import { SITE_URL } from "@/lib/site-url";
import { createHash, createHmac, randomUUID } from "node:crypto";
import sharp from "sharp";
import { makePublicCopy } from "@/lib/photo-processing";

const IMAGE_TYPES = {
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 10_000;
const MAX_IMAGE_PIXELS = 25_000_000;
type SharpMetadata = Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;

export class ProductMediaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProductMediaError";
  }
}

export type UploadedProductImage = {
  bucketName: string;
  // The public copy: at most 1600px, WebP, no hidden details.
  objectKey: string;
  // The untouched upload, never shown on the website.
  originalObjectKey: string;
  originalFilename: string;
  contentType: keyof typeof IMAGE_TYPES;
  byteSize: number;
  checksumSha256: string;
};

function getPublicBaseUrl() {
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;
  if (!publicBaseUrl) {
    throw new ProductMediaError(
      503,
      "Cloudflare R2 product-image storage is not configured.",
    );
  }

  let publicUrl: URL;
  try {
    publicUrl = new URL(publicBaseUrl);
  } catch {
    throw new ProductMediaError(503, "R2_PUBLIC_BASE_URL is not a valid URL.");
  }
  if (
    publicUrl.protocol !== "https:" ||
    publicUrl.username ||
    publicUrl.password ||
    publicUrl.search ||
    publicUrl.hash
  ) {
    throw new ProductMediaError(
      503,
      "R2_PUBLIC_BASE_URL must be a public HTTPS URL.",
    );
  }

  return publicUrl.toString().replace(/\/+$/, "");
}

function getR2Configuration() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketName = process.env.R2_BUCKET_NAME;

  if (
    !accountId ||
    !/^[a-f0-9]{32}$/i.test(accountId) ||
    !accessKeyId ||
    !secretAccessKey ||
    !bucketName
  ) {
    throw new ProductMediaError(
      503,
      "Cloudflare R2 product-image storage is not configured.",
    );
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicBaseUrl: getPublicBaseUrl(),
  };
}

const EMPTY_SHA256 = createHash("sha256").update(Buffer.alloc(0)).digest("hex");

function encodeObjectPathSegment(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function requestSignature(
  method: "GET" | "PUT" | "DELETE",
  objectKey: string,
  bodyHash: string,
  contentType?: string,
  bucketName?: string,
  // An already sorted and encoded query, used only to list the stored files.
  query = "",
) {
  const config = getR2Configuration();
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const bucketPath = `/${encodeObjectPathSegment(bucketName ?? config.bucketName)}`;
  const path = objectKey
    ? `${bucketPath}/${objectKey.split("/").map(encodeObjectPathSegment).join("/")}`
    : bucketPath;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers = [
    ...(contentType ? [`content-type:${contentType}`] : []),
    `host:${host}`,
    `x-amz-content-sha256:${bodyHash}`,
    `x-amz-date:${amzDate}`,
  ].sort();
  const signedHeaders = headers.map((header) => header.slice(0, header.indexOf(":"))).join(";");
  const canonicalRequest = [
    method,
    path,
    query,
    `${headers.join("\n")}\n`,
    signedHeaders,
    bodyHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");
  const sign = (key: Buffer | string, value: string) =>
    createHmac("sha256", key).update(value).digest();
  const dateKey = sign(`AWS4${config.secretAccessKey}`, dateStamp);
  const regionKey = sign(dateKey, "auto");
  const serviceKey = sign(regionKey, "s3");
  const signingKey = sign(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey)
    .update(stringToSign)
    .digest("hex");

  return {
    config,
    url: `https://${host}${path}${query ? `?${query}` : ""}`,
    headers: {
      ...(contentType ? { "content-type": contentType } : {}),
      "x-amz-content-sha256": bodyHash,
      "x-amz-date": amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

function matchesImageSignature(contentType: string, bytes: Buffer) {
  if (contentType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === "image/png") {
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (contentType === "image/gif") {
    return bytes.subarray(0, 6).toString("ascii").match(/^GIF8[79]a$/) !== null;
  }
  if (contentType === "image/webp") {
    return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  }
  if (contentType === "image/avif") {
    return bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp" &&
      /avif|avis/.test(bytes.toString("ascii", 8, bytes.length));
  }
  return false;
}

async function decodeAndReencode(contentType: keyof typeof IMAGE_TYPES, bytes: Buffer) {
  let metadata: SharpMetadata;
  try {
    metadata = await sharp(bytes, {
      animated: false,
      failOn: "error",
      sequentialRead: true,
    }).metadata();
  } catch {
    throw new ProductMediaError(
      400,
      "The image is corrupt or uses a format this server cannot decode.",
    );
  }

  const expectedFormat = {
    "image/avif": "heif",
    "image/gif": "gif",
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
  }[contentType];
  if (
    metadata.format !== expectedFormat ||
    (contentType === "image/avif" && metadata.compression !== "av1")
  ) {
    throw new ProductMediaError(
      400,
      "The selected file does not match its supported image format.",
    );
  }

  const { width, height } = metadata;
  if (
    !width ||
    !height ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new ProductMediaError(
      413,
      "Image dimensions must be at most 10,000 pixels per side and 25 megapixels total.",
    );
  }
  if (metadata.pages && metadata.pages > 1) {
    throw new ProductMediaError(400, "Animated and multi-page image uploads are not supported.");
  }

  try {
    const image = sharp(bytes, {
      animated: false,
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
      sequentialRead: true,
    }).rotate();

    switch (contentType) {
      case "image/avif":
        return await image.avif({ effort: 4, quality: 65 }).toBuffer();
      case "image/gif":
        return await image.gif({ effort: 7 }).toBuffer();
      case "image/jpeg":
        return await image
          .jpeg({ mozjpeg: true, progressive: true, quality: 85 })
          .toBuffer();
      case "image/png":
        return await image.png({ compressionLevel: 9 }).toBuffer();
      case "image/webp":
        return await image.webp({ effort: 5, quality: 85 }).toBuffer();
    }
    throw new ProductMediaError(400, "The selected image format is not supported.");
  } catch {
    throw new ProductMediaError(
      400,
      "The image could not be decoded and safely re-encoded.",
    );
  }
}

async function sendR2Request(
  method: "PUT" | "DELETE",
  objectKey: string,
  body: Buffer,
  contentType?: string,
  bucketName?: string,
) {
  const bodyHash = createHash("sha256").update(body).digest("hex");
  const signed = requestSignature(
    method,
    objectKey,
    bodyHash,
    contentType,
    bucketName,
  );
  const requestBody = method === "PUT" ? new ArrayBuffer(body.byteLength) : undefined;
  if (requestBody) new Uint8Array(requestBody).set(body);
  const response = await fetch(signed.url, {
    method,
    // A changed photo always gets a new address, so browsers may keep this one for good.
    headers: {
      ...signed.headers,
      ...(method === "PUT" ? { "cache-control": "public, max-age=31536000, immutable" } : {}),
    },
    ...(requestBody ? { body: requestBody } : {}),
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new ProductMediaError(
      502,
      `Cloudflare R2 rejected an image request (${response.status}).`,
    );
  }

  await response.arrayBuffer();
  return signed.config;
}

export async function uploadProductImage(file: File): Promise<UploadedProductImage> {
  const extension = IMAGE_TYPES[file.type as keyof typeof IMAGE_TYPES];
  if (!extension || file.size < 1 || file.size > MAX_IMAGE_SIZE) {
    throw new ProductMediaError(
      400,
      "Product images must be JPEG, PNG, GIF, WebP or AVIF files under 8 MB.",
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!matchesImageSignature(file.type, bytes)) {
    throw new ProductMediaError(
      400,
      "The selected file does not match its image format.",
    );
  }

  const normalizedBytes = await decodeAndReencode(
    file.type as keyof typeof IMAGE_TYPES,
    bytes,
  );
  let publicCopy: Buffer;
  try {
    publicCopy = await makePublicCopy(normalizedBytes);
  } catch {
    // Never fall back to the original: if processing fails, nothing is saved.
    throw new ProductMediaError(
      500,
      "The photo could not be processed, so it was not saved. Please try again or use another photo.",
    );
  }

  const id = randomUUID();
  const keys = {
    objectKey: `products/${id}.webp`,
    originalObjectKey: `originals/${id}.${extension}`,
  };
  const saved: string[] = [];
  let bucketName = "";
  try {
    for (const [key, body, type] of [
      [keys.originalObjectKey, bytes, file.type],
      [keys.objectKey, publicCopy, "image/webp"],
    ] as const) {
      bucketName = (await sendR2Request("PUT", key, body, type)).bucketName;
      saved.push(key);
    }
  } catch (error) {
    await Promise.all(saved.map((key) => deleteProductImageObject(key).catch(() => undefined)));
    throw error;
  }

  return {
    bucketName,
    ...keys,
    originalFilename: file.name.slice(0, 255),
    contentType: "image/webp",
    byteSize: publicCopy.byteLength,
    checksumSha256: createHash("sha256").update(publicCopy).digest("hex"),
  };
}

// Deletes every stored file of a photo; a missing key is skipped.
export async function deletePhotoFiles(
  bucketName: string | undefined,
  keys: (string | null | undefined)[],
) {
  await Promise.all(
    keys.filter((key): key is string => Boolean(key)).map((key) => deleteProductImageObject(key, bucketName)),
  );
}

// Saves a file to storage, for the one-time processing of existing photos.
export async function putStoredPhoto(objectKey: string, body: Buffer, contentType: string) {
  await sendR2Request("PUT", objectKey, body, contentType);
}

// Every stored file name that starts with the prefix.
export async function listStoredKeys(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token = "";
  do {
    const query = [
      ...(token ? [`continuation-token=${encodeObjectPathSegment(token)}`] : []),
      "list-type=2",
      `prefix=${encodeObjectPathSegment(prefix)}`,
    ].join("&");
    const signed = requestSignature("GET", "", EMPTY_SHA256, undefined, undefined, query);
    const response = await fetch(signed.url, {
      headers: signed.headers,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const xml = await response.text();
    if (!response.ok) throw new ProductMediaError(502, `Cloudflare R2 rejected a list request (${response.status}).`);
    keys.push(...[...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((match) => match[1]));
    token = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? "";
  } while (token);
  return keys;
}

// Reads a stored file straight from storage, for the photo address on
// beaulakrafts.com and for opening the original in the photo editor.
export async function readStoredPhoto(objectKey: string, bucketName?: string) {
  const signed = requestSignature("GET", objectKey, EMPTY_SHA256, undefined, bucketName);
  const response = await fetch(signed.url, {
    headers: signed.headers,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response) throw new ProductMediaError(502, "The photo could not be opened. Please try again.");
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProductMediaError(502, `Cloudflare R2 rejected an image request (${response.status}).`);
  }
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") ?? "application/octet-stream",
  };
}



export async function deleteProductImageObject(
  objectKey: string,
  bucketName?: string,
) {
  await sendR2Request(
    "DELETE",
    objectKey,
    Buffer.alloc(0),
    undefined,
    bucketName,
  );
}

// Photos are served from beaulakrafts.com/media, which can refuse other websites.
export function getProductImageUrl(objectKey: string) {
  const publicBaseUrl = `${process.env.PHOTO_SITE_URL ?? SITE_URL}/media`;
  return `${publicBaseUrl}/${objectKey
    .split("/")
    .map(encodeObjectPathSegment)
    .join("/")}`;
}
