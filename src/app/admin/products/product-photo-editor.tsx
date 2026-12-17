"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  DEFAULT_PHOTO_EDIT,
  cropArea,
  drawPhoto,
  exportPhoto,
  moveCrop,
  resizeCrop,
  rotatePhoto,
  squareCrop,
  turnedSize,
  wholePhoto,
  type CropHandle,
  type PhotoEdit,
} from "./photo-edit";

const HANDLES: (CropHandle & { label: string })[] = [
  { x: -1, y: -1, label: "top left corner" },
  { x: 1, y: -1, label: "top right corner" },
  { x: 1, y: 1, label: "bottom right corner" },
  { x: -1, y: 1, label: "bottom left corner" },
  { x: 0, y: -1, label: "top edge" },
  { x: 1, y: 0, label: "right edge" },
  { x: 0, y: 1, label: "bottom edge" },
  { x: -1, y: 0, label: "left edge" },
];

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const PREVIEW_SIDE = 800;
const SMALL_PHOTO_SIDE = 600;

type ProductPhotoEditorProps = {
  file: File;
  initialEdit?: PhotoEdit;
  progress?: string;
  skipLabel: string;
  note?: string;
  applyLabel?: string;
  onApply: (file: File, edit: PhotoEdit) => void | Promise<void>;
  onSkip: () => void;
  onClose: () => void;
};

export function ProductPhotoEditor({
  file,
  initialEdit = DEFAULT_PHOTO_EDIT,
  progress,
  skipLabel,
  note,
  applyLabel = "Use this photo",
  onApply,
  onSkip,
  onClose,
}: ProductPhotoEditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: PhotoEdit; handle: CropHandle | null } | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [edit, setEdit] = useState(initialEdit);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    let loaded: ImageBitmap | undefined;
    createImageBitmap(file).then(
      (result) => {
        if (!active) return result.close();
        loaded = result;
        setBitmap(result);
      },
      () => {
        if (active) setError("This photo could not be opened. Try saving it as a JPEG first.");
      },
    );
    return () => {
      active = false;
      loaded?.close();
    };
  }, [file]);

  // The whole photo is drawn; the crop box sits on top of it.
  const { rotation } = edit;
  useEffect(() => {
    if (!bitmap || !canvas.current) return;
    const turned = { ...DEFAULT_PHOTO_EDIT, rotation };
    drawPhoto(canvas.current, bitmap, turned, { left: 0, top: 0, ...turnedSize(bitmap, turned) }, PREVIEW_SIDE);
  }, [bitmap, rotation]);

  function change(values: Partial<PhotoEdit>) {
    setEdit((current) => ({ ...current, ...values }));
  }

  function adjust(start: PhotoEdit, handle: CropHandle | null, dx: number, dy: number) {
    const width = canvas.current?.getBoundingClientRect().width;
    if (!bitmap || !width) return;
    const scale = turnedSize(bitmap, start).width / width;
    const next = handle
      ? resizeCrop(bitmap, start, handle, dx * scale, dy * scale)
      : moveCrop(bitmap, start, dx * scale, dy * scale);
    change({ crop: next.crop });
  }

  function startDrag(event: PointerEvent<HTMLElement>, handle: CropHandle | null) {
    event.stopPropagation();
    if (drag.current || working || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: edit, handle };
  }

  function continueDrag(event: PointerEvent<HTMLElement>) {
    const from = drag.current;
    if (from?.id !== event.pointerId) return;
    adjust(from.start, from.handle, event.clientX - from.x, event.clientY - from.y);
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  function nudge(event: KeyboardEvent<HTMLElement>, handle: CropHandle | null) {
    const step = ARROWS[event.key];
    if (!step || working) return;
    event.preventDefault();
    event.stopPropagation();
    adjust(edit, handle, step[0] * 8, step[1] * 8);
  }

  async function apply() {
    if (!bitmap || working) return;
    setWorking(true);
    setError("");
    try {
      await onApply(await exportPhoto(bitmap, edit, file.name), edit);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The photo could not be edited.");
      setWorking(false);
    }
  }

  const crop = bitmap ? cropArea(bitmap, edit) : null;
  const photo = bitmap ? turnedSize(bitmap, edit) : null;
  const boxStyle = crop && photo ? {
    left: `${(crop.left / photo.width) * 100}%`,
    top: `${(crop.top / photo.height) * 100}%`,
    width: `${(crop.width / photo.width) * 100}%`,
    height: `${(crop.height / photo.height) * 100}%`,
  } : undefined;
  const isWhole = Boolean(crop && photo && edit.shape === "free" && crop.width === photo.width && crop.height === photo.height);
  const tooSmall = crop !== null && Math.min(crop.width, crop.height) < SMALL_PHOTO_SIDE;

  return (
    <dialog
      aria-labelledby="photo-editor-title"
      className="photo-editor"
      onCancel={(event) => {
        event.preventDefault();
        if (!working) onClose();
      }}
      ref={dialog}
    >
      <div className="photo-editor-heading">
        <h2 id="photo-editor-title">Edit photo</h2>
        <p>{progress ? `${progress} · ${file.name}` : file.name}</p>
        {note && <p>{note}</p>}
      </div>

      <div className="photo-editor-stage">
        {bitmap ? (
          <div className="photo-crop">
            <canvas
              aria-hidden="true"
              ref={canvas}
              style={{ filter: `brightness(${edit.brightness}%) contrast(${edit.contrast}%)` }}
            />
            <div aria-hidden="true" className="photo-crop-shade"><span style={boxStyle} /></div>
            <div
              aria-label="Crop box. Drag it, or use the arrow keys, to move it."
              className="photo-crop-box"
              role="group"
              style={boxStyle}
              tabIndex={0}
              onKeyDown={(event) => nudge(event, null)}
              onPointerCancel={endDrag}
              onPointerDown={(event) => startDrag(event, null)}
              onPointerMove={continueDrag}
              onPointerUp={endDrag}
            >
              {HANDLES.filter(({ x, y }) => edit.shape === "free" || (x && y)).map(({ label, x, y }) => (
                <button
                  aria-label={`Resize from the ${label}`}
                  className={x && y ? "photo-crop-handle" : "photo-crop-handle photo-crop-handle-edge"}
                  key={label}
                  style={{
                    left: `${(x + 1) * 50}%`,
                    top: `${(y + 1) * 50}%`,
                    cursor: x && y ? (x === y ? "nwse-resize" : "nesw-resize") : x ? "ew-resize" : "ns-resize",
                  }}
                  type="button"
                  onKeyDown={(event) => nudge(event, { x, y })}
                  onPointerDown={(event) => startDrag(event, { x, y })}
                />
              ))}
            </div>
          </div>
        ) : (
          <p>{error ? "No preview" : "Opening photo…"}</p>
        )}
      </div>
      <p className="photo-editor-hint">Drag the box to move it, and its corners to resize it. Square fits the shop best.</p>

      <fieldset className="photo-editor-controls" disabled={!bitmap || working}>
        <legend className="sr-only">Photo edits</legend>
        <div className="photo-editor-row">
          <button aria-pressed={edit.shape === "square"} className="product-button product-button-secondary" onClick={() => bitmap && setEdit(squareCrop(bitmap, edit))} type="button">
            Square
          </button>
          <button aria-pressed={edit.shape === "free" && !isWhole} className="product-button product-button-secondary" onClick={() => change({ shape: "free" })} type="button">
            Any shape
          </button>
          <button aria-pressed={isWhole} className="product-button product-button-secondary" onClick={() => bitmap && setEdit(wholePhoto(bitmap, edit))} type="button">
            Whole photo
          </button>
          <button className="product-button product-button-secondary" onClick={() => bitmap && setEdit(rotatePhoto(bitmap, edit, -1))} type="button">
            <span aria-hidden="true">↺</span> Turn left
          </button>
          <button className="product-button product-button-secondary" onClick={() => bitmap && setEdit(rotatePhoto(bitmap, edit, 1))} type="button">
            <span aria-hidden="true">↻</span> Turn right
          </button>
        </div>
        <label>
          <span>Brightness</span>
          <input max={150} min={50} onChange={(event) => change({ brightness: Number(event.target.value) })} step={1} type="range" value={edit.brightness} />
        </label>
        <label>
          <span>Contrast</span>
          <input max={150} min={50} onChange={(event) => change({ contrast: Number(event.target.value) })} step={1} type="range" value={edit.contrast} />
        </label>
      </fieldset>

      {tooSmall && (
        <p className="photo-editor-warning" role="status">
          This part of the photo is small and may look blurry. Make the box bigger or use a larger photo.
        </p>
      )}
      {error && <p className="product-field-error" role="alert">{error}</p>}

      <div className="photo-editor-actions">
        <button className="product-button product-button-secondary" disabled={!bitmap || working} onClick={() => setEdit(DEFAULT_PHOTO_EDIT)} type="button">
          Reset
        </button>
        <button className="product-button product-button-secondary" disabled={working} onClick={onSkip} type="button">
          {skipLabel}
        </button>
        <button className="product-button product-button-primary" disabled={!bitmap || working} onClick={apply} type="button">
          {working ? "Preparing…" : applyLabel}
        </button>
      </div>
    </dialog>
  );
}
