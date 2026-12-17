// Crop and adjustment maths for the product photo editor. The crop box is in
// photo pixels, measured on the photo after it has been turned.
export type PhotoShape = "square" | "free";

export type CropBox = { left: number; top: number; width: number; height: number };

// Which way a handle pulls each side of the box: -1 is left or up.
export type CropHandle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

export type PhotoEdit = {
  shape: PhotoShape;
  rotation: 0 | 90 | 180 | 270;
  // Null until it is changed: the largest square in the middle.
  crop: CropBox | null;
  brightness: number;
  contrast: number;
};

export const MIN_CROP_SIDE = 50;
export const MAX_OUTPUT_SIDE = 1600;

export const DEFAULT_PHOTO_EDIT: PhotoEdit = {
  shape: "square",
  rotation: 0,
  crop: null,
  brightness: 100,
  contrast: 100,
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

// The same result as CSS brightness() followed by contrast(), which the preview
// uses. Canvas filters are avoided because some Safari versions ignore them.
export function adjustmentTable(brightness: number, contrast: number) {
  return Uint8ClampedArray.from({ length: 256 }, (_, value) => {
    const brightened = clamp((value * brightness) / 100, 0, 255);
    return (brightened - 127.5) * (contrast / 100) + 127.5;
  });
}

// Draws one part of the turned photo, scaled to fit the given longest side.
export function drawPhoto(canvas: HTMLCanvasElement, bitmap: ImageBitmap, edit: PhotoEdit, box: CropBox, maxSide?: number) {
  const size = fitSize(box, maxSide);
  const photo = turnedSize(bitmap, edit);
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot edit photos.");
  // JPEG has no transparency; without this, clear areas turn black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingQuality = "high";
  context.scale(size.width / box.width, size.height / box.height);
  context.translate(photo.width / 2 - box.left, photo.height / 2 - box.top);
  context.rotate((edit.rotation * Math.PI) / 180);
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  return context;
}

export async function exportPhoto(bitmap: ImageBitmap, edit: PhotoEdit, name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  const context = drawPhoto(canvas, bitmap, edit, cropArea(bitmap, edit));
  if (edit.brightness !== 100 || edit.contrast !== 100) {
    const table = adjustmentTable(edit.brightness, edit.contrast);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < pixels.data.length; index += 4) {
      pixels.data[index] = table[pixels.data[index]];
      pixels.data[index + 1] = table[pixels.data[index + 1]];
      pixels.data[index + 2] = table[pixels.data[index + 2]];
    }
    context.putImageData(pixels, 0, 0);
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("The edited photo could not be created. Please try again.");
  return new File([blob], name, { type: "image/jpeg" });
}
