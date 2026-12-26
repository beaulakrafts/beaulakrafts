import type { StatusTone } from "../_components/ui/status-badge";

// Green is done, blue needs you, yellow is waiting, red is a problem, grey is closed.
const ORDER_TONES: Record<string, StatusTone> = {
  delivered: "success",
  shipped: "success",
  paid: "info",
  processing: "info",
  partially_shipped: "info",
  manual_payment_review: "critical",
  payment_failed: "critical",
  expired_payment: "neutral",
  cancelled: "neutral",
  refunded: "neutral",
  partially_refunded: "neutral",
};

const PAYMENT_TONES: Record<string, StatusTone> = {
  captured: "success",
  authorized: "info",
  manual_review: "critical",
  failed: "critical",
  expired: "neutral",
  refunded: "neutral",
  partially_refunded: "neutral",
};

export function orderStatusTone(status: string): StatusTone {
  return ORDER_TONES[status] ?? "warning";
}

export function paymentStatusTone(status: string): StatusTone {
  return PAYMENT_TONES[status] ?? "warning";
}
