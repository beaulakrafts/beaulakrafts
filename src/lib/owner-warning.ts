// Emails the shop owner when something looks wrong. Each kind is sent at most once
// a day: the wording never changes, so Resend drops repeats with the same key.
import { post } from "./order-alerts.ts";

type Env = Record<string, string | undefined>;

const WARNINGS = {
  signInCodes: {
    subject: "Many account sign-in codes were asked for today",
    text: "Most of today's sign-in codes for customer accounts have been used. Someone may be misusing the sign-in page.\n\nWhen the limit is reached, customers can't sign in until codes free up over the next day. They can still order and track orders.",
  },
  unpaidOrders: {
    subject: "Someone was stopped from placing more unpaid orders",
    text: "One visitor kept placing orders without paying, so the shop stopped them from holding more stock.\n\nThe stock they held goes back on sale by itself. If a customer contacts you about this, you can take their order on WhatsApp.",
  },
  paymentMessages: {
    subject: "A payment message could not be trusted",
    text: "The shop refused a payment message because its signature was wrong. It may be a fake, and no order was marked paid.\n\nIf customers say they paid but their orders look unpaid, check the webhook secret in Razorpay and Netlify.",
  },
  limits: {
    subject: "Checkout could not run its safety checks",
    text: "Checkout, order tracking or account sign-in was refused because the safety checks could not run. The database may have been unavailable.\n\nOpen the shop and check that you can reach the payment page.",
  },
  scheduledJob: {
    subject: "A background job failed",
    text: "The job that releases unpaid stock or checks payments did not finish. It tries again every half hour.\n\nIf you get this email again tomorrow, the logs in Netlify, under Functions, show the reason.",
  },
} as const;
export type OwnerWarning = keyof typeof WARNINGS;

const sentToday = new Set<string>();

// Never throws: a warning that can't be sent must not break the page or job.
export async function warnOwner(kind: OwnerWarning, env: Env = process.env, request: typeof fetch = fetch) {
  const { RESEND_API_KEY: key, ORDER_ALERT_EMAIL_TO: to } = env;
  const id = `owner-warning/${kind}/${new Date().toISOString().slice(0, 10)}`;
  if (!key || !to || sentToday.has(id)) return;
  sentToday.add(id);
  try {
    await post(request, "https://api.resend.com/emails", {
      Authorization: `Bearer ${key}`, "Idempotency-Key": id,
    }, {
      from: env.ORDER_ALERT_EMAIL_FROM || "BeaulaKrafts orders <onboarding@resend.dev>",
      to: [to], ...WARNINGS[kind],
    });
  } catch (error) {
    sentToday.delete(id);
    console.error("A warning to the owner was not sent.",
      { kind, reason: error instanceof Error ? error.message : "unknown" });
  }
}
