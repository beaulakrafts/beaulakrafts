export type MeasuredParcel = {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  grossWeightGrams: number;
};

export class DelhiveryError extends Error {
  readonly kind: "configuration" | "invalid_parcel" | "unavailable" | "timeout" | "provider";

  constructor(kind: DelhiveryError["kind"]) {
    super({
      configuration: "Shipping is not configured. Please contact the store.",
      invalid_parcel: "Actual packed parcel measurements are required before shipping can be quoted.",
      unavailable: "Delhivery service is unavailable for this destination or pickup.",
      timeout: "The shipping service timed out. Please try again.",
      provider: "The shipping service is temporarily unavailable. Please try again.",
    }[kind]);
    this.name = "DelhiveryError";
    this.kind = kind;
  }
}

type Options = {
  token: string;
  environment: "production" | "staging";
  fetch?: typeof fetch;
  timeoutMs?: number;
};

const origins = {
  production: "https://track.delhivery.com",
  staging: "https://staging-express.delhivery.com",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Delhivery One's published surface/express estimate uses max(gross, L*W*H/5000 kg).
export function chargeableWeightGrams(parcel: MeasuredParcel): number {
  const values = [parcel.lengthCm, parcel.widthCm, parcel.heightCm, parcel.grossWeightGrams];
  if (values.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new DelhiveryError("invalid_parcel");
  }
  const grams = Math.ceil(Math.max(parcel.grossWeightGrams, parcel.lengthCm * parcel.widthCm * parcel.heightCm / 5));
  if (!Number.isSafeInteger(grams) || grams > 2_147_483_647) {
    throw new DelhiveryError("invalid_parcel");
  }
  return grams;
}

export class DelhiveryClient {
  private readonly origin: string;
  private readonly token: string;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: Options) {
    if (typeof window !== "undefined" || !options.token.trim() || /[\r\n]/.test(options.token) ||
        !Object.prototype.hasOwnProperty.call(origins, options.environment) ||
        (options.timeoutMs !== undefined && (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1))) {
      throw new DelhiveryError("configuration");
    }
    this.origin = origins[options.environment];
    this.token = options.token.trim();
    this.fetcher = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private async get(path: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(path, this.origin);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new DelhiveryError("timeout"));
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([
        (async () => {
          const response = await this.fetcher(url, {
            headers: { Authorization: `Token ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
          });
          if (!response.ok) throw new DelhiveryError("provider");
          const contentLength = response.headers.get("content-length");
          if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > 65536)) {
            throw new DelhiveryError("provider");
          }
          if (!response.body) throw new DelhiveryError("provider");
          const reader = response.body.getReader();
          const decoder = new TextDecoder("utf-8", { fatal: true });
          let text = "";
          let bytes = 0;
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            bytes += chunk.value.byteLength;
            if (bytes > 65536) {
              await reader.cancel();
              throw new DelhiveryError("provider");
            }
            text += decoder.decode(chunk.value, { stream: true });
          }
          text += decoder.decode();
          return JSON.parse(text) as unknown;
        })(),
        timeout,
      ]);
    } catch (error) {
      if (error instanceof DelhiveryError) throw error;
      if (controller.signal.aborted) throw new DelhiveryError("timeout");
      throw new DelhiveryError("provider");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async serviceable(pin: string, flag: "pickup" | "pre_paid"): Promise<boolean> {
    const data = await this.get("/c/api/pin-codes/json/", { filter_codes: pin });
    if (!isRecord(data) || !Array.isArray(data.delivery_codes)) throw new DelhiveryError("provider");
    if (data.delivery_codes.length === 0) return false;
    if (data.delivery_codes.length !== 1 || !isRecord(data.delivery_codes[0]) ||
        !isRecord(data.delivery_codes[0].postal_code)) throw new DelhiveryError("provider");
    const postal = data.delivery_codes[0].postal_code;
    if (String(postal.pin) !== pin || (postal[flag] !== "Y" && postal[flag] !== "N")) {
      throw new DelhiveryError("provider");
    }
    return postal[flag] === "Y";
  }

  async quote(input: { pickupPin: string; destinationPin: string; parcel: MeasuredParcel }) {
    return this.rate({ pickupPin: input.pickupPin, destinationPin: input.destinationPin,
      chargeableWeightGrams: chargeableWeightGrams(input.parcel) });
  }

  async rate(input: { pickupPin: string; destinationPin: string; chargeableWeightGrams: number }) {
    if (!/^[1-9]\d{5}$/.test(input.pickupPin) || !/^[1-9]\d{5}$/.test(input.destinationPin)) {
      throw new DelhiveryError("configuration");
    }
    const weight = input.chargeableWeightGrams;
    if (!Number.isSafeInteger(weight) || weight < 1 || weight > 2_147_483_647) {
      throw new DelhiveryError("invalid_parcel");
    }
    if (!await this.serviceable(input.pickupPin, "pickup") ||
        !await this.serviceable(input.destinationPin, "pre_paid")) {
      throw new DelhiveryError("unavailable");
    }
    const data = await this.get("/api/kinko/v1/invoice/charges/.json", {
      md: "S", ss: "Delivered", o_pin: input.pickupPin, d_pin: input.destinationPin,
      cgm: String(weight), pt: "Pre-paid",
    });
    if (!Array.isArray(data) || data.length !== 1 || !isRecord(data[0]) ||
        typeof data[0].total_amount !== "number" || !Number.isFinite(data[0].total_amount) ||
        data[0].total_amount <= 0 || !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(data[0].total_amount))) {
      throw new DelhiveryError("provider");
    }
    return { amount: data[0].total_amount.toFixed(2), chargeableWeightGrams: weight };
  }
}
