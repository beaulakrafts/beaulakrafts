"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  DEFAULT_PHOTO_EDIT,
  PHOTO_FILTERS,
  PLAIN_LOOK,
  autoLook,
  cropArea,
  drawPhoto,
  exportPhoto,
  fitSize,
  moveCrop,
  resizeCrop,
  rotatePhoto,
  sameLook,
  squareCrop,
  turnedSize,
  wholePhoto,
  type CropHandle,
  type PhotoEdit,
  type PhotoLook,
  type PhotoScene,
} from "./photo-edit";
import { CREAM_SIZE, creamScene, cutOutProduct, productOf, type BackdropColour, type CreamShadow, type CutOut } from "./cream-background";
import { CutOutBrush } from "./cut-out-brush";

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

const BACKGROUNDS: { colour: BackdropColour | null; label: string }[] = [
  { colour: null, label: "Original" },
  { colour: "cream", label: "Cream" },
  { colour: "grey", label: "Grey" },
  { colour: "charcoal", label: "Dark grey" },
  { colour: "plum", label: "Plum" },
  { colour: "green", label: "Green" },
  { colour: "brown", label: "Brown" },
];

const SHADOWS: { shadow: CreamShadow; label: string }[] = [
  { shadow: "flat", label: "Lying flat" },
  { shadow: "standing", label: "Standing up" },
];

const SLIDERS: { name: keyof PhotoLook; label: string; min: number; max: number }[] = [
  { name: "brightness", label: "Brightness", min: 50, max: 150 },
  { name: "contrast", label: "Contrast", min: 50, max: 150 },
  { name: "shadows", label: "Lift shadows", min: 0, max: 100 },
  { name: "warmth", label: "Warmth", min: -100, max: 100 },
  { name: "saturation", label: "Colour", min: 0, max: 200 },
  { name: "sharpness", label: "Sharpness", min: 0, max: 100 },
];

const PREVIEW_SIDE = 800;
const SMALL_PHOTO_SIDE = 600;

type ProductPhotoEditorProps = {
  file: File;
  initialEdit?: PhotoEdit;
  progress?: string;
  skipLabel: string;
  note?: string;
  applyLabel?: string;
  // The source is the photo the edit can be changed on again later.
  onApply: (file: File, edit: PhotoEdit, source: File) => void | Promise<void>;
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
  const cutOut = useRef<CutOut | null>(null);
  const [fixing, setFixing] = useState<CutOut | null>(null);
  const [cream, setCream] = useState<{ colour: BackdropColour; shadow: CreamShadow; scene: PhotoScene; editBefore: PhotoEdit } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [progressText, setProgressText] = useState("");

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

  const scene = useMemo(() => cream?.scene ?? (bitmap ? { subject: bitmap } : null), [bitmap, cream]);
  const size = scene?.subject ?? null;

  // The whole photo is drawn; the crop box sits on top of it.
  const { rotation, brightness, contrast, warmth, saturation, shadows, sharpness } = edit;
  useEffect(() => {
    if (!scene || !canvas.current) return;
    const look = comparing ? PLAIN_LOOK : { brightness, contrast, warmth, saturation, shadows, sharpness };
    const shown = { ...DEFAULT_PHOTO_EDIT, ...look, rotation };
    drawPhoto(canvas.current, scene, shown, { left: 0, top: 0, ...turnedSize(scene.subject, shown) }, PREVIEW_SIDE);
  }, [scene, rotation, brightness, contrast, warmth, saturation, shadows, sharpness, comparing, fixing]);

  function change(values: Partial<PhotoEdit>) {
    setEdit((current) => ({ ...current, ...values }));
  }

  function adjust(start: PhotoEdit, handle: CropHandle | null, dx: number, dy: number) {
    const width = canvas.current?.getBoundingClientRect().width;
    if (!size || !width) return;
    const scale = turnedSize(size, start).width / width;
    const next = handle
      ? resizeCrop(size, start, handle, dx * scale, dy * scale)
      : moveCrop(size, start, dx * scale, dy * scale);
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

  function autoFix() {
    if (!scene) return;
    const small = document.createElement("canvas");
    const { width, height } = fitSize(scene.subject, 400);
    small.width = width;
    small.height = height;
    const context = small.getContext("2d");
    if (!context) return;
    context.drawImage(scene.subject, 0, 0, width, height);
    change(autoLook(context.getImageData(0, 0, width, height).data));
  }

  async function changeBackground(colour: BackdropColour | null, shadow: CreamShadow = cream?.shadow ?? "flat") {
    if (!bitmap || working) return;
    setError("");
    if (!colour) {
      cutOut.current = null;
      if (cream) change({ shape: cream.editBefore.shape, rotation: cream.editBefore.rotation, crop: cream.editBefore.crop });
      setCream(null);
      return;
    }
    setWorking(true);
    try {
      // A crop chosen by hand is kept; otherwise the whole photo is searched.
      cutOut.current ??= await cutOutProduct(
        await exportPhoto({ subject: bitmap }, { ...(edit.crop ? edit : wholePhoto(bitmap, edit)), ...PLAIN_LOOK }, file.name),
        setProgressText,
      );
      setCream({ colour, shadow, scene: creamScene(productOf(cutOut.current), shadow, colour), editBefore: cream?.editBefore ?? edit });
      if (!cream) change({ shape: "free", rotation: 0, crop: { left: 0, top: 0, ...CREAM_SIZE } });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The background could not be changed.");
    }
    setProgressText("");
    setWorking(false);
  }

  function applyFixedMask(mask: HTMLCanvasElement) {
    if (!cream || !fixing) return;
    const fixed = { ...fixing, mask };
    try {
      setCream({ ...cream, scene: creamScene(productOf(fixed), cream.shadow, cream.colour) });
      cutOut.current = fixed;
      setError("");
      setFixing(null);
    } catch {
      setError("Almost everything is erased. Bring some of your product back first.");
    }
  }

  async function apply() {
    if (!scene || working) return;
    setWorking(true);
    setError("");
    try {
      const photo = await exportPhoto(scene, edit, file.name);
      // A photo with a new background is finished in one piece, so later edits start from the result.
      const finished = wholePhoto(fitSize(cropArea(scene.subject, edit)), DEFAULT_PHOTO_EDIT);
      await onApply(photo, cream ? finished : edit, cream ? photo : file);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The photo could not be edited.");
      setWorking(false);
    }
  }

  function reset() {
    cutOut.current = null;
    setCream(null);
    setEdit(DEFAULT_PHOTO_EDIT);
  }

  const crop = size ? cropArea(size, edit) : null;
  const photo = size ? turnedSize(size, edit) : null;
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
        if (fixing) setFixing(null);
        else if (!working) onClose();
      }}
      ref={dialog}
    >
      <div className="photo-editor-heading">
        <h2 id="photo-editor-title">Edit photo</h2>
        <p>{progress ? `${progress} · ${file.name}` : file.name}</p>
        {note && <p>{note}</p>}
      </div>

      {fixing ? (
        <CutOutBrush cutOut={fixing} onCancel={() => setFixing(null)} onDone={applyFixedMask} />
      ) : (<>
      <div className="photo-editor-stage">
        {bitmap ? (
          <div className="photo-crop">
            <canvas
              aria-hidden="true"
              ref={canvas}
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
      <p className="photo-editor-hint">Drag the box to move it, and its corners to resize it.</p>

      <fieldset className="photo-editor-controls" disabled={!bitmap || working}>
        <legend className="sr-only">Photo edits</legend>
        <div className="photo-editor-row">
          <button aria-pressed={edit.shape === "square"} className="product-button product-button-secondary" onClick={() => size && setEdit(squareCrop(size, edit))} type="button">
            Square
          </button>
          <button aria-pressed={edit.shape === "free" && !isWhole} className="product-button product-button-secondary" onClick={() => change({ shape: "free" })} type="button">
            Any shape
          </button>
          <button aria-pressed={isWhole} className="product-button product-button-secondary" onClick={() => size && setEdit(wholePhoto(size, edit))} type="button">
            Whole photo
          </button>
          <button className="product-button product-button-secondary" onClick={() => size && setEdit(rotatePhoto(size, edit, -1))} type="button">
            <span aria-hidden="true">↺</span> Turn left
          </button>
          <button className="product-button product-button-secondary" onClick={() => size && setEdit(rotatePhoto(size, edit, 1))} type="button">
            <span aria-hidden="true">↻</span> Turn right
          </button>
        </div>
        <div aria-labelledby="photo-background-title" className="photo-editor-backgrounds" role="group">
          <p id="photo-background-title">Background</p>
          {BACKGROUNDS.map(({ colour, label }) => (
            <button aria-pressed={(cream?.colour ?? null) === colour} className="product-button product-button-secondary" key={label} onClick={() => changeBackground(colour)} type="button">
              {label}
            </button>
          ))}
        </div>
        {cream && (
          <div aria-labelledby="photo-shadow-title" className="photo-editor-backgrounds" role="group">
            <p id="photo-shadow-title">The product is</p>
            {SHADOWS.map(({ shadow, label }) => (
              <button aria-pressed={cream.shadow === shadow} className="product-button product-button-secondary" key={label} onClick={() => changeBackground(cream.colour, shadow)} type="button">
                {label}
              </button>
            ))}
            <button className="product-button product-button-secondary" onClick={() => setFixing(cutOut.current)} type="button">
              Fix cut-out
            </button>
          </div>
        )}
        <div aria-labelledby="photo-filter-title" className="photo-editor-backgrounds" role="group">
          <p id="photo-filter-title">Filters</p>
          {PHOTO_FILTERS.map(({ label, look }) => (
            <button aria-pressed={sameLook(edit, look)} className="product-button product-button-secondary" key={label} onClick={() => change(look)} type="button">
              {label}
            </button>
          ))}
          <button className="product-button product-button-secondary" onClick={autoFix} type="button">Auto fix</button>
        </div>
        <details className="photo-editor-tune">
          <summary>Fine tune</summary>
          {SLIDERS.map(({ name, label, min, max }) => (
            <label key={name}>
              <span>{label}</span>
              <input max={max} min={min} onChange={(event) => change({ [name]: Number(event.target.value) })} step={1} type="range" value={edit[name]} />
            </label>
          ))}
        </details>
        <button
          aria-pressed={comparing}
          className="product-button product-button-secondary"
          disabled={sameLook(edit, PLAIN_LOOK)}
          onBlur={() => setComparing(false)}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") setComparing(true); }}
          onKeyUp={() => setComparing(false)}
          onPointerCancel={() => setComparing(false)}
          onPointerDown={() => setComparing(true)}
          onPointerLeave={() => setComparing(false)}
          onPointerUp={() => setComparing(false)}
          type="button"
        >
          Hold to see without filters
        </button>
      </fieldset>

      {progressText && <p className="photo-editor-warning" role="status">{progressText}</p>}
      {tooSmall && (
        <p className="photo-editor-warning" role="status">
          This part of the photo is small and may look blurry. Make the box bigger or use a larger photo.
        </p>
      )}
      <div className="photo-editor-actions">
        <button className="product-button product-button-secondary" disabled={!bitmap || working} onClick={reset} type="button">
          Reset
        </button>
        <button className="product-button product-button-secondary" disabled={working} onClick={onSkip} type="button">
          {skipLabel}
        </button>
        <button className="product-button product-button-primary" disabled={!bitmap || working} onClick={apply} type="button">
          {working && !progressText ? "Preparing…" : applyLabel}
        </button>
      </div>
      </>)}
      {error && <p className="product-field-error" role="alert">{error}</p>}
    </dialog>
  );
}
