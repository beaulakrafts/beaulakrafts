// Tells the shop owner about orders customers have paid for. Alerts are claimed
// in the database first, so the payment webhook and the half-hourly job never
// send the same one twice, and a failed alert is tried again by the job.
type Env = Record<string, string | undefined>;
type Pool = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
export type AlertChannel = "email" | "whatsapp";
export type AlertOrder = {
  id: string; orderNumber: string; total: string; needsReview: boolean;
  items: { name: string; quantity: number }[];
};
type Send = (order: AlertOrder) => Promise<void>;

const ORDERS_URL = "https://beaulakrafts.com/admin/orders";
const PER_RUN = 3;

export async function post(request: typeof fetch, url: string, headers: Record<string, string>, body: unknown) {
  const response = await request(url, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(4000),
  });
  // The reply can repeat the phone number or email, so only its status is kept.
  if (!response.ok) throw new Error(`The alert service answered ${response.status}.`);
}

export function alertEmail(order: AlertOrder) {
  const lines = order.items.map((item) => `${item.quantity} x ${item.name}`);
  return {
    subject: order.needsReview
      ? `Payment needs your check: order ${order.orderNumber}`
      : `New paid order ${order.orderNumber} - ₹${order.total}`,
    text: [
      order.needsReview
        ? "A payment arrived but the order could not be confirmed automatically. Please check it."
        : "You have a new paid order.",
      "", `Order: ${order.orderNumber}`, `Total: ₹${order.total}`, ...lines,
      "", `Open the order: ${ORDERS_URL}/${order.id}`,
    ].join("\n"),
  };
}

export function alertSenders(env: Env = process.env, request: typeof fetch = fetch) {
  const senders: Partial<Record<AlertChannel, Send>> = {};
  const { RESEND_API_KEY: resendKey, ORDER_ALERT_EMAIL_TO: emailTo } = env;
  if (resendKey && emailTo) {
    senders.email = (order) => post(request, "https://api.resend.com/emails", {
      Authorization: `Bearer ${resendKey}`,
      "Idempotency-Key": `order-alert/${order.id}/${order.needsReview ? "review" : "paid"}`,
    }, {
      from: env.ORDER_ALERT_EMAIL_FROM || "BeaulaKrafts orders <onboarding@resend.dev>",
      to: [emailTo], ...alertEmail(order),
    });
  }
  const { WHATSAPP_ACCESS_TOKEN: token, WHATSAPP_PHONE_NUMBER_ID: from, ORDER_ALERT_WHATSAPP_TO: to } = env;
  if (token && from && to) {
    // WhatsApp only allows approved templates for messages a business starts.
    senders.whatsapp = (order) => post(request, `https://graph.facebook.com/v27.0/${encodeURIComponent(from)}/messages`,
      { Authorization: `Bearer ${token}` }, {
        messaging_product: "whatsapp", to, type: "template",
        template: {
          name: env.ORDER_ALERT_WHATSAPP_TEMPLATE || "new_paid_order", language: { code: "en" },
          components: [{ type: "body", parameters: [
            { type: "text", text: order.orderNumber }, { type: "text", text: `₹${order.total}` },
          ] }],
        },
      });
  }
  return senders;
}

async function claim(pool: Pool, channel: AlertChannel): Promise<AlertOrder[]> {
  const result = await pool.query(
    `WITH due AS (
       SELECT o.id FROM orders o
       LEFT JOIN order_alerts a ON a.order_id = o.id AND a.channel = $1
       WHERE (o.paid_at IS NOT NULL OR o.status = 'manual_payment_review')
         AND o.created_at > clock_timestamp() - interval '3 days'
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
     SELECT o.id, o.order_number, o.total_amount::text AS total, o.paid_at IS NULL AS needs_review,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.product_name_snapshot,
              'quantity', i.quantity) ORDER BY i.id) FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items
     FROM claimed JOIN orders o ON o.id = claimed.order_id`,
    [channel, PER_RUN],
  );
  return result.rows.map((row) => ({
    id: row.id as string, orderNumber: row.order_number as string, total: row.total as string,
    needsReview: row.needs_review as boolean, items: row.items as AlertOrder["items"],
  }));
}

export async function sendOrderAlerts(pool: Pool, senders = alertSenders()) {
  const result = { sent: 0, failed: 0 };
  await Promise.all(Object.entries(senders).map(async ([name, send]) => {
    const channel = name as AlertChannel;
    for (const order of await claim(pool, channel)) {
      try {
        await send(order);
      } catch (error) {
        result.failed++;
        console.error("A new-order alert was not sent and will be retried.",
          { channel, orderId: order.id, reason: error instanceof Error ? error.message : "unknown" });
        continue;
      }
      await pool.query("UPDATE order_alerts SET sent_at = clock_timestamp() WHERE order_id = $1 AND channel = $2",
        [order.id, channel]);
      result.sent++;
    }
  }));
  return result;
}
