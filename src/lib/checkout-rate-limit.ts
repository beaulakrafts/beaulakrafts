import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";

function networkAddress(ip: string) {
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) throw new Error("Trusted client IP is unavailable.");
  const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [left, right] = address.split("::");
  const a = left ? left.split(":") : [];
  const b = right ? right.split(":") : [];
  const parts = right === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b];
  if (parts.length !== 8) throw new Error("Invalid trusted client IP.");
  const words = parts.map((part) => parseInt(part, 16));
  if (words.slice(0, 5).every((part) => part === 0) && words[5] === 0xffff) {
    return `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  }
  return words.slice(0, 4).map((part) => part.toString(16)).join(":") + "::/64";
}

// Requests allowed each minute from one network address. Many phones in India
// share an address, so browsing is given plenty of room.
const LIMITS = { browse: 240, validate: 40, order: 10, track: 10, accountCode: 10, account: 30, codeEmail: 10 };
export type RateLimitKind = keyof typeof LIMITS;

// Sign-in emails share one daily limit for the whole shop, so one visitor gets only part of it.
const CODE_EMAILS = [{ minutes: 60, limit: 8 }, { minutes: 1440, limit: 15 }];

// Stands for a network address without saving it.
export function visitorHash(ip: string, secret: string) {
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("Checkout rate-limit secret is not configured.");
  return createHmac("sha256", secret).update(`ip:${networkAddress(ip)}`).digest("hex");
}

export async function checkCheckoutRateLimit(
  pool: CheckoutPool,
  input: { ip: string; secret: string; kind: RateLimitKind; idempotencyKey?: string },
) {
  if (Buffer.byteLength(input.secret, "utf8") < 32) throw new Error("Checkout rate-limit secret is not configured.");
  const hash = (value: string) => createHmac("sha256", input.secret).update(value).digest("hex");
  const visitor = visitorHash(input.ip, input.secret);
  const buckets = [{ scope: `${input.kind}:ip`, hash: visitor, limit: LIMITS[input.kind], minutes: 1 }];
  if (input.kind === "codeEmail") {
    buckets.push(...CODE_EMAILS.map((bucket) => ({ ...bucket, scope: `codeEmail:${bucket.minutes}`, hash: visitor })));
  }
  const key = input.idempotencyKey?.toLowerCase();
  if (input.kind === "order" && key && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)) {
    buckets.push({ scope: "order:key", hash: hash(`key:${key}`), limit: 10, minutes: 1 });
  }
  return checkoutTransaction(pool, async (client) => {
    let allowed = true;
    let retryAfter = 0;
    for (const bucket of buckets) {
      const { rows } = await client.query(
        `INSERT INTO checkout_rate_limits (scope, subject_hash, window_started_at, hits)
         VALUES ($1, $2, clock_timestamp(), 1)
         ON CONFLICT (scope, subject_hash) DO UPDATE SET
           hits = CASE WHEN checkout_rate_limits.window_started_at <= clock_timestamp() - $3 * interval '1 minute'
                       THEN 1 ELSE checkout_rate_limits.hits + 1 END,
           window_started_at = CASE WHEN checkout_rate_limits.window_started_at <= clock_timestamp() - $3 * interval '1 minute'
                                    THEN clock_timestamp() ELSE checkout_rate_limits.window_started_at END
         RETURNING hits, GREATEST(1, CEIL(EXTRACT(EPOCH FROM
           (window_started_at + $3 * interval '1 minute' - clock_timestamp()))))::integer AS retry_after`,
        [bucket.scope, bucket.hash, bucket.minutes],
      );
      if (Number(rows[0].hits) > bucket.limit) {
        allowed = false;
        retryAfter = Math.max(retryAfter, Number(rows[0].retry_after));
      }
    }
    return { allowed, retryAfter };
  });
}
