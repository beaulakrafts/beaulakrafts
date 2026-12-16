"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  DEFAULT_PHOTO_EDIT,
  MAX_ZOOM,
  cropArea,
  drawPhoto,
  exportPhoto,
  movePhoto,
  outputSize,
  rotatePhoto,
  type PhotoEdit,
} from "./photo-edit";

const PREVIEW_SIDE = 800;
const SMALL_PHOTO_SIDE = 600;

type ProductPhotoEditorProps = {
  file: File;
  initialEdit?: PhotoEdit;
  progress?: string;
  skipLabel: string;
  onApply: (file: File, edit: PhotoEdit) => void;
  onSkip: () => void;
  onClose: () => void;
};

export function ProductPhotoEditor({
  file,
  initialEdit = DEFAULT_PHOTO_EDIT,
  progress,
  skipLabel,
  onApply,
  onSkip,
  onClose,
}: ProductPhotoEditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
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

  useEffect(() => {
    if (bitmap && canvas.current) {
      drawPhoto(canvas.current, bitmap, edit, outputSize(bitmap, edit, PREVIEW_SIDE));
    }
  }, [bitmap, edit]);

  function change(values: Partial<PhotoEdit>) {
    setEdit((current) => ({ ...current, ...values }));
  }

  function moveBy(dx: number, dy: number) {
    const width = canvas.current?.getBoundingClientRect().width;
    if (!bitmap || !width) return;
    setEdit((current) => {
      const scale = cropArea(bitmap, current).width / width;
      return movePhoto(bitmap, current, dx * scale, dy * scale);
    });
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const last = drag.current;
    if (!last || last.id !== event.pointerId) return;
    drag.current = { id: last.id, x: event.clientX, y: event.clientY };
    moveBy(event.clientX - last.x, event.clientY - last.y);
  }

  function handlePointerEnd(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    const step = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] }[event.key];
    if (!step) return;
    event.preventDefault();
    moveBy(step[0], step[1]);
  }

  async function apply() {
    if (!bitmap || working) return;
    setWorking(true);
    setError("");
    try {
      onApply(await exportPhoto(bitmap, edit, file.name), edit);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The photo could not be edited.");
      setWorking(false);
    }
  }

  const crop = bitmap ? cropArea(bitmap, edit) : null;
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
      </div>

      <div className="photo-editor-stage">
        {bitmap ? (
          <canvas
            aria-label="Photo preview. Drag, or use the arrow keys, to move the photo."
            onKeyDown={handleKeyDown}
            onPointerCancel={handlePointerEnd}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            ref={canvas}
            role="img"
            style={{ filter: `brightness(${edit.brightness}%) contrast(${edit.contrast}%)` }}
            tabIndex={0}
          />
        ) : (
          <p>{error ? "No preview" : "Opening photo…"}</p>
        )}
      </div>
      <p className="photo-editor-hint">Drag the photo to choose what shows. Square fits the shop best.</p>

      <fieldset className="photo-editor-controls" disabled={!bitmap || working}>
        <legend className="sr-only">Photo edits</legend>
        <div className="photo-editor-row">
          <button
            aria-pressed={edit.shape === "square"}
            className="product-button product-button-secondary"
            onClick={() => change({ shape: "square", x: 0, y: 0 })}
            type="button"
          >
            Square
          </button>
          <button
            aria-pressed={edit.shape === "original"}
            className="product-button product-button-secondary"
            onClick={() => change({ shape: "original", x: 0, y: 0 })}
            type="button"
          >
            Original shape
          </button>
          <button className="product-button product-button-secondary" onClick={() => setEdit((current) => rotatePhoto(current, -1))} type="button">
            <span aria-hidden="true">↺</span> Turn left
          </button>
          <button className="product-button product-button-secondary" onClick={() => setEdit((current) => rotatePhoto(current, 1))} type="button">
            <span aria-hidden="true">↻</span> Turn right
          </button>
        </div>
        <label>
          <span>Zoom</span>
          <input max={MAX_ZOOM} min={1} onChange={(event) => change({ zoom: Number(event.target.value) })} step={0.01} type="range" value={edit.zoom} />
        </label>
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
          This part of the photo is small and may look blurry. Zoom out or use a larger photo.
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
          {working ? "Preparing…" : "Use this photo"}
        </button>
      </div>
    </dialog>
  );
}
