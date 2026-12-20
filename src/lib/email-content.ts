// The wording of the customer emails. The owner edits it in admin, Website Content;
// the text here is used until something is saved there.
import { ContentValidationError, record, text } from "./content-validation.ts";

export const EMAIL_CONTENT_KEY = "customer-emails";
// Replaced with the customer's own order number when the email is sent.
export const ORDER_PLACEHOLDER = "{order}";

export const EMAIL_KINDS = [
  { id: "customer_paid", name: "Order received", when: "Sent as soon as a customer pays." },
  { id: "customer_shipped", name: "On its way", when: "Sent when you mark an order as shipped." },
  {
    id: "customer_sign_in", name: "Sign-in code",
    when: "Sent when a customer signs in to their account. The code is added for you. This email has no order number.",
  },
] as const;
export type CustomerEmailKind = (typeof EMAIL_KINDS)[number]["id"];
export type OrderEmailKind = Exclude<CustomerEmailKind, "customer_sign_in">;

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
  customer_sign_in: {
    subject: "Your BeaulaKrafts sign-in code",
    heading: "Your sign-in code",
    message: "Type this code on our website to open your account.",
    note: "If you didn't ask for this, you can ignore this email. Nobody can sign in without the code.",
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
      if (id === "customer_sign_in" && /[{}]/.test(value)) {
        throw new ContentValidationError(`${label} can't have curly brackets, because this email has no order number.`);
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
    if (!result.rows.length) return DEFAULT_EMAIL_CONTENT;
    // Wording saved before the sign-in email existed has no text for it.
    const { customer_sign_in } = DEFAULT_EMAIL_CONTENT;
    return parseEmailContent({ customer_sign_in, ...record(result.rows[0].content, "Emails") });
  } catch (error) {
    console.error("The saved email wording could not be used, so the built-in wording was.",
      { reason: error instanceof Error ? error.message : "unknown" });
    return DEFAULT_EMAIL_CONTENT;
  }
}
