// Optional customer accounts. Customers sign in with a code sent to their email, which
// also proves the email is theirs. This is separate from the admin's Google sign-in.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readCheckoutBody } from "./checkout-request.ts";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { validateCheckoutDetails } from "./checkout-validation.ts";
import { signInEmail } from "./customer-email-message.ts";
import { readEmailContent, type EmailWording } from "./email-content.ts";
import { isUuid } from "./inventory-validation.ts";
import { post } from "./order-alerts.ts";
import { ORDER_EMAIL } from "./order-contact.ts";

type Env = Record<string, string | undefined>;
export type AccountPool = CheckoutPool & {
  query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
type SendCode = (email: string, code: string, id: string, wording: EmailWording) => Promise<void>;

// The names match the boxes at checkout.
export type SavedDetails = {
  name: string; mobile: string; deliveryLine1: string; deliveryLine2: string;
  deliveryCity: string; deliveryState: string; deliveryPin: string;
};
export type CustomerAccount = { id: string; email: string; details: SavedDetails | null };
export type AccountOrder = {
  orderNumber: string; status: string; placedAt: string; total: string;
  items: { productId: string | null; name: string; quantity: number; lineTotal: string; colour: string | null }[];
  shipments: { carrier: string; number: string | null; url: string | null }[];
};

export const ACCOUNT_COOKIE = "beaulakrafts-account";
const SESSION_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_TRIES = 5;
const CODES_PER_HOUR = 5;
// Codes share the email allowance with order emails, so misuse must not use it all up.
const SHOP_CODES_PER_DAY = 50;
const WARN_AT_CODES = 40;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function cleanEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/.test(email) ? email : null;
}

function hashCode(email: string, code: string, secret: string) {
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("The sign-in secret is not configured.");
  return createHmac("sha256", secret).update(`customer-sign-in:${email}:${code}`).digest("hex");
}

// Off until CUSTOMER_EMAIL_FROM is set, like the order emails.
export function codeSender(env: Env = process.env, request: typeof fetch = fetch): SendCode | null {
  const { RESEND_API_KEY: key, CUSTOMER_EMAIL_FROM: from } = env;
  if (!key || !from) return null;
  return (email, code, id, wording) => post(request, "https://api.resend.com/emails", {
    Authorization: `Bearer ${key}`, "Idempotency-Key": `customer_sign_in/${id}`,
  }, { from, to: [email], reply_to: ORDER_EMAIL, ...signInEmail(code, wording) });
}

// Never says whether the email has ordered before.
export async function sendSignInCode(
  pool: AccountPool, email: string, send: SendCode, secret: string, warn: () => void = () => {},
): Promise<{ id: string } | "wait" | "busy"> {
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const codeHash = hashCode(email, code, secret);
  const result = await checkoutTransaction(pool, async (client) => {
    // One at a time, so requests arriving together can't slip past the limits.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('customer-sign-in-codes', 0))", []);
    const { rows } = await client.query(
      `SELECT count(*)::int AS today,
              count(*) FILTER (WHERE email = $1 AND created_at > clock_timestamp() - interval '1 minute')::int AS minute,
              count(*) FILTER (WHERE email = $1 AND created_at > clock_timestamp() - interval '1 hour')::int AS hour
       FROM customer_login_codes WHERE created_at > clock_timestamp() - interval '1 day'`,
      [email],
    );
    if (Number(rows[0].minute) > 0 || Number(rows[0].hour) >= CODES_PER_HOUR) return "wait" as const;
    if (Number(rows[0].today) >= SHOP_CODES_PER_DAY) return "busy" as const;
    if (Number(rows[0].today) >= WARN_AT_CODES) warn();
    const saved = await client.query(
      `INSERT INTO customer_login_codes (email, code_hash, expires_at)
       VALUES ($1, $2, clock_timestamp() + $3 * interval '1 minute') RETURNING id`,
      [email, codeHash, CODE_MINUTES],
    );
    return { id: saved.rows[0].id as string };
  });
  if (typeof result === "string") {
    if (result === "busy") console.error("The daily limit for customer sign-in codes was reached.");
    return result;
  }
  try {
    await send(email, code, result.id, (await readEmailContent(pool)).customer_sign_in);
  } catch (error) {
    // Lets the customer ask again at once.
    await pool.query("DELETE FROM customer_login_codes WHERE id = $1", [result.id]);
    throw error;
  }
  return result;
}

// Returns the new session's secret, or null when the code is wrong, used or too old.
// The id ties the code to the page that asked for it, so a stranger's guesses don't use up its tries.
export async function signInWithCode(pool: AccountPool, email: string, id: string, code: string, secret: string) {
  const given = Buffer.from(hashCode(email, code, secret));
  return checkoutTransaction(pool, async (client) => {
    // The try is counted before the code is compared.
    const { rows } = await client.query(
      `UPDATE customer_login_codes SET attempts = attempts + 1
       WHERE id = $3 AND email = $1 AND used_at IS NULL AND attempts < $2 AND expires_at > clock_timestamp()
       RETURNING id, code_hash`,
      [email, MAX_TRIES, id],
    );
    if (rows.length !== 1 || !timingSafeEqual(given, Buffer.from(rows[0].code_hash as string))) return null;
    await client.query("UPDATE customer_login_codes SET used_at = clock_timestamp() WHERE id = $1", [rows[0].id]);
    const account = await client.query(
      `INSERT INTO customer_accounts (email) VALUES ($1)
       ON CONFLICT (email) DO UPDATE SET last_login_at = now() RETURNING id`,
      [email],
    );
    const token = randomBytes(32).toString("hex");
    await client.query(
      `INSERT INTO customer_sessions (token_hash, account_id, expires_at)
       VALUES ($1, $2, clock_timestamp() + $3 * interval '1 day')`,
      [sha256(token), account.rows[0].id, SESSION_DAYS],
    );
    return token;
  });
}

export async function findAccount(pool: AccountPool, token: unknown): Promise<CustomerAccount | null> {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  const { rows } = await pool.query(
    `SELECT a.id, a.email, a.name, a.phone_e164, a.address_line_1, a.address_line_2, a.city,
            a.state_or_union_territory, a.postal_code
     FROM customer_sessions s JOIN customer_accounts a ON a.id = s.account_id
     WHERE s.token_hash = $1 AND s.expires_at > clock_timestamp()`,
    [sha256(token)],
  );
  if (rows.length !== 1) return null;
  return { id: rows[0].id as string, email: rows[0].email as string, details: rows[0].name ? toDetails(rows[0]) : null };
}

function toDetails(row: Record<string, unknown>): SavedDetails {
  const text = (key: string) => (typeof row[key] === "string" ? row[key] as string : "");
  return {
    name: text("name"), mobile: text("phone_e164"), deliveryLine1: text("address_line_1"),
    deliveryLine2: text("address_line_2"), deliveryCity: text("city"),
    deliveryState: text("state_or_union_territory"), deliveryPin: text("postal_code"),
  };
}

// Paid orders placed with this email, including those from before the account existed.
export async function accountOrders(pool: AccountPool, email: string): Promise<AccountOrder[]> {
  const { rows } = await pool.query(
    `SELECT o.order_number, o.status, o.placed_at, o.total_amount::text AS total,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'name', i.product_name_snapshot,
              'quantity', i.quantity, 'lineTotal', i.line_total_snapshot::text,
              'colour', i.customisation_snapshot->>'colour') ORDER BY i.id)
              FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('carrier', s.carrier_name,
              'number', s.tracking_number, 'url', s.tracking_url) ORDER BY s.created_at, s.id)
              FROM shipments s WHERE s.order_id = o.id AND s.status <> 'cancelled'), '[]'::jsonb) AS shipments
     FROM orders o
     WHERE lower(btrim(o.contact_email)) = $1 AND o.paid_at IS NOT NULL
     ORDER BY o.placed_at DESC, o.id LIMIT 50`,
    [email],
  );
  return rows.map((row) => ({
    orderNumber: row.order_number as string, status: row.status as string,
    placedAt: (row.placed_at as Date).toISOString(), total: row.total as string,
    items: row.items as AccountOrder["items"], shipments: row.shipments as AccountOrder["shipments"],
  }));
}

// Offered as a starting point on the account page. Nothing is saved until they press Save.
export async function lastOrderDetails(pool: AccountPool, email: string): Promise<SavedDetails | null> {
  const { rows } = await pool.query(
    `SELECT a.recipient_name AS name, a.phone_e164, a.address_line_1, a.address_line_2, a.city,
            a.state_or_union_territory, a.postal_code
     FROM orders o JOIN order_addresses a ON a.order_id = o.id AND a.address_type = 'shipping'
     WHERE lower(btrim(o.contact_email)) = $1 AND o.paid_at IS NOT NULL
     ORDER BY o.placed_at DESC, o.id LIMIT 1`,
    [email],
  );
  return rows.length ? toDetails(rows[0]) : null;
}

const headers = { "Cache-Control": "no-store" };

async function readBody(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return { error: Response.json({ error: "Send the request as JSON." }, { status: 415, headers }) };
  }
  return readCheckoutBody(request);
}

function unavailable(what: string, error: unknown) {
  console.error(what, { reason: error instanceof Error ? error.message : "unknown" });
  return Response.json({ error: "Accounts are not available right now. Please try again soon." }, { status: 503, headers });
}

function accountCookie(request: Request, value: string, seconds: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${ACCOUNT_COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`;
}

function requestToken(request: Request) {
  const match = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${ACCOUNT_COOKIE}=([0-9a-f]{64})(?:;|$)`));
  return match?.[1] ?? null;
}

export async function handleSendCode(
  request: Request, pool: AccountPool, send = codeSender(), secret = process.env.CHECKOUT_RATE_LIMIT_SECRET ?? "",
  warn: () => void = () => {},
) {
  const parsed = await readBody(request);
  if (parsed.error) return parsed.error;
  const email = cleanEmail(parsed.body.email);
  if (!email) return Response.json({ error: "Enter a valid email address." }, { status: 400, headers });
  if (!send) return unavailable("Customer sign-in emails are not set up.", null);
  try {
    const result = await sendSignInCode(pool, email, send, secret, warn);
    if (typeof result !== "string") return Response.json({ sent: true, requestId: result.id }, { headers });
    return Response.json({
      error: result === "wait"
        ? "We've just sent you a code. Check your inbox and spam, or wait a few minutes to ask for another."
        : "We can't send any more codes today. You can still track an order with its order number.",
    }, { status: 429, headers });
  } catch (error) {
    return unavailable("A customer sign-in code was not sent.", error);
  }
}

export async function handleSignIn(
  request: Request, pool: AccountPool, secret = process.env.CHECKOUT_RATE_LIMIT_SECRET ?? "",
) {
  const parsed = await readBody(request);
  if (parsed.error) return parsed.error;
  const email = cleanEmail(parsed.body.email);
  const code = typeof parsed.body.code === "string" ? parsed.body.code.replace(/\s/g, "") : "";
  const id = parsed.body.requestId;
  try {
    const token = email && isUuid(id) && /^\d{6}$/.test(code) ? await signInWithCode(pool, email, id, code, secret) : null;
    if (!token) {
      return Response.json({ error: "That code is wrong or too old. Check it, or ask for a new one." }, { status: 400, headers });
    }
    return Response.json({ signedIn: true }, {
      headers: { ...headers, "Set-Cookie": accountCookie(request, token, SESSION_DAYS * 86_400) },
    });
  } catch (error) {
    return unavailable("Customer sign-in failed.", error);
  }
}

export async function handleSignOut(request: Request, pool: AccountPool) {
  const token = requestToken(request);
  try {
    if (token) await pool.query("DELETE FROM customer_sessions WHERE token_hash = $1", [sha256(token)]);
    return Response.json({ signedOut: true }, { headers: { ...headers, "Set-Cookie": accountCookie(request, "", 0) } });
  } catch (error) {
    return unavailable("Customer sign-out failed.", error);
  }
}

async function signedIn(request: Request, pool: AccountPool) {
  const account = await findAccount(pool, requestToken(request));
  return account ?? Response.json({ error: "Please sign in again." }, {
    status: 401, headers: { ...headers, "Set-Cookie": accountCookie(request, "", 0) },
  });
}

// Saves the details, or clears them when asked to remove them.
export async function handleSaveDetails(request: Request, pool: AccountPool) {
  const parsed = await readBody(request);
  if (parsed.error) return parsed.error;
  try {
    const account = await signedIn(request, pool);
    if (account instanceof Response) return account;
    let values: (string | null)[] = Array(7).fill(null);
    if (parsed.body.remove !== true) {
      // The same rules as checkout, so saved details always work there.
      const errors = validateCheckoutDetails({ ...parsed.body, email: account.email, billingSame: true });
      if (Object.keys(errors).length) return Response.json({ errors }, { status: 400, headers });
      const text = (key: string) => (typeof parsed.body[key] === "string" ? (parsed.body[key] as string).trim() : "");
      values = [
        text("name"), `+91${text("mobile").replace(/[\s-]/g, "").replace(/^(?:\+91|0)/, "")}`,
        text("deliveryLine1"), text("deliveryLine2") || null, text("deliveryCity"), text("deliveryState"), text("deliveryPin"),
      ];
    }
    await pool.query(
      `UPDATE customer_accounts SET name = $2, phone_e164 = $3, address_line_1 = $4, address_line_2 = $5,
              city = $6, state_or_union_territory = $7, postal_code = $8
       WHERE id = $1`,
      [account.id, ...values],
    );
    return Response.json({ saved: true }, { headers });
  } catch (error) {
    return unavailable("Customer details were not saved.", error);
  }
}

// Order records stay, as the privacy policy says. Signed-in devices go with the account.
export async function handleDeleteAccount(request: Request, pool: AccountPool) {
  try {
    const account = await signedIn(request, pool);
    if (account instanceof Response) return account;
    await pool.query("DELETE FROM customer_accounts WHERE id = $1", [account.id]);
    return Response.json({ deleted: true }, { headers: { ...headers, "Set-Cookie": accountCookie(request, "", 0) } });
  } catch (error) {
    return unavailable("A customer account was not deleted.", error);
  }
}
