import type { OrderDetail } from "@/lib/order-catalog";

// The form that emails tracking and marks the order Shipped.
export function canSendTracking(order: OrderDetail) {
  return order.capabilities.canShipOrder &&
    ["paid", "processing"].includes(order.status) &&
    order.shipments.every((shipment) => shipment.status === "cancelled");
}

// The page's main button: a link to the form for the order's next step.
export function nextStep(order: OrderDetail): { label: string; href: string } | null {
  const refund = order.razorpayRefund;
  if (refund && order.capabilities.canRequestRefunds && ["ready", "failed"].includes(refund.state)) {
    return {
      label: refund.state === "failed" ? "Carry on with the order" : "Confirm refund",
      href: "#refund-from-razorpay",
    };
  }
  if (canSendTracking(order)) return { label: "Mark as shipped", href: "#send-tracking" };
  if (!refund && order.capabilities.canReviewPayments &&
      order.reviews.some((review) => review.status === "pending")) {
    return { label: "Review payment", href: "#payment-review" };
  }
  if (order.allowedStatuses.includes("delivered")) {
    return { label: "Mark as delivered", href: "#order-status" };
  }
  return null;
}
