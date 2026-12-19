// Emails customers when their payment is confirmed and when their order ships.
// Like the owner's alerts, each email is claimed in the database first, so it
// is sent once, and the half-hourly job retries any that fail.
import { customerEmail, type CustomerOrder, type Shipment } from "./customer-email-message.ts";
import { readEmailContent, type CustomerEmailKind, type EmailWording } from "./email-content.ts";
import { alertSenders, post, sendOrderAlerts } from "./order-alerts.ts";
import { ORDER_EMAIL } from "./order-contact.ts";

type Env = Record<string, string | undefined>;
type Pool = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type Send = (kind: CustomerEmailKind, order: CustomerOrder, wording?: EmailWording) => Promise<void>;

const PER_RUN = 3;

// A day is enough for retries, and stops old orders being emailed late.
const DUE: Record<CustomerEmailKind, string> = {
  customer_paid: `o.status IN ('paid', 'processing', 'partially_shipped', 'shipped')
    AND o.paid_at > clock_timestamp() - interval '1 day'`,
  customer_shipped: `o.status = 'shipped' AND o.updated_at > clock_timestamp() - interval '1 day'
    AND EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id AND s.status <> 'cancelled')`,
};

// Off until CUSTOMER_EMAIL_FROM is set, so previews never email customers.
export function customerSender(env: Env = process.env, request: typeof fetch = fetch): Send | null {
  const { RESEND_API_KEY: key, CUSTOMER_EMAIL_FROM: from } = env;
  if (!key || !from) return null;
  return (kind, order, wording) => post(request, "https://api.resend.com/emails", {
    Authorization: `Bearer ${key}`, "Idempotency-Key": `${kind}/${order.id}`,
  }, { from, to: [order.email], reply_to: ORDER_EMAIL, ...customerEmail(kind, order, env, wording) });
}

async function claim(pool: Pool, kind: CustomerEmailKind): Promise<CustomerOrder[]> {
  const result = await pool.query(
    `WITH due AS (
       SELECT o.id FROM orders o
       LEFT JOIN order_alerts a ON a.order_id = o.id AND a.channel = $1
       WHERE ${DUE[kind]}
         AND (a.order_id IS NULL OR (a.sent_at IS NULL AND a.attempts < 10
           AND a.last_attempt_at < clock_timestamp() - interval '2 minutes'))
       ORDER BY o.created_at LIMIT $2
     ), claimed AS (
       INSERT INTO order_alerts (order_id, channel) SELECT id, $1 FROM due
       ON CONFLICT (order_id, channel) DO UPDATE
         SET attempts = order_alerts.attempts + 1, last_attempt_at = clock_timestamp()
         WHERE order_alerts.sent_at IS NULL
           AND order_alerts.last_attempt_at < clock_timestamp() - interval '2 minutes'
       RETURNING order_id
     )
     SELECT o.id, o.order_number, o.contact_name, o.contact_email,
            o.total_amount::text AS total, o.shipping_amount::text AS delivery,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.product_name_snapshot,
              'quantity', i.quantity, 'lineTotal', i.line_total_snapshot::text, 'photoKey', ma.object_key) ORDER BY i.id)
              FROM order_items i
              LEFT JOIN products p ON p.id = i.product_id
              LEFT JOIN product_images pi ON pi.id = p.main_image_id
              LEFT JOIN media_assets ma ON ma.id = pi.media_asset_id
              WHERE i.order_id = o.id), '[]'::jsonb) AS items,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('carrier', s.carrier_name,
              'number', s.tracking_number, 'url', s.tracking_url) ORDER BY s.created_at, s.id)
              FROM shipments s WHERE s.order_id = o.id AND s.status <> 'cancelled'), '[]'::jsonb) AS shipments
     FROM claimed JOIN orders o ON o.id = claimed.order_id`,
    [kind, PER_RUN],
  );
  return result.rows.map((row) => ({
    id: row.id as string, orderNumber: row.order_number as string,
    name: row.contact_name as string, email: row.contact_email as string,
    total: row.total as string, delivery: row.delivery as string,
    items: row.items as CustomerOrder["items"], shipments: row.shipments as Shipment[],
  }));
}

export async function sendCustomerEmails(pool: Pool, send = customerSender()) {
  const result = { sent: 0, failed: 0 };
  if (!send) return result;
  for (const kind of ["customer_paid", "customer_shipped"] as const) {
    const orders = await claim(pool, kind);
    if (!orders.length) continue;
    const wording = (await readEmailContent(pool))[kind];
    for (const order of orders) {
      try {
        await send(kind, order, wording);
      } catch (error) {
        result.failed++;
        console.error("A customer email was not sent and will be retried.",
          { kind, orderId: order.id, reason: error instanceof Error ? error.message : "unknown" });
        continue;
      }
      await pool.query("UPDATE order_alerts SET sent_at = clock_timestamp() WHERE order_id = $1 AND channel = $2",
        [order.id, kind]);
      result.sent++;
    }
  }
  return result;
}

// Never throws, and a problem with one kind of email does not stop the other.
export async function sendOrderEmails(pool: Pool) {
  const [owner, customer] = await Promise.allSettled([
    sendOrderAlerts(pool, alertSenders()), sendCustomerEmails(pool),
  ]);
  if (owner.status === "rejected") console.error("New-order alerts could not run.", owner.reason);
  if (customer.status === "rejected") console.error("Customer emails could not run.", customer.reason);
  return {
    owner: owner.status === "fulfilled" ? owner.value : null,
    customer: customer.status === "fulfilled" ? customer.value : null,
  };
}
