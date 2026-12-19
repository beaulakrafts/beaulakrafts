// Finds the product in a photo, away from the page so the page stays responsive.
// The model (MIT licence) is downloaded the first time and then kept by the browser.
// The photo itself never leaves this computer.
import * as ort from "onnxruntime-web/wasm";

const MODEL_URL =
  "https://huggingface.co/imgly/isnet-general-onnx/resolve/440dea96dd4a3b06bbbf5abec3e26569dd7ec49f/onnx/model_fp16.onnx";
const MODEL_CACHE = "cut-out-model-1";
const MODEL_BYTES = 88_152_708;
// The file's published fingerprint, so a changed or damaged copy is never used.
const MODEL_SHA256 = "2eb4b5dda7ec41c617e59706e5aafa1f978c9a5f983d2518d9f0ae4d6eb04f20";
const MASK_SIDE = 1024;

export type CutOutReply =
  | { type: "download"; percent: number }
  | { type: "working" }
  | { type: "mask"; mask: Uint8ClampedArray<ArrayBuffer> }
  | { type: "error"; message: string };

const reply = (message: CutOutReply) => self.postMessage(message);

async function isGenuine(model: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", model));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("") === MODEL_SHA256;
}

async function loadModel() {
  const saved = await caches.open(MODEL_CACHE).catch(() => null);
  const kept = await saved?.match(MODEL_URL);
  if (kept) {
    const model = new Uint8Array(await kept.arrayBuffer());
    if (await isGenuine(model)) return model;
  }

  const response = await fetch(MODEL_URL, { referrerPolicy: "no-referrer" });
  if (!response.ok || !response.body) throw new Error("download");
  const model = new Uint8Array(MODEL_BYTES);
  const reader = response.body.getReader();
  let received = 0;
  let shown = -1;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    model.set(part.value, received);
    received += part.value.length;
    const percent = Math.floor((received / MODEL_BYTES) * 100);
    if (percent !== shown) reply({ type: "download", percent: (shown = percent) });
  }
  if (received !== MODEL_BYTES || !(await isGenuine(model))) throw new Error("download");
  // Without room to keep it, the next photo simply downloads it again.
  await saved?.put(MODEL_URL, new Response(model)).catch(() => undefined);
  return model;
}

let session: Promise<ort.InferenceSession> | undefined;

self.onmessage = async ({ data }: MessageEvent<Uint8ClampedArray>) => {
  try {
    session ??= loadModel().then((model) => ort.InferenceSession.create(model));
    const ready = await session.catch(() => {
      session = undefined;
      throw new Error("The background tool could not be downloaded. Check your internet and try again.");
    });
    reply({ type: "working" });
    const pixels = MASK_SIDE * MASK_SIDE;
    const input = new Float32Array(pixels * 3);
    for (let index = 0; index < pixels; index += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        input[channel * pixels + index] = (data[index * 4 + channel] - 128) / 256;
      }
    }
    const result = await ready.run({
      [ready.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, MASK_SIDE, MASK_SIDE]),
    });
    const values = result[ready.outputNames[0]].data as Float32Array;
    reply({ type: "mask", mask: Uint8ClampedArray.from(values, (value) => value * 255) });
  } catch (reason) {
    const known = reason instanceof Error && reason.message.startsWith("The background tool");
    reply({ type: "error", message: known ? reason.message : "The background could not be changed. Try again, or use a smaller photo." });
  }
};
