// Netlify accepts about 4.5 MB of binary data per request, and a product can
// carry ten photos, so each one is reduced in the browser before it is sent.
const MAX_SIDE = 1600;
// The server saves the photo again, which can add a little; the site's limit is 300 KB.
const MAX_BYTES = 240 * 1024;
const ATTEMPTS = [
  { side: MAX_SIDE, quality: 0.85 },
  { side: MAX_SIDE, quality: 0.72 },
  { side: 1400, quality: 0.65 },
  { side: 1200, quality: 0.6 },
  { side: 1000, quality: 0.5 },
  { side: 800, quality: 0.4 },
];

export async function shrinkProductImage(file: File): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`"${file.name}" could not be opened. Try saving it as a JPEG first.`);
  }

  try {
    for (const { side, quality } of ATTEMPTS) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) break;
      // JPEG has no transparency; without this, clear areas turn black.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size <= MAX_BYTES) {
        return new File([blob], file.name, { type: "image/jpeg" });
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error(`"${file.name}" could not be made small enough to upload. Try another photo.`);
}
