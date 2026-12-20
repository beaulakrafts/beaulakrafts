// The privacy policy and cookie notice. The owner edits them in admin, Website Content;
// the text here is used until something is saved there.
export const PRIVACY_CONTENT_KEY = "privacy-policy";

export const PRIVACY_SECTIONS = [
  { id: "collect", heading: "What we collect" },
  { id: "why", heading: "Why we collect it" },
  { id: "cookies", heading: "Cookies" },
  { id: "sharing", heading: "Who we share it with" },
  { id: "retention", heading: "How long we keep it" },
  { id: "rights", heading: "Your rights" },
  { id: "contact", heading: "How to contact us and our grievance officer" },
  { id: "updates", heading: "Updates to this policy" },
] as const;

export type PrivacySectionId = (typeof PRIVACY_SECTIONS)[number]["id"];

export type PrivacyPolicy = {
  // Customers are shown the cookie notice again, and orders record the new number, when this rises.
  version: number;
  // YYYY-MM-DD
  updatedOn: string;
  notice: string;
  sections: Record<PrivacySectionId, string>;
};

export const DEFAULT_PRIVACY_POLICY: PrivacyPolicy = {
  version: 3,
  updatedOn: "2026-12-20",
  notice:
    "We use only essential cookies and browser storage to run this site and your cart. We count visits without cookies, and we don't use advertising cookies.",
  sections: {
    collect: `When you order, we collect your name, mobile number, email address, delivery and billing address, and the items and choices in your order.

You can also create an account. It is optional. For an account we keep your email address, the name, mobile number and delivery address you choose to save, and when you signed in. Signing in needs a code sent to your email, and shows the orders placed with that email.

If you contact us by WhatsApp, phone or email, we also receive what you send us.

When you browse the shop, Cloudflare's visit counter tells us which pages are opened, which website visitors came from, their country, and their type of device and browser. We cannot tell who you are from it, and it is not sent your name, contact details or order details.

To prevent misuse of checkout, order tracking and account sign-in, we keep a scrambled code made from your internet address for a short time.

Online payments are processed by Razorpay. Your card, UPI and bank details are entered with Razorpay, and we do not receive or store your full card details.`,
    why: `We use these details to:

- prepare and deliver your order
- take payment and handle refunds
- send you updates about your order
- sign you in to your account, show your orders and fill in your details at checkout
- answer your questions
- keep the business records we need
- see which pages are useful and keep the site fast

We do not sell your personal information.`,
    cookies: `We use only what the site needs to work. We do not use advertising trackers, and our visit counter does not use cookies.

- Your cart and the progress of your checkout are kept in your browser, so they are there when you return.
- A cookie remembers that you have seen our cookie notice, for up to 12 months.
- Razorpay's payment window opens only when you choose to pay. It may store its own information to process your payment and prevent fraud.
- If you sign in to your account, a cookie keeps you signed in on that device for up to 30 days, or until you sign out.
- The shop owner also uses sign-in cookies to manage the shop.

You can remove these at any time by clearing this site's data in your browser. Doing so also empties your cart.`,
    sharing: `We share only what is needed with the services that help us run the shop:

- Razorpay, for payments and refunds
- the courier company that delivers your order (we use more than one)
- Resend, which sends your order emails and sign-in codes
- Netlify, Neon and Cloudflare, which host our website, database and photos
- Cloudflare, which also counts visits to the shop

Some of these services keep information on servers outside India. We may also share information when the law requires it.`,
    retention: `We keep order records for 8 years from the end of the financial year of the order, to meet tax and GST record-keeping requirements. These include your name, addresses, items, amounts, invoice and payment details. We keep them longer only if they are needed for a legal dispute, tax assessment or investigation.

We keep your account and saved details until you delete them. You can do this yourself on your account page. Deleting your account does not delete your order records. Sign-in codes stop working after 10 minutes, and we delete them after about a day.

For WhatsApp messages and emails:

- General enquiries are deleted 12 months after the last message.
- Messages about a specific order, complaint or refund are kept for as long as that order's records.`,
    rights: `You can ask us to:

- show you the personal information we hold about you
- correct it if it is wrong
- delete it
- stop using it, if you change your mind about a consent you gave us

Email or WhatsApp our grievance officer, using the details below.

- We will confirm that we have your request within 3 working days.
- We will complete it within 30 days. If it is complex, we will tell you why, and finish within 90 days at the most.

We may need to keep some order and payment records where the law requires it.`,
    contact: `BeaulaKrafts, Vasanth Nagar, IDPL Staff Cooperative Housing Society, Kukatpally, Hyderabad - 500085.

Our grievance officer is Beaula Gaddam. Contact them with any privacy request, or a complaint about how we handle your information:

- Email: contact@beaulakrafts.com
- WhatsApp or phone: +91 90004 60042

They will confirm that they have your message within 3 working days.`,
    updates: `When we change this policy, we update the date and version number below. If the change is important, we show our cookie notice again so you can read the new version.`,
  },
};

export class PrivacyPolicyError extends Error {
  readonly status = 400;
}

const MAX_SECTION = 5000;
const MAX_NOTICE = 300;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Anything missing or damaged in the saved copy falls back to the built-in text.
export function mergeStoredPrivacy(value: unknown): PrivacyPolicy {
  if (!isRecord(value)) return DEFAULT_PRIVACY_POLICY;
  const saved = isRecord(value.sections) ? value.sections : {};
  const text = (candidate: unknown, fallback: string) =>
    typeof candidate === "string" && candidate.trim() ? candidate : fallback;
  return {
    version: Number.isSafeInteger(value.version) && (value.version as number) > 0
      ? (value.version as number) : DEFAULT_PRIVACY_POLICY.version,
    updatedOn: typeof value.updatedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.updatedOn)
      ? value.updatedOn : DEFAULT_PRIVACY_POLICY.updatedOn,
    notice: text(value.notice, DEFAULT_PRIVACY_POLICY.notice),
    sections: Object.fromEntries(PRIVACY_SECTIONS.map(({ id }) =>
      [id, text(saved[id], DEFAULT_PRIVACY_POLICY.sections[id])])) as PrivacyPolicy["sections"],
  };
}

export function parsePrivacyInput(body: unknown) {
  if (!isRecord(body) || !isRecord(body.sections)) {
    throw new PrivacyPolicyError("The privacy policy is invalid.");
  }
  const input = body.sections;
  const clean = (value: unknown, label: string, maximum: number) => {
    const text = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
    if (!text) throw new PrivacyPolicyError(`${label}: add some text.`);
    if (text.includes("\0")) throw new PrivacyPolicyError(`${label}: remove the unsupported character.`);
    if (text.length > maximum) throw new PrivacyPolicyError(`${label}: use ${maximum} characters or fewer.`);
    if (/\[TO CONFIRM/i.test(text)) {
      throw new PrivacyPolicyError(`${label}: replace the [TO CONFIRM] notes before saving, because customers will see this text.`);
    }
    return text;
  };
  return {
    notice: clean(body.notice, "Cookie notice", MAX_NOTICE),
    sections: Object.fromEntries(PRIVACY_SECTIONS.map(({ id, heading }) =>
      [id, clean(input[id], heading, MAX_SECTION)])) as PrivacyPolicy["sections"],
    important: body.important === true,
  };
}

type Queryable = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export async function readPrivacyPolicy(client: Queryable): Promise<PrivacyPolicy> {
  const result = await client.query(
    "SELECT content FROM website_content WHERE content_key = $1 AND publication_status = 'published'",
    [PRIVACY_CONTENT_KEY],
  );
  return mergeStoredPrivacy(result.rows[0]?.content);
}

export function formatPolicyDate(value: string) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}
