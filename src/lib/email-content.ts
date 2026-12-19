// The wording of the customer emails. The owner edits it in admin, Website Content;
// the text here is used until something is saved there.
import { ContentValidationError, record, text } from "./content-validation.ts";

export const EMAIL_CONTENT_KEY = "customer-emails";
// Replaced with the customer's own order number when the email is sent.
export const ORDER_PLACEHOLDER = "{order}";

export const EMAIL_KINDS = [
  { id: "customer_paid", name: "Order received", when: "Sent as soon as a customer pays." },
  { id: "customer_shipped", name: "On its way", when: "Sent when you mark an order as shipped." },
] as const;
export type CustomerEmailKind = (typeof EMAIL_KINDS)[number]["id"];

export const EMAIL_FIELDS = [
  { id: "subject", label: "Subject", max: 120, lines: 1 },
  { id: "heading", label: "Heading", max: 80, lines: 1 },
  { id: "message", label: "Message", max: 1000, lines: 3 },
  { id: "note", label: "Closing note", max: 1000, lines: 4 },
] as const;
export type EmailWording = Record<(typeof EMAIL_FIELDS)[number]["id"], string>;
export type EmailContent = Record<CustomerEmailKind, EmailWording>;

export const DEFAULT_EMAIL_CONTENT: EmailContent = {
  customer_paid: {
    subject: "We've got your order {order}",
    heading: "We've got your order",
    message: "Thank you for your order. We've received your payment.",
    note: "Our products are handmade. Please allow 5–6 days for us to make and pack your order. We'll email you the tracking details when it's on its way.",
  },
  customer_shipped: {
    subject: "Your order {order} is on its way",
    heading: "Your order is on its way",
    message: "Your order has been sent.",
    note: "It can take a day for the courier to show the first update.",
  },
};

export function parseEmailContent(input: unknown): EmailContent {
  const root = record(input, "Emails");
  return Object.fromEntries(EMAIL_KINDS.map(({ id, name }) => {
    const email = record(root[id], name);
    return [id, Object.fromEntries(EMAIL_FIELDS.map((field) => {
      const label = `${name}: ${field.label.toLowerCase()}`;
      const value = text(email, field.id, label, field.max, true).replace(/\r\n?/g, "\n");
      if (field.lines === 1 && value.includes("\n")) {
        throw new ContentValidationError(`${label} must be one line.`);
      }
      if (/[{}]/.test(value.replaceAll(ORDER_PLACEHOLDER, ""))) {
        throw new ContentValidationError(`${label}: ${ORDER_PLACEHOLDER} is the only text allowed in curly brackets.`);
      }
      return [field.id, value];
    }))];
  })) as EmailContent;
}

type Queryable = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// A problem with the saved wording must never stop a customer's email.
export async function readEmailContent(client: Queryable): Promise<EmailContent> {
  try {
    const result = await client.query(
      "SELECT content FROM website_content WHERE content_key = $1 AND publication_status = 'published'",
      [EMAIL_CONTENT_KEY],
    );
    return result.rows.length ? parseEmailContent(result.rows[0].content) : DEFAULT_EMAIL_CONTENT;
  } catch (error) {
    console.error("The saved email wording could not be used, so the built-in wording was.",
      { reason: error instanceof Error ? error.message : "unknown" });
    return DEFAULT_EMAIL_CONTENT;
  }
}
