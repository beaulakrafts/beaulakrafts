const CHECKOUT_TIMEOUT_MS = 10_000;

export class CheckoutFetchError extends Error {
  readonly kind: "timeout" | "aborted";

  constructor(kind: "timeout" | "aborted") {
    super(kind === "timeout"
      ? "The request timed out. Please try again."
      : "The request was cancelled. Please try again.");
    this.kind = kind;
  }
}

export async function fetchCheckoutJson(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  timeoutMs = CHECKOUT_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let rejectAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(new CheckoutFetchError(timedOut ? "timeout" : "aborted"));
    if (controller.signal.aborted) rejectAbort();
    else controller.signal.addEventListener("abort", rejectAbort, { once: true });
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { ...init, signal: controller.signal });
        const data: unknown = await response.json();
        return { ok: response.ok, status: response.status, data };
      })(),
      aborted,
    ]);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    if (rejectAbort) controller.signal.removeEventListener("abort", rejectAbort);
  }
}
