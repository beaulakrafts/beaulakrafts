// Puts a cut-out product on the shop's cream background with a soft shadow.
import type { CutOutReply } from "./cut-out-worker";
import { fitSize, type CropBox, type PhotoScene } from "./photo-edit";

export type CreamShadow = "flat" | "standing";

// The shop's photos are 4 wide to 5 tall.
export const CREAM_SIZE = { width: 1200, height: 1500 };
const MASK_SIDE = 1024;
const SOLID = 128;

function blurLine(values: Float32Array, start: number, step: number, length: number) {
  const line = Float32Array.from({ length }, (_, index) => values[start + index * step]);
  for (let index = 0; index < length; index += 1) {
    let total = 0;
    for (let near = index - 2; near <= index + 2; near += 1) total += line[Math.min(length - 1, Math.max(0, near))];
    values[start + index * step] = total / 5;
  }
}

// Takes about 2 pixels off the edge, where the old background still shows.
export function trimEdge(mask: Uint8ClampedArray, width: number, height: number) {
  const soft = Float32Array.from(mask);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < height; y += 1) blurLine(soft, y * width, 1, width);
    for (let x = 0; x < width; x += 1) blurLine(soft, x, width, height);
  }
  return Uint8ClampedArray.from(soft, (value) => value * 2.6 - 370);
}

// The box around the solid part, or null when almost nothing was found.
export function solidBox(mask: Uint8ClampedArray, width: number, height: number): CropBox | null {
  let left = width, top = height, right = -1, bottom = -1, count = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index] <= SOLID) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = y;
    count += 1;
  }
  return count < mask.length / 100 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

export function creamPlace(product: { width: number; height: number }): CropBox {
  const scale = Math.min((CREAM_SIZE.width * 0.7) / product.width, (CREAM_SIZE.height * 0.68) / product.height);
  const width = product.width * scale;
  const height = product.height * scale;
  return { left: (CREAM_SIZE.width - width) / 2, top: (CREAM_SIZE.height - height) / 2, width, height };
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser cannot edit photos.");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

function findProduct(worker: Worker, pixels: Uint8ClampedArray, onProgress: (message: string) => void) {
  return new Promise<Uint8ClampedArray<ArrayBuffer>>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<CutOutReply>) => {
      if (data.type === "download") onProgress(`Getting the background tool ready, first time only: ${data.percent}%`);
      else if (data.type === "working") onProgress("Cutting out your product. This can take up to a minute.");
      else if (data.type === "mask") resolve(data.mask);
      else reject(new Error(data.message));
    };
    worker.onerror = () => reject(new Error("This browser cannot change the background. Try Chrome on a computer."));
    worker.postMessage(pixels);
  });
}

// Returns only the product, with everything around it see-through.
export async function cutOutProduct(file: File, onProgress: (message: string) => void): Promise<HTMLCanvasElement> {
  onProgress("Getting the background tool ready…");
  const bitmap = await createImageBitmap(file);
  const size = fitSize(bitmap);
  const photo = newCanvas(size.width, size.height);
  photo.context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();

  const small = newCanvas(MASK_SIDE, MASK_SIDE);
  small.context.drawImage(photo.canvas, 0, 0, MASK_SIDE, MASK_SIDE);
  const worker = new Worker(new URL("./cut-out-worker.ts", import.meta.url), { type: "module" });
  let found: Uint8ClampedArray<ArrayBuffer>;
  try {
    found = await findProduct(worker, small.context.getImageData(0, 0, MASK_SIDE, MASK_SIDE).data, onProgress);
  } finally {
    worker.terminate();
  }

  // Stretch the mask back to the photo's shape.
  const grey = small.context.createImageData(MASK_SIDE, MASK_SIDE);
  found.forEach((value, index) => grey.data.set([value, value, value, 255], index * 4));
  small.context.putImageData(grey, 0, 0);
  const stretched = newCanvas(size.width, size.height);
  stretched.context.drawImage(small.canvas, 0, 0, size.width, size.height);
  const { data } = stretched.context.getImageData(0, 0, size.width, size.height);
  const mask = trimEdge(Uint8ClampedArray.from({ length: size.width * size.height }, (_, index) => data[index * 4]), size.width, size.height);

  const box = solidBox(mask, size.width, size.height);
  if (!box) throw new Error("The product could not be found in this photo. Try a photo with a plainer background.");
  const pixels = photo.context.getImageData(0, 0, size.width, size.height);
  mask.forEach((value, index) => { pixels.data[index * 4 + 3] = value; });
  photo.context.putImageData(pixels, 0, 0);
  const product = newCanvas(box.width, box.height);
  product.context.drawImage(photo.canvas, -box.left, -box.top);
  return product.canvas;
}

function softEllipse(context: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, opacity: number) {
  context.save();
  context.translate(x, y);
  context.scale(rx, ry);
  const fade = context.createRadialGradient(0, 0, 0, 0, 0, 1);
  fade.addColorStop(0, `rgb(66 49 33 / ${opacity})`);
  fade.addColorStop(0.55, `rgb(66 49 33 / ${opacity * 0.7})`);
  fade.addColorStop(1, "rgb(66 49 33 / 0)");
  context.fillStyle = fade;
  context.fillRect(-1, -1, 2, 2);
  context.restore();
}

export function creamScene(product: HTMLCanvasElement, shadow: CreamShadow): PhotoScene {
  const { width, height } = CREAM_SIZE;
  const { canvas, context } = newCanvas(width, height);
  const cream = context.createRadialGradient(width * 0.35, height * 0.25, 0, width * 0.35, height * 0.25, height * 0.95);
  cream.addColorStop(0, "#f8f3ea");
  cream.addColorStop(1, "#ebe2d4");
  context.fillStyle = cream;
  context.fillRect(0, 0, width, height);

  const place = creamPlace(product);
  if (shadow === "standing") {
    const middle = place.left + place.width / 2;
    const base = place.top + place.height;
    softEllipse(context, middle + 34, base - place.height * 0.05, place.width * 0.57, place.height * 0.1, 0.42);
    softEllipse(context, middle + 6, base - place.height * 0.045, place.width * 0.48, place.height * 0.07, 0.5);
  } else {
    // Drawn out of sight to the left, so that only its shadow lands on the photo.
    for (const [x, y, blur, opacity] of [[26, 34, 68, 0.3], [6, 9, 18, 0.32]]) {
      context.save();
      context.shadowColor = `rgb(90 70 50 / ${opacity})`;
      context.shadowBlur = blur;
      context.shadowOffsetX = width * 2 + x;
      context.shadowOffsetY = y;
      context.drawImage(product, place.left - width * 2, place.top, place.width, place.height);
      context.restore();
    }
  }
  const subject = newCanvas(width, height);
  subject.context.drawImage(product, place.left, place.top, place.width, place.height);
  return { subject: subject.canvas, backdrop: canvas };
}
