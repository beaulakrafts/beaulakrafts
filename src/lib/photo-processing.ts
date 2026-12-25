import sharp from "sharp";
import { PHOTO_MAX_SIDE, WEBP_QUALITY } from "./photo-config.ts";

// The public copy of a photo: at most 1600px on the longest side, never
// enlarged, WebP, turned the right way up. sharp writes no camera or GPS
// details unless asked to, so none are kept.
export function makePublicCopy(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes, { animated: false, failOn: "error", limitInputPixels: 25_000_000 })
    .rotate()
    .resize({ width: PHOTO_MAX_SIDE, height: PHOTO_MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY, effort: 5 })
    .toBuffer();
}
