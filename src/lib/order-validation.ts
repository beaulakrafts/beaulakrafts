export const ORDER_STATUSES = [
  "pending_shipping",
  "pending_payment",
  "payment_failed",
  "expired_payment",
  "manual_payment_review",
  "paid",
  "processing",
  "partially_shipped",
  "shipped",
  "delivered",
  "cancelled",
  "refund_pending",
  "partially_refunded",
  "refunded",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "none",
  "awaiting_shipping",
  "created",
  "authorized",
  "captured",
  "failed",
  "expired",
  "manual_review",
  "refund_pending",
  "partially_refunded",
  "refunded",
] as const;
export type PaymentFilter = (typeof PAYMENT_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending_shipping: "Pending shipping quote",
  pending_payment: "Pending payment",
  payment_failed: "Payment failed",
  expired_payment: "Payment expired",
  manual_payment_review: "Payment under review",
  paid: "Paid – awaiting processing",
  processing: "Processing",
  partially_shipped: "Partially shipped",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  refund_pending: "Refund pending",
  partially_refunded: "Partially refunded",
  refunded: "Refunded",
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  none: "No payment attempt",
  awaiting_shipping: "Awaiting shipping quote",
  created: "Created",
  authorized: "Authorised",
  captured: "Captured",
  failed: "Failed",
  expired: "Expired",
  manual_review: "Manual review",
  refund_pending: "Refund pending",
  partially_refunded: "Partially refunded",
  refunded: "Refunded",
};

// Admins may move fulfilment forward or cancel before anything has shipped.
// Payment review and refund states are changed only through their own audited
// workflows, never by choosing a status here.
const TRANSITIONS: Record<string, readonly OrderStatus[]> = {
  pending_shipping: ["cancelled"],
  paid: ["processing", "cancelled"],
  processing: ["partially_shipped", "shipped", "cancelled"],
  partially_shipped: ["shipped"],
  shipped: ["delivered"],
  payment_failed: ["cancelled"],
  expired_payment: ["cancelled"],
};

export class OrderValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "OrderValidationError";
    this.status = status;
  }
}

export function allowedTransitions(status: string): readonly OrderStatus[] {
  return TRANSITIONS[status] ?? [];
}

export function permissionForTransition(next: OrderStatus) {
  return next === "cancelled" ? "orders.cancel" : "orders.update";
}

export function parseStatusUpdate(body: unknown) {
  if (typeof body !== "object" || body === null) {
    throw new OrderValidationError("Enter the status update details.");
  }
  const raw = body as Record<string, unknown>;

  if (
    typeof raw.status !== "string" ||
    !(ORDER_STATUSES as readonly string[]).includes(raw.status)
  ) {
    throw new OrderValidationError("Choose a valid order status.");
  }
  if (typeof raw.expectedStatus !== "string") {
    throw new OrderValidationError("The status update request is invalid.");
  }
  if (typeof raw.reason !== "string" || raw.reason.trim().length < 3) {
    throw new OrderValidationError("Enter a reason of at least 3 characters.");
  }
  const reason = raw.reason.trim();
  if (reason.length > 500) {
    throw new OrderValidationError("Reasons must be 500 characters or fewer.");
  }

  const status = raw.status as OrderStatus;
  if (!allowedTransitions(raw.expectedStatus).includes(status)) {
    throw new OrderValidationError(
      `An order that is "${ORDER_STATUS_LABELS[raw.expectedStatus] ?? raw.expectedStatus}" cannot be changed to "${ORDER_STATUS_LABELS[status]}".`,
      409,
    );
  }

  return { status, expectedStatus: raw.expectedStatus, reason };
}

export type OrderFilters = {
  query: string;
  from: string | null;
  to: string | null;
  payment: PaymentFilter | null;
  fulfilment: OrderStatus | null;
  page: number;
};

export const ORDERS_PAGE_SIZE = 25;

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function validDate(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

export function parseOrderFilters(
  params: Record<string, string | string[] | undefined>,
): OrderFilters {
  const payment = single(params.payment);
  const fulfilment = single(params.fulfilment);
  const page = Number.parseInt(single(params.page) ?? "1", 10);

  return {
    query: (single(params.q) ?? "").trim().slice(0, 100),
    from: validDate(single(params.from)),
    to: validDate(single(params.to)),
    payment: (PAYMENT_STATUSES as readonly string[]).includes(payment ?? "")
      ? (payment as PaymentFilter)
      : null,
    fulfilment: (ORDER_STATUSES as readonly string[]).includes(fulfilment ?? "")
      ? (fulfilment as OrderStatus)
      : null,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
