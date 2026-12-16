import { readCheckoutBody } from "./checkout-request.ts";

type Pool = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
export type TrackedOrder = {
  orderNumber: string; status: string;
  items: { name: string; quantity: number }[];
  shipments: { carrier: string; number: string | null; url: string | null }[];
};

// Customers may type the number in small letters or leave out the "BK-".
export function cleanOrderNumber(value: unknown) {
  const text = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[0-9A-Z-]{6,45}$/.test(text)) return null;
  return text.startsWith("BK-") ? text : `BK-${text}`;
}

// Needs both the order number and the email used at checkout. It returns no
// name, address, phone number or price.
export async function findTrackedOrder(pool: Pool, input: Record<string, unknown>): Promise<TrackedOrder | null> {
  const orderNumber = cleanOrderNumber(input.orderNumber);
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!orderNumber || !email || email.length > 254) return null;
  const { rows } = await pool.query(
    `SELECT o.order_number, o.status,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.product_name_snapshot,
              'quantity', i.quantity) ORDER BY i.id) FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('carrier', s.carrier_name,
              'number', s.tracking_number, 'url', s.tracking_url) ORDER BY s.created_at, s.id)
              FROM shipments s WHERE s.order_id = o.id AND s.status <> 'cancelled'), '[]'::jsonb) AS shipments
     FROM orders o
     WHERE o.order_number = $1 AND lower(btrim(o.contact_email)) = $2 AND o.paid_at IS NOT NULL`,
    [orderNumber, email],
  );
  if (rows.length !== 1) return null;
  return {
    orderNumber: rows[0].order_number as string, status: rows[0].status as string,
    items: rows[0].items as TrackedOrder["items"], shipments: rows[0].shipments as TrackedOrder["shipments"],
  };
}

export async function handleTrackOrder(request: Request, pool: Pool) {
  const headers = { "Cache-Control": "no-store" };
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the request as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  try {
    const order = await findTrackedOrder(pool, parsed.body);
    return order ? Response.json(order, { headers }) : Response.json({
      error: "We couldn't find a paid order with that order number and email. Check both and try again.",
    }, { status: 404, headers });
  } catch {
    console.error("Order tracking lookup failed.");
    return Response.json({ error: "Order tracking is not available right now. Please try again soon." }, { status: 503, headers });
  }
}
