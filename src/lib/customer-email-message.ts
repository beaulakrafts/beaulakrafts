// Builds the text and designed versions of a customer email. Admin uses it for the
// preview too, so it must not need anything that only runs on the server.
import { emailHtml } from "./customer-email-html.ts";
import { DEFAULT_EMAIL_CONTENT, ORDER_PLACEHOLDER, type EmailWording, type OrderEmailKind } from "./email-content.ts";
import { ORDER_PHONE_DISPLAY } from "./order-contact.ts";

type Env = Record<string, string | undefined>;
export type Shipment = { carrier: string; number: string | null; url: string | null };
export type CustomerOrder = {
  id: string; orderNumber: string; name: string; email: string; total: string; delivery: string;
  items: { name: string; quantity: number; lineTotal: string; photoKey?: string | null }[];
  shipments: Shipment[];
};

const TRACK_URL = "https://beaulakrafts.com/track-order";

const rupees = (amount: string) => `₹${amount.replace(/\.00$/, "")}`;

// The site makes a small copy of the photo, in a format the email app can show.
function photoUrl(key: string | null | undefined, env: Env) {
  const base = env.R2_PUBLIC_BASE_URL?.replace(/\/+$/, "");
  return key && base
    ? `https://beaulakrafts.com/_next/image?url=${encodeURIComponent(`${base}/${key}`)}&w=256&q=75` : null;
}

export function signInEmail(code: string, wording: EmailWording = DEFAULT_EMAIL_CONTENT.customer_sign_in) {
  const paragraphs = (text: string) => text.split(/\s*\n\s*/).filter(Boolean);
  const message = paragraphs(wording.message);
  const notes = ["This code works once, for the next 10 minutes.", ...paragraphs(wording.note)];
  return {
    subject: wording.subject,
    text: [...message, code, ...notes, "BeaulaKrafts"].join("\n\n"),
    html: emailHtml({ heading: wording.heading, intro: message, rows: [], notes, code, preview: message[0] ?? "" }),
  };
}

export function customerEmail(
  kind: OrderEmailKind, order: CustomerOrder, env: Env = process.env,
  wording: EmailWording = DEFAULT_EMAIL_CONTENT[kind],
) {
  const fill = (text: string) => text.replaceAll(ORDER_PLACEHOLDER, order.orderNumber);
  const paragraphs = (text: string) => fill(text).split(/\s*\n\s*/).filter(Boolean);
  const subject = fill(wording.subject), heading = fill(wording.heading);
  const message = paragraphs(wording.message), note = paragraphs(wording.note);
  const itemRows = order.items.map((item) => ({
    label: `${item.quantity} x ${item.name}`, value: rupees(item.lineTotal), photo: photoUrl(item.photoKey, env),
  }));
  const hello = `Hi ${order.name.trim().split(/\s+/)[0]},`;
  const questions = `Questions? Reply to this email or WhatsApp us on ${ORDER_PHONE_DISPLAY}.`;
  const orderUrl = `${TRACK_URL}?order=${encodeURIComponent(order.orderNumber)}`;
  const track = `Check your order any time: ${orderUrl}`;
  if (kind === "customer_paid") {
    return {
      subject,
      text: [
        hello, "", message.join("\n\n"), "",
        ...order.items.map((item) => `${item.quantity} x ${item.name}: ${rupees(item.lineTotal)}`),
        `Delivery: ${rupees(order.delivery)}`, `Total paid: ${rupees(order.total)}`, "",
        note.join("\n\n"), "", track, "", questions, "", "BeaulaKrafts",
      ].join("\n"),
      html: emailHtml({
        heading,
        intro: [hello, ...message],
        rows: [
          ...itemRows,
          { label: "Delivery", value: rupees(order.delivery) },
          { label: "Total paid", value: rupees(order.total), strong: true },
        ],
        button: { label: "Check your order", url: orderUrl },
        notes: [...note, questions],
        orderNumber: order.orderNumber,
        preview: message[0] ?? "",
      }),
    };
  }
  // One parcel gets the button to its courier; otherwise it opens the order page, which lists them all.
  const parcelUrl = order.shipments.length === 1 ? order.shipments[0].url : null;
  return {
    subject,
    text: [
      hello, "", message.join("\n\n"), "",
      ...order.shipments.flatMap((shipment) => [
        `Courier: ${shipment.carrier}`,
        ...(shipment.number ? [`Tracking number: ${shipment.number}`] : []),
        ...(shipment.url ? [`Track your parcel: ${shipment.url}`] : []), "",
      ]),
      note.join("\n\n"), "", track, "", questions, "", "BeaulaKrafts",
    ].join("\n"),
    html: emailHtml({
      heading,
      intro: [hello, ...message],
      rows: [
        ...itemRows.map((row) => ({ ...row, value: "" })),
        ...order.shipments.flatMap((shipment) => [
          { label: "Courier", value: shipment.carrier },
          ...(shipment.number ? [{ label: "Tracking number", value: shipment.number }] : []),
        ]),
      ],
      button: parcelUrl && /^https?:\/\//i.test(parcelUrl)
        ? { label: "Track your parcel", url: parcelUrl }
        : { label: "Check your order", url: orderUrl },
      notes: [...note, questions],
      orderNumber: order.orderNumber,
      preview: message[0] ?? "",
    }),
  };
}
