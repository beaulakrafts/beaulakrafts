import { OrderValidationError } from "./order-validation.ts";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SHIPMENT_STATUSES = [
  "pending",
  "label_created",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "exception",
  "cancelled",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const SHIPMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  label_created: "Label created",
  shipped: "Shipped",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  exception: "Exception",
  cancelled: "Cancelled",
};

// Shipments only move forward. Delivered and cancelled are final.
const SHIPMENT_TRANSITIONS: Record<string, readonly ShipmentStatus[]> = {
  pending: ["label_created", "shipped", "cancelled"],
  label_created: ["shipped", "cancelled"],
  shipped: ["in_transit", "out_for_delivery", "delivered", "exception"],
  in_transit: ["out_for_delivery", "delivered", "exception"],
  out_for_delivery: ["delivered", "exception"],
  exception: ["in_transit", "out_for_delivery", "delivered"],
};

export function allowedShipmentTransitions(status: string) {
  return SHIPMENT_TRANSITIONS[status] ?? [];
}

export function isShipmentFinal(status: string) {
  return status === "delivered" || status === "cancelled";
}

export const REFUNDABLE_ATTEMPT_STATUSES = [
  "captured",
  "refund_pending",
  "partially_refunded",
] as const;

// Order statuses that a refund may overwrite. Shipped and delivered orders keep
// their fulfilment status; the refund is tracked on the payment instead.
export const REFUND_TRACKED_ORDER_STATUSES = [
  "pending_payment",
  "payment_failed",
  "expired_payment",
  "manual_payment_review",
  "paid",
  "processing",
  "cancelled",
  "refund_pending",
  "partially_refunded",
  "refunded",
] as const;

export const SHIPMENT_ORDER_STATUSES = [
  "processing",
  "partially_shipped",
  "shipped",
] as const;

function record(body: unknown) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new OrderValidationError("The request is invalid.");
  }
  return body as Record<string, unknown>;
}

function uuid(value: unknown, label: string) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new OrderValidationError(`The ${label} is invalid.`);
  }
  return value.toLowerCase();
}

function text(
  value: unknown,
  label: string,
  min: number,
  max: number,
  required = true,
) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new OrderValidationError(`Enter the ${label}.`);
    return null;
  }
  if (typeof value !== "string") {
    throw new OrderValidationError(`The ${label} is invalid.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new OrderValidationError(
      `The ${label} must be ${min}-${max} characters.`,
    );
  }
  return trimmed;
}

function trackingNumber(value: unknown, required: boolean) {
  const parsed = text(value, "tracking number", 3, 100, required);
  if (parsed !== null && !/^[A-Za-z0-9][A-Za-z0-9 _\-/]*$/.test(parsed)) {
    throw new OrderValidationError(
      "The tracking number may only contain letters, numbers, spaces, hyphens, underscores and slashes.",
    );
  }
  return parsed;
}

function trackingUrl(value: unknown) {
  const parsed = text(value, "tracking URL", 8, 500, false);
  if (parsed === null) return null;
  let url: URL;
  try {
    url = new URL(parsed);
  } catch {
    throw new OrderValidationError("Enter a valid tracking URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new OrderValidationError("The tracking URL must start with http or https.");
  }
  return url.toString();
}

export type FulfilmentAction =
  | {
      action: "order.ship";
      carrierName: string;
      trackingNumber: string | null;
      trackingUrl: string | null;
    }
  | {
      action: "shipment.create";
      carrierName: string;
      trackingNumber: string;
      trackingUrl: string | null;
      status: "label_created" | "shipped";
    }
  | {
      action: "shipment.update";
      shipmentId: string;
      expectedStatus: string;
      status: ShipmentStatus | null;
      carrierName: string | null;
      trackingNumber: string | null;
      trackingUrl: string | null;
    }
  | {
      action: "shipment.event";
      shipmentId: string;
      idempotencyKey: string;
      description: string;
      location: string | null;
      eventCode: string | null;
      occurredAt: Date;
    }
  | {
      action: "payment.review";
      reviewId: string;
      decision: "fulfil" | "refund";
      note: string;
    }
  | {
      action: "refund.request";
      paymentAttemptId: string;
      amountCents: number;
      reason: string;
      idempotencyKey: string;
    }
  | {
      action: "refund.outcome";
      refundId: string;
      outcome: "processed" | "failed";
      providerRefundId: string | null;
      note: string;
    }
  | { action: "refund.confirm" };

export function permissionForAction(action: FulfilmentAction["action"]) {
  if (action === "order.ship" || action.startsWith("shipment.")) return "shipments.manage";
  if (action === "payment.review") return "payments.review";
  return "refunds.request";
}

export function toCents(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new OrderValidationError("Enter a valid amount.");
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0);
}

export function formatCents(cents: number) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function parseAmount(value: unknown) {
  const raw = typeof value === "number" ? String(value) : value;
  if (typeof raw !== "string" || !/^\d{1,10}(\.\d{1,2})?$/.test(raw.trim())) {
    throw new OrderValidationError(
      "Enter a refund amount with at most two decimal places.",
    );
  }
  const cents = toCents(raw.trim());
  if (cents <= 0) {
    throw new OrderValidationError("The refund amount must be greater than 0.");
  }
  return cents;
}

export function parseFulfilmentAction(body: unknown): FulfilmentAction {
  const raw = record(body);
  switch (raw.action) {
    case "order.ship": {
      const parsed = {
        action: "order.ship" as const,
        carrierName: text(raw.carrierName, "courier name", 2, 100)!,
        trackingNumber: trackingNumber(raw.trackingNumber, false),
        trackingUrl: trackingUrl(raw.trackingUrl),
      };
      if (!parsed.trackingNumber && !parsed.trackingUrl) {
        throw new OrderValidationError("Enter the tracking link or the tracking number.");
      }
      return parsed;
    }
    case "shipment.create": {
      const status = raw.status ?? "label_created";
      if (status !== "label_created" && status !== "shipped") {
        throw new OrderValidationError(
          "A new shipment can only start as label created or shipped.",
        );
      }
      return {
        action: "shipment.create",
        carrierName: text(raw.carrierName, "carrier name", 2, 100)!,
        trackingNumber: trackingNumber(raw.trackingNumber, true)!,
        trackingUrl: trackingUrl(raw.trackingUrl),
        status,
      };
    }
    case "shipment.update": {
      const status = raw.status ?? null;
      if (
        status !== null &&
        !(SHIPMENT_STATUSES as readonly string[]).includes(status as string)
      ) {
        throw new OrderValidationError("Choose a valid shipment status.");
      }
      if (typeof raw.expectedStatus !== "string") {
        throw new OrderValidationError("The shipment update request is invalid.");
      }
      const parsed = {
        action: "shipment.update" as const,
        shipmentId: uuid(raw.shipmentId, "shipment"),
        expectedStatus: raw.expectedStatus,
        status: status as ShipmentStatus | null,
        carrierName: text(raw.carrierName, "carrier name", 2, 100, false),
        trackingNumber: trackingNumber(raw.trackingNumber, false),
        trackingUrl: trackingUrl(raw.trackingUrl),
      };
      if (
        parsed.status === null &&
        parsed.carrierName === null &&
        parsed.trackingNumber === null &&
        parsed.trackingUrl === null
      ) {
        throw new OrderValidationError("There is nothing to update.");
      }
      if (
        parsed.status !== null &&
        !allowedShipmentTransitions(parsed.expectedStatus).includes(parsed.status)
      ) {
        throw new OrderValidationError(
          `A ${SHIPMENT_STATUS_LABELS[parsed.expectedStatus] ?? parsed.expectedStatus} shipment cannot be changed to ${SHIPMENT_STATUS_LABELS[parsed.status]}.`,
          409,
        );
      }
      return parsed;
    }
    case "shipment.event": {
      const occurredAt = new Date(String(raw.occurredAt ?? ""));
      if (Number.isNaN(occurredAt.getTime())) {
        throw new OrderValidationError("Enter when the tracking event happened.");
      }
      if (occurredAt.getTime() > Date.now() + 5 * 60_000) {
        throw new OrderValidationError("A tracking event cannot be in the future.");
      }
      return {
        action: "shipment.event",
        shipmentId: uuid(raw.shipmentId, "shipment"),
        idempotencyKey: uuid(raw.idempotencyKey, "request key"),
        description: text(raw.description, "event description", 3, 500)!,
        location: text(raw.location, "location", 1, 200, false),
        eventCode: text(raw.eventCode, "event code", 1, 50, false),
        occurredAt,
      };
    }
    case "payment.review": {
      if (raw.decision !== "fulfil" && raw.decision !== "refund") {
        throw new OrderValidationError("Choose a payment review decision.");
      }
      return {
        action: "payment.review",
        reviewId: uuid(raw.reviewId, "payment review"),
        decision: raw.decision,
        note: text(raw.note, "review note", 3, 500)!,
      };
    }
    case "refund.request":
      return {
        action: "refund.request",
        paymentAttemptId: uuid(raw.paymentAttemptId, "payment"),
        amountCents: parseAmount(raw.amount),
        reason: text(raw.reason, "refund reason", 3, 500)!,
        idempotencyKey: uuid(raw.idempotencyKey, "request key"),
      };
    case "refund.outcome": {
      if (raw.outcome !== "processed" && raw.outcome !== "failed") {
        throw new OrderValidationError("Choose a refund outcome.");
      }
      let providerRefundId: string | null = null;
      if (raw.outcome === "processed") {
        providerRefundId = text(raw.providerRefundId, "Razorpay refund ID", 5, 100);
        if (!/^[A-Za-z0-9_]+$/.test(providerRefundId!)) {
          throw new OrderValidationError("Enter the Razorpay refund ID, for example rfnd_abc123.");
        }
      }
      return {
        action: "refund.outcome",
        refundId: uuid(raw.refundId, "refund"),
        outcome: raw.outcome,
        providerRefundId,
        note: text(raw.note, "note", 3, 500)!,
      };
    }
    case "refund.confirm":
      return { action: "refund.confirm" };
    default:
      throw new OrderValidationError("Choose a valid order action.");
  }
}

// Derives the payment attempt status after a refund changes.
export function refundAttemptStatus(
  amountCents: number,
  processedCents: number,
  pendingCents: number,
) {
  if (processedCents >= amountCents) return "refunded";
  if (pendingCents > 0) return "refund_pending";
  if (processedCents > 0) return "partially_refunded";
  return "captured";
}
