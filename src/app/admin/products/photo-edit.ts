// Crop and adjustment maths for the product photo editor. `x` and `y` run from
// -1 to 1: where the crop sits between the two edges of the photo.
export type PhotoShape = "square" | "original";

export type PhotoEdit = {
  shape: PhotoShape;
  rotation: 0 | 90 | 180 | 270;
  zoom: number;
  x: number;
  y: number;
  brightness: number;
  contrast: number;
};

export const MAX_ZOOM = 3;
export const MAX_OUTPUT_SIDE = 1600;

export const DEFAULT_PHOTO_EDIT: PhotoEdit = {
  shape: "square",
  rotation: 0,
  zoom: 1,
  x: 0,
  y: 0,
  brightness: 100,
  contrast: 100,
};

type Size = { width: number; height: number };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function cropArea(source: Size, edit: PhotoEdit) {
  const turned = edit.rotation === 90 || edit.rotation === 270;
  const fullWidth = turned ? source.height : source.width;
  const fullHeight = turned ? source.width : source.height;
  const zoom = clamp(edit.zoom, 1, MAX_ZOOM);
  const side = Math.min(fullWidth, fullHeight);
  const width = (edit.shape === "square" ? side : fullWidth) / zoom;
  const height = (edit.shape === "square" ? side : fullHeight) / zoom;
  return {
    fullWidth,
    fullHeight,
    width,
    height,
    left: ((fullWidth - width) / 2) * (1 + clamp(edit.x, -1, 1)),
    top: ((fullHeight - height) / 2) * (1 + clamp(edit.y, -1, 1)),
  };
}

// Moves the photo by a distance given in photo pixels, stopping at its edges.
export function movePhoto(source: Size, edit: PhotoEdit, dx: number, dy: number): PhotoEdit {
  const crop = cropArea(source, edit);
  const roomX = (crop.fullWidth - crop.width) / 2;
  const roomY = (crop.fullHeight - crop.height) / 2;
  return {
    ...edit,
    x: roomX > 0 ? clamp((crop.left - dx) / roomX - 1, -1, 1) : 0,
    y: roomY > 0 ? clamp((crop.top - dy) / roomY - 1, -1, 1) : 0,
  };
}

export function rotatePhoto(edit: PhotoEdit, direction: -1 | 1): PhotoEdit {
  const rotation = ((edit.rotation + direction * 90 + 360) % 360) as PhotoEdit["rotation"];
  return { ...edit, rotation, x: 0, y: 0 };
}

export function outputSize(source: Size, edit: PhotoEdit, maxSide = MAX_OUTPUT_SIDE): Size {
  const crop = cropArea(source, edit);
  const scale = Math.min(1, maxSide / Math.max(crop.width, crop.height));
  return {
    width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)),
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

export function drawPhoto(canvas: HTMLCanvasElement, bitmap: ImageBitmap, edit: PhotoEdit, size: Size) {
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot edit photos.");
  const crop = cropArea(bitmap, edit);
  const scale = size.width / crop.width;
  // JPEG has no transparency; without this, clear areas turn black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingQuality = "high";
  context.scale(scale, size.height / crop.height);
  context.translate(crop.fullWidth / 2 - crop.left, crop.fullHeight / 2 - crop.top);
  context.rotate((edit.rotation * Math.PI) / 180);
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  return context;
}

export async function exportPhoto(bitmap: ImageBitmap, edit: PhotoEdit, name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  const size = outputSize(bitmap, edit);
  const context = drawPhoto(canvas, bitmap, edit, size);
  if (edit.brightness !== 100 || edit.contrast !== 100) {
    const table = adjustmentTable(edit.brightness, edit.contrast);
    const pixels = context.getImageData(0, 0, size.width, size.height);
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
