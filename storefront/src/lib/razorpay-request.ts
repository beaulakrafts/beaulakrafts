import { readCheckoutBody } from "./checkout-request.ts";
import type { CheckoutPool } from "./checkout-transaction.ts";
import { OrderValidationError } from "./order-validation.ts";
import { RazorpayUnavailable, verifyWebhookSignature, type RazorpayProvider } from "./razorpay.ts";
import { initiateRazorpayOrder, processPaymentEvent, processRefundEvent, verifyGuestPayment, type PaymentEvent } from "./razorpay-workflow.ts";
import { resolveGuestOrderId } from "./shipping-workflow.ts";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function handleGatedRazorpayWebhook(
  request: Request, pool: CheckoutPool, secret: string, enabled: boolean,
) {
  if (!enabled) return new Response(null, { status: 503, headers });
  return handleRazorpayWebhook(request, pool, secret);
}

export async function handleRazorpayGuestRequest(
  request: Request, pool: CheckoutPool, enabled: boolean, keyId: string, keySecret: string,
  provider: RazorpayProvider,
) {
  if (!enabled) return Response.json({ error: "Payment is not available." }, { status: 503, headers });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the request as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  const token = (request.headers.get("authorization") ?? "").match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  const { action, paymentId, providerOrderId, signature } = parsed.body;
  if ((action !== "initiate" && action !== "verify") ||
      (action === "verify" && (typeof paymentId !== "string" || typeof providerOrderId !== "string"))) {
    return Response.json({ error: "The payment request is invalid." }, { status: 400, headers });
  }
  try {
    const orderId = await resolveGuestOrderId(pool, token);
    if (action === "initiate") {
      if (!keyId || !keySecret) throw new RazorpayUnavailable();
      const result = await initiateRazorpayOrder(pool, orderId, token, provider);
      return Response.json({ ...result, keyId, currency: "INR" }, { headers });
    }
    return Response.json(
      await verifyGuestPayment(pool, orderId, token, paymentId as string, providerOrderId as string, signature, keySecret),
      { headers },
    );
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    console.error("Razorpay checkout requires reconciliation.");
    return Response.json({ error: "Payment is temporarily unavailable. Please try again or contact support." }, { status: 503, headers });
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export async function handleRazorpayWebhook(request: Request, pool: CheckoutPool, secret: string) {
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > 256 * 1024)) return new Response(null, { status: 413 });
  if (!secret) return new Response(null, { status: 503 });
  if (!request.body) return new Response(null, { status: 400 });
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let lengthRead = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      lengthRead += value.byteLength;
      if (lengthRead > 256 * 1024) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
  } catch {
    return new Response(null, { status: 400 });
  }
  const body = Buffer.concat(chunks);
  if (!verifyWebhookSignature(secret, body, request.headers.get("x-razorpay-signature"))) {
    return new Response(null, { status: 401 });
  }
  const eventId = request.headers.get("x-razorpay-event-id");
  let payload: Record<string, unknown> | null;
  try {
    payload = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
  } catch {
    return new Response(null, { status: 400 });
  }
  const eventType = payload?.event;
  if (!eventId || eventId.length > 200 || !/^[A-Za-z0-9_-]+$/.test(eventId) ||
      typeof eventType !== "string") return new Response(null, { status: 400 });
  if (eventType.startsWith("refund.")) {
    if (!["refund.created", "refund.processed", "refund.failed", "refund.speed_changed"].includes(eventType)) {
      return new Response(null, { status: 503 });
    }
    const data = record(payload?.payload);
    const refund = record(record(data?.refund)?.entity);
    const payment = record(record(data?.payment)?.entity);
    if (!refund || !payment || typeof refund.id !== "string" || !/^rfnd_[A-Za-z0-9]+$/.test(refund.id) ||
        typeof refund.payment_id !== "string" || !/^pay_[A-Za-z0-9]+$/.test(refund.payment_id) ||
        typeof payment.id !== "string" || !/^pay_[A-Za-z0-9]+$/.test(payment.id) ||
        typeof payment.order_id !== "string" || !/^order_[A-Za-z0-9]+$/.test(payment.order_id) ||
        typeof refund.amount !== "number" || !Number.isSafeInteger(refund.amount) || refund.amount <= 0 ||
        typeof payment.amount !== "number" || !Number.isSafeInteger(payment.amount) || payment.amount <= 0 ||
        typeof refund.currency !== "string" || !/^[A-Z]{3}$/.test(refund.currency) ||
        typeof payment.currency !== "string" || !/^[A-Z]{3}$/.test(payment.currency) ||
        (refund.status !== "pending" && refund.status !== "processed" && refund.status !== "failed") ||
        typeof payment.captured !== "boolean") {
      return new Response(null, { status: 400 });
    }
    try {
      await processRefundEvent(pool, {
        eventId, eventType, providerOrderId: payment.order_id, paymentId: payment.id,
        refundId: refund.id, refundPaymentId: refund.payment_id, paymentAmount: payment.amount,
        refundAmount: refund.amount, paymentCurrency: payment.currency, refundCurrency: refund.currency,
        providerStatus: refund.status, paymentCaptured: payment.captured, body,
      });
      return new Response(null, { status: 200 });
    } catch (error) {
      if (error instanceof OrderValidationError) return new Response(null, { status: error.status });
      console.error("Razorpay refund processing requires retry.");
      return new Response(null, { status: 503 });
    }
  }
  if (!["payment.authorized", "payment.failed", "payment.captured", "order.paid"].includes(eventType)) {
    return new Response(null, { status: 200 });
  }
  const payment = record(record(record(payload?.payload)?.payment)?.entity);
  if (!payment || typeof payment.id !== "string" || !/^pay_[A-Za-z0-9]+$/.test(payment.id) ||
      typeof payment.order_id !== "string" || !/^order_[A-Za-z0-9]+$/.test(payment.order_id) ||
      !Number.isSafeInteger(payment.amount) || typeof payment.currency !== "string" ||
      (eventType === "payment.captured" && payment.status !== "captured") ||
      (eventType === "order.paid" && payment.status !== "captured")) {
    return new Response(null, { status: 400 });
  }
  try {
    await processPaymentEvent(pool, {
      eventId, eventType: eventType as PaymentEvent["eventType"], providerOrderId: payment.order_id,
      paymentId: payment.id, amount: payment.amount as number, currency: payment.currency, body,
    });
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof OrderValidationError) return new Response(null, { status: error.status });
    console.error("Razorpay webhook processing requires retry.");
    return new Response(null, { status: 503 });
  }
}
