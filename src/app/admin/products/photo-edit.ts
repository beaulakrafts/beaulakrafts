// Crop and adjustment maths for the product photo editor. The crop box is in
// photo pixels, measured on the photo after it has been turned.
export type PhotoShape = "square" | "free";

export type CropBox = { left: number; top: number; width: number; height: number };

// Which way a handle pulls each side of the box: -1 is left or up.
export type CropHandle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

// Warmth, shadows and sharpness are 0 when unused; the others are percentages.
export type PhotoLook = {
  brightness: number;
  contrast: number;
  warmth: number;
  saturation: number;
  shadows: number;
  sharpness: number;
};

export const PLAIN_LOOK: PhotoLook = {
  brightness: 100,
  contrast: 100,
  warmth: 0,
  saturation: 100,
  shadows: 0,
  sharpness: 0,
};

// Kept gentle, so a candle still looks like the one the customer receives.
export const PHOTO_FILTERS: { label: string; look: PhotoLook }[] = [
  { label: "No filter", look: PLAIN_LOOK },
  { label: "Warm", look: { ...PLAIN_LOOK, brightness: 103, warmth: 16, saturation: 104 } },
  { label: "Bright", look: { ...PLAIN_LOOK, brightness: 110, shadows: 25 } },
  { label: "Soft", look: { ...PLAIN_LOOK, brightness: 106, contrast: 88, saturation: 92 } },
  { label: "Rich", look: { ...PLAIN_LOOK, contrast: 112, saturation: 118, sharpness: 15 } },
];

export type PhotoEdit = PhotoLook & {
  shape: PhotoShape;
  rotation: 0 | 90 | 180 | 270;
  // Null until it is changed: the largest square in the middle.
  crop: CropBox | null;
};

export const MIN_CROP_SIDE = 50;
export const MAX_OUTPUT_SIDE = 1600;

export const DEFAULT_PHOTO_EDIT: PhotoEdit = {
  shape: "square",
  rotation: 0,
  crop: null,
  ...PLAIN_LOOK,
};

type Size = { width: number; height: number };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function turnedSize(source: Size, { rotation }: PhotoEdit): Size {
  return rotation === 90 || rotation === 270
    ? { width: source.height, height: source.width }
    : { width: source.width, height: source.height };
}

export function cropArea(source: Size, edit: PhotoEdit): CropBox {
  if (edit.crop) return edit.crop;
  const { width, height } = turnedSize(source, edit);
  const side = Math.min(width, height);
  return { left: (width - side) / 2, top: (height - side) / 2, width: side, height: side };
}

// Moves the box by a distance in photo pixels, stopping at the photo's edges.
export function moveCrop(source: Size, edit: PhotoEdit, dx: number, dy: number): PhotoEdit {
  const photo = turnedSize(source, edit);
  const box = cropArea(source, edit);
  return {
    ...edit,
    crop: {
      ...box,
      left: clamp(box.left + dx, 0, photo.width - box.width),
      top: clamp(box.top + dy, 0, photo.height - box.height),
    },
  };
}

// Pulls one handle. The opposite side stays where it is, and a square stays square.
export function resizeCrop(source: Size, edit: PhotoEdit, handle: CropHandle, dx: number, dy: number): PhotoEdit {
  const photo = turnedSize(source, edit);
  const box = cropArea(source, edit);
  const smallest = Math.min(MIN_CROP_SIDE, photo.width, photo.height);
  const roomX = handle.x < 0 ? box.left + box.width : photo.width - box.left;
  const roomY = handle.y < 0 ? box.top + box.height : photo.height - box.top;
  let width = box.width + handle.x * dx;
  let height = box.height + handle.y * dy;
  if (edit.shape === "square") {
    width = height = clamp(Math.max(width, height), smallest, Math.min(roomX, roomY));
  } else {
    width = clamp(width, smallest, roomX);
    height = clamp(height, smallest, roomY);
  }
  return {
    ...edit,
    crop: {
      left: handle.x < 0 ? box.left + box.width - width : box.left,
      top: handle.y < 0 ? box.top + box.height - height : box.top,
      width,
      height,
    },
  };
}

export function squareCrop(source: Size, edit: PhotoEdit): PhotoEdit {
  const box = cropArea(source, edit);
  const side = Math.min(box.width, box.height);
  return {
    ...edit,
    shape: "square",
    crop: {
      left: box.left + (box.width - side) / 2,
      top: box.top + (box.height - side) / 2,
      width: side,
      height: side,
    },
  };
}

export function wholePhoto(source: Size, edit: PhotoEdit): PhotoEdit {
  return { ...edit, shape: "free", crop: { left: 0, top: 0, ...turnedSize(source, edit) } };
}

// Turns the photo and keeps the box on the same part of it.
export function rotatePhoto(source: Size, edit: PhotoEdit, direction: -1 | 1): PhotoEdit {
  const photo = turnedSize(source, edit);
  const box = cropArea(source, edit);
  return {
    ...edit,
    rotation: ((edit.rotation + direction * 90 + 360) % 360) as PhotoEdit["rotation"],
    crop: {
      left: direction === 1 ? photo.height - box.top - box.height : box.top,
      top: direction === 1 ? box.left : photo.width - box.left - box.width,
      width: box.height,
      height: box.width,
    },
  };
}

export function fitSize(size: Size, maxSide = MAX_OUTPUT_SIDE): Size {
  const scale = Math.min(1, maxSide / Math.max(size.width, size.height));
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

// The same result as CSS brightness() followed by contrast(). Canvas filters are
// avoided because some Safari versions ignore them.
export function adjustmentTable(brightness: number, contrast: number) {
  return Uint8ClampedArray.from({ length: 256 }, (_, value) => {
    const brightened = clamp((value * brightness) / 100, 0, 255);
    return (brightened - 127.5) * (contrast / 100) + 127.5;
  });
}

const lookOf = ({ brightness, contrast, warmth, saturation, shadows, sharpness }: PhotoLook): PhotoLook =>
  ({ brightness, contrast, warmth, saturation, shadows, sharpness });

export const sameLook = (one: PhotoLook, other: PhotoLook) =>
  JSON.stringify(lookOf(one)) === JSON.stringify(lookOf(other));

const brightnessOf = (pixels: Uint8ClampedArray, index: number) =>
  pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114;

// Changes the pixels in place. See-through parts stay see-through.
export function adjustPixels(pixels: Uint8ClampedArray, width: number, height: number, look: PhotoLook) {
  const table = adjustmentTable(look.brightness, look.contrast);
  const warm = look.warmth / 100;
  const colour = look.saturation / 100;
  for (let index = 0; index < pixels.length; index += 4) {
    let red = table[pixels[index]] * (1 + warm * 0.18);
    let green = table[pixels[index + 1]];
    let blue = table[pixels[index + 2]] * (1 - warm * 0.18);
    const dark = 1 - Math.min(1, (red * 0.299 + green * 0.587 + blue * 0.114) / 255);
    const lift = 1 + (look.shadows / 100) * 1.2 * dark ** 3;
    red *= lift;
    green *= lift;
    blue *= lift;
    const grey = red * 0.299 + green * 0.587 + blue * 0.114;
    pixels[index] = grey + (red - grey) * colour;
    pixels[index + 1] = grey + (green - grey) * colour;
    pixels[index + 2] = grey + (blue - grey) * colour;
  }
  if (look.sharpness > 0) sharpen(pixels, width, height, look.sharpness / 100);
}

// Makes each pixel differ more from its neighbours. The reach grows with the
// photo, so the small preview looks like the finished photo.
function sharpen(pixels: Uint8ClampedArray, width: number, height: number, strength: number) {
  const reach = Math.max(1, Math.round(Math.max(width, height) / 800));
  const light = Float32Array.from({ length: width * height }, (_, index) => brightnessOf(pixels, index * 4));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!pixels[index * 4 + 3]) continue;
      let total = 0;
      let count = 0;
      for (let nearY = Math.max(0, y - reach); nearY <= Math.min(height - 1, y + reach); nearY += 1) {
        for (let nearX = Math.max(0, x - reach); nearX <= Math.min(width - 1, x + reach); nearX += 1) {
          const near = nearY * width + nearX;
          // Cut-out edges would otherwise get a bright rim.
          if (pixels[near * 4 + 3] < 250) continue;
          total += light[near];
          count += 1;
        }
      }
      if (!count) continue;
      const change = (light[index] - total / count) * strength * 1.5;
      for (let channel = 0; channel < 3; channel += 1) pixels[index * 4 + channel] += change;
    }
  }
}

// Gentle settings for a dull or dark photo, judged from its visible parts.
export function autoLook(pixels: Uint8ClampedArray): PhotoLook {
  const counts = new Uint32Array(256);
  let total = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] < 128) continue;
    counts[Math.round(brightnessOf(pixels, index))] += 1;
    total += 1;
  }
  const level = (share: number) => {
    let seen = 0;
    for (let value = 0; value < 256; value += 1) {
      seen += counts[value];
      if (seen >= total * share) return value;
    }
    return 255;
  };
  const darkest = level(0.02);
  const middle = level(0.5);
  const lightest = Math.max(1, level(0.98));
  return {
    ...PLAIN_LOOK,
    brightness: Math.round(clamp((240 / lightest) * 100, 100, 125)),
    contrast: Math.round(clamp(100 + (150 - (lightest - darkest)) / 5, 100, 115)),
    shadows: Math.round(clamp((110 - middle) / 2, 0, 35)),
    sharpness: 20,
  };
}

// The photo, or a cut-out product with its own background behind it. Looks are
// used on the subject only, so the shop's cream is the same on every photo.
export type PhotoScene = {
  subject: ImageBitmap | HTMLCanvasElement;
  backdrop?: HTMLCanvasElement;
};

function newContext(canvas: HTMLCanvasElement, size: Size) {
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot edit photos.");
  context.imageSmoothingQuality = "high";
  return context;
}

// Draws one part of the turned photo, scaled to fit the given longest side.
export function drawPhoto(canvas: HTMLCanvasElement, scene: PhotoScene, edit: PhotoEdit, box: CropBox, maxSide?: number) {
  const size = fitSize(box, maxSide);
  const photo = turnedSize(scene.subject, edit);
  const drawPart = (context: CanvasRenderingContext2D, source: PhotoScene["subject"]) => {
    context.save();
    context.scale(size.width / box.width, size.height / box.height);
    context.translate(photo.width / 2 - box.left, photo.height / 2 - box.top);
    context.rotate((edit.rotation * Math.PI) / 180);
    context.drawImage(source, -source.width / 2, -source.height / 2);
    context.restore();
  };

  const context = newContext(canvas, size);
  // JPEG has no transparency; without this, clear areas turn black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size.width, size.height);
  if (scene.backdrop) drawPart(context, scene.backdrop);

  const layer = document.createElement("canvas");
  const subject = newContext(layer, size);
  drawPart(subject, scene.subject);
  if (!sameLook(edit, PLAIN_LOOK)) {
    const pixels = subject.getImageData(0, 0, size.width, size.height);
    adjustPixels(pixels.data, size.width, size.height, edit);
    subject.putImageData(pixels, 0, 0);
  }
  context.drawImage(layer, 0, 0);
}

export async function exportPhoto(scene: PhotoScene, edit: PhotoEdit, name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  drawPhoto(canvas, scene, edit, cropArea(scene.subject, edit));
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("The edited photo could not be created. Please try again.");
  return new File([blob], name, { type: "image/jpeg" });
}
