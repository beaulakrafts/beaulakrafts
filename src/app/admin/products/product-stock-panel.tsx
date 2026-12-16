"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { StockMovementRecord } from "@/lib/inventory-catalog";
import { stockQuantityError, type ProductRecord } from "./product-types";

const MOVEMENT_LABELS: Record<string, string> = {
  receipt: "Added",
  adjustment: "Changed by hand",
  order_deduction: "Sold online",
  return: "Returned",
  correction: "Corrected",
};

export async function addStock(productId: string, quantity: number, requestKey: string) {
  await sendStockChange("/api/admin/inventory/receipts", productId, quantity, "Stock added from Products", requestKey);
}

async function sendStockChange(
  url: string, productId: string, quantityDelta: number, reason: string, requestKey: string,
) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ productId, quantityDelta, reason, idempotencyKey: requestKey }),
  });
  const result = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(result.error || "The stock could not be changed. Please try again.");
}

export function ProductStockPanel({
  product,
  onClose,
  onSaved,
}: {
  product: ProductRecord;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [mode, setMode] = useState<"add" | "reduce">("add");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<StockMovementRecord[] | null>(null);
  const [historyError, setHistoryError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/inventory/movements?productId=${product.id}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        setHistory((await response.json()) as StockMovementRecord[]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistoryError("Stock history could not be loaded.");
      });
    return () => controller.abort();
  }, [product.id]);

  function chooseMode(next: "add" | "reduce") {
    setMode(next);
    setError("");
    setRequestKey(crypto.randomUUID());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const reducing = mode === "reduce";
    const problem = stockQuantityError(quantity) ||
      (reducing && reason.trim().length < 3 ? "Enter why you are reducing the stock." : "");
    setError(problem);
    if (problem) return;
    const amount = Number(quantity);
    setSaving(true);
    try {
      if (reducing) {
        await sendStockChange("/api/admin/inventory", product.id, -amount, reason.trim(), requestKey);
      } else {
        await addStock(product.id, amount, requestKey);
      }
      onSaved(reducing
        ? `${amount} removed from stock for "${product.name}".`
        : `${amount} added to stock for "${product.name}".`);
    } catch (failure) {
      setError((failure instanceof Error && failure.message) || "The stock could not be changed. Please try again.");
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="product-stock-title" className="product-stock-panel">
      <div className="product-stock-heading">
        <div>
          <h2 id="product-stock-title">Stock: {product.name}</h2>
          <p>
            {product.stockQuantity} available now. Minimum order is {product.minimumOrderQuantity}.
          </p>
        </div>
        <div aria-label="Stock change" className="product-view-toggle" role="group">
          <button aria-pressed={mode === "add"} disabled={saving} onClick={() => chooseMode("add")} type="button">
            Add
          </button>
          <button aria-pressed={mode === "reduce"} disabled={saving} onClick={() => chooseMode("reduce")} type="button">
            Reduce
          </button>
        </div>
      </div>

      <form className="product-stock-form" noValidate onSubmit={submit}>
        <div className="product-search-field">
          <label htmlFor="product-stock-quantity">
            {mode === "add" ? "Quantity to add" : "Quantity to remove"}
          </label>
          <input
            aria-describedby={error ? "product-stock-error" : undefined}
            autoFocus
            id="product-stock-quantity"
            inputMode="numeric"
            min={1}
            onChange={(event) => setQuantity(event.target.value)}
            step={1}
            type="number"
            value={quantity}
          />
        </div>
        {mode === "reduce" && (
          <div className="product-search-field">
            <label htmlFor="product-stock-reason">Reason</label>
            <input
              aria-describedby={error ? "product-stock-error" : undefined}
              id="product-stock-reason"
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. Broken, or sold in person"
              value={reason}
            />
          </div>
        )}
        <div className="product-stock-actions">
          <button className="product-button product-button-primary" disabled={saving} type="submit">
            {saving ? "Saving…" : mode === "add" ? "Add stock" : "Reduce stock"}
          </button>
          <button className="product-button product-button-secondary" disabled={saving} onClick={onClose} type="button">
            Close
          </button>
        </div>
      </form>
      {error && <p className="product-field-error" id="product-stock-error" role="alert">{error}</p>}

      <div className="product-stock-history">
        <h3>Stock history</h3>
        {historyError ? <p role="alert">{historyError}</p>
          : history === null ? <p>Loading…</p>
          : history.length === 0 ? <p>No stock changes yet.</p>
          : (
            <ul>
              {history.map((movement) => (
                <li key={movement.id}>
                  <strong>{movement.quantityDelta > 0 ? "+" : "−"}{Math.abs(movement.quantityDelta)}</strong>
                  <span>
                    {MOVEMENT_LABELS[movement.movementType] ?? movement.movementType}, {movement.quantityAfter} left
                    {movement.reason && <small>{movement.reason}</small>}
                  </span>
                  <time dateTime={movement.createdAt}>
                    {new Date(movement.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  </time>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}
