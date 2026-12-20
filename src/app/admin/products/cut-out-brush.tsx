"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { copyOf, type CutOut } from "./cream-background";
import { fitSize } from "./photo-edit";

type Mode = "keep" | "erase";
// Points are in photo pixels.
type Stroke = { mode: Mode; width: number; points: { x: number; y: number }[] };

const PREVIEW_SIDE = 800;
const MODES: { mode: Mode; label: string }[] = [
  { mode: "keep", label: "Bring back" },
  { mode: "erase", label: "Erase" },
];

// Solid parts of the mask are kept in the photo; clear parts are cut away.
function paintStroke(mask: HTMLCanvasElement, { mode, width, points }: Stroke, from = 0) {
  const context = mask.getContext("2d")!;
  context.save();
  context.globalCompositeOperation = mode === "keep" ? "source-over" : "destination-out";
  context.lineCap = context.lineJoin = "round";
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(points[from].x, points[from].y);
  // A single tap still leaves a dot.
  for (const { x, y } of points.length > from + 1 ? points.slice(from + 1) : [points[from]]) context.lineTo(x, y);
  context.stroke();
  context.restore();
}

function showMask(canvas: HTMLCanvasElement, photo: HTMLCanvasElement, mask: HTMLCanvasElement) {
  const { width, height } = fitSize(photo, PREVIEW_SIDE);
  const tint = document.createElement("canvas");
  tint.width = canvas.width = width;
  tint.height = canvas.height = height;
  const over = tint.getContext("2d")!;
  over.fillStyle = "rgb(29 78 216 / 62%)";
  over.fillRect(0, 0, width, height);
  over.globalCompositeOperation = "destination-out";
  over.drawImage(mask, 0, 0, width, height);
  const context = canvas.getContext("2d")!;
  context.drawImage(photo, 0, 0, width, height);
  context.drawImage(tint, 0, 0);
}

export function CutOutBrush({
  cutOut,
  onCancel,
  onDone,
}: {
  cutOut: CutOut;
  onCancel: () => void;
  onDone: (mask: HTMLCanvasElement) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const mask = useRef<HTMLCanvasElement | null>(null);
  const stroke = useRef<(Stroke & { pointer: number }) | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [mode, setMode] = useState<Mode>("keep");
  const [size, setSize] = useState(6);

  useEffect(() => {
    const next = copyOf(cutOut.mask);
    strokes.forEach((done) => paintStroke(next, done));
    mask.current = next;
    if (canvas.current) showMask(canvas.current, cutOut.photo, next);
  }, [cutOut, strokes]);

  function pointAt(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * cutOut.photo.width,
      y: ((event.clientY - box.top) / box.height) * cutOut.photo.height,
    };
  }

  function draw(from: number) {
    if (!stroke.current || !mask.current || !canvas.current) return;
    paintStroke(mask.current, stroke.current, from);
    showMask(canvas.current, cutOut.photo, mask.current);
  }

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stroke.current = {
      pointer: event.pointerId, mode, width: (size / 100) * cutOut.photo.width, points: [pointAt(event)],
    };
    draw(0);
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (ring.current) {
      ring.current.style.left = `${((event.clientX - box.left) / box.width) * 100}%`;
      ring.current.style.top = `${((event.clientY - box.top) / box.height) * 100}%`;
    }
    if (stroke.current?.pointer !== event.pointerId) return;
    stroke.current.points.push(pointAt(event));
    draw(stroke.current.points.length - 2);
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    const done = stroke.current;
    if (done?.pointer !== event.pointerId) return;
    stroke.current = null;
    setStrokes((current) => [...current, done]);
  }

  return (
    <>
      <div className="photo-editor-stage">
        <div className="photo-crop photo-brush">
          <canvas
            aria-label="Your photo. The blue parts are cut away. Paint on it to change them."
            onPointerCancel={end}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            ref={canvas}
            role="img"
          />
          <span aria-hidden="true" className="photo-brush-ring" ref={ring} style={{ width: `${size}%` }} />
        </div>
      </div>
      <p className="photo-editor-hint">Blue parts are cut away. Paint over your product to bring it back, or over anything extra to erase it.</p>
      <div className="photo-editor-controls">
        <div aria-label="Brush" className="photo-editor-backgrounds" role="group">
          {MODES.map(({ mode: value, label }) => (
            <button aria-pressed={mode === value} className="product-button product-button-secondary" key={value} onClick={() => setMode(value)} type="button">
              {label}
            </button>
          ))}
          <button className="product-button product-button-secondary" disabled={!strokes.length} onClick={() => setStrokes(strokes.slice(0, -1))} type="button">
            Undo
          </button>
        </div>
        <label>
          <span>Brush size</span>
          <input max={20} min={1} onChange={(event) => setSize(Number(event.target.value))} step={1} type="range" value={size} />
        </label>
      </div>
      <div className="photo-editor-actions">
        <button className="product-button product-button-secondary" onClick={onCancel} type="button">Cancel</button>
        <button className="product-button product-button-primary" onClick={() => mask.current && onDone(mask.current)} type="button">Done</button>
      </div>
    </>
  );
}
