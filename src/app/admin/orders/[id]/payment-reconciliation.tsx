"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCheckoutMoney } from "@/lib/checkout-validation";
import { Card } from "../../_components/ui/card";

type Result = {
  outcome: "captured" | "unresolved";
  providerOrderId: string | null;
  payments: { id: string; status: string; amount: number; currency: string }[];
};

export function PaymentReconciliation({ orderId, canReconcileStock, canCheckProvider, escalated }: {
  orderId: string; canReconcileStock: boolean; canCheckProvider: boolean; escalated: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [stockChecked, setStockChecked] = useState(false);
  const [stockMessage, setStockMessage] = useState("");

  async function check() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/payment-reconciliation`, { method: "POST" });
      const data = await response.json() as Result & { error?: string };
      if (!response.ok) throw new Error(data.error || "Reconciliation failed.");
      setResult(data);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Reconciliation failed.");
    } finally { setBusy(false); }
  }

  async function reconcileStock() {
    if (busy || !stockChecked) return;
    setBusy(true);
    setError("");
    setStockMessage("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/stock-reconciliation`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stockChecked }),
      });
      const data = await response.json() as { outcome?: string; reason?: string; error?: string };
      if (!response.ok) throw new Error(data.error || "Stock reconciliation failed.");
      setStockMessage(data.outcome === "reconciled" ? "Stock reconciled; the paid order can proceed." :
        `Manual resolution required: ${data.reason ?? "Stock could not be reconciled."}`);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Stock reconciliation failed.");
    } finally {
      setStockChecked(false);
      setBusy(false);
    }
  }

  return (
    <Card id="razorpay-check" title="Razorpay reconciliation">
      {escalated && <p role="alert">Automatic checks stopped. Manual provider review is required; stock remains protected.</p>}
      {canCheckProvider && <>
        <p>Checks the saved order receipt with Razorpay. No payment is captured and unresolved stock remains reserved.</p>
        <button className="ui-button" type="button" disabled={busy} onClick={() => void check()}>Check Razorpay status</button>
      </>}
      {error && <p role="alert">{error}</p>}
      {canReconcileStock && (
        <div>
          <h3>Reconcile a verified late capture</h3>
          <p>Stock is rechecked and deducted atomically. No refund is issued.</p>
          <label>
            <input type="checkbox" checked={stockChecked} onChange={(event) => setStockChecked(event.target.checked)} />
            {" "}I have checked that we have the items for this order.
          </label>
          <br />
          <button className="ui-button" type="button" disabled={busy || !stockChecked} onClick={() => void reconcileStock()}>
            Recheck and reconcile stock
          </button>
          {stockMessage && <p role="status">{stockMessage}</p>}
        </div>
      )}
      {result && (
        <div role="status">
          <p>{result.outcome === "captured" ? "Capture verified; review the order status." :
            "Payment remains unresolved. Do not release stock without further reconciliation."}</p>
          <p>Razorpay order: {result.providerOrderId ?? "Not found"}</p>
          {result.payments.map((payment) => (
            <p key={payment.id}>{payment.id} · {payment.status} · {payment.currency} {formatCheckoutMoney((payment.amount / 100).toFixed(2))}</p>
          ))}
        </div>
      )}
    </Card>
  );
}
