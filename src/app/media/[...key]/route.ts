import { isServablePhotoKey } from "@/lib/photo-referrer";
import { readStoredPhoto } from "@/lib/product-media";

// Serves the public photo copies from storage. The referrer check runs in
// src/proxy.ts before this, on every request, including cached ones.
export async function GET(_request: Request, context: { params: Promise<{ key: string[] }> }) {
  const key = (await context.params).key.join("/");
  if (!isServablePhotoKey(key)) return new Response("Not found", { status: 404 });
  const photo = await readStoredPhoto(key).catch(() => undefined);
  if (photo === undefined) return new Response("Photo unavailable", { status: 502 });
  if (!photo) return new Response("Not found", { status: 404 });
  // A changed photo always gets a new address, so it may be kept for good.
  const cache = "public, max-age=31536000, immutable";
  return new Response(new Uint8Array(photo.bytes), {
    headers: {
      "Content-Type": photo.contentType,
      "Cache-Control": cache,
      "Netlify-CDN-Cache-Control": `${cache}, durable`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
