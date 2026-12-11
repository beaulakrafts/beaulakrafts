"use client";

import { useState, type FormEvent } from "react";
import type {
  InventoryRecord,
  StockMovementRecord,
} from "@/lib/inventory-catalog";

const STATUS_LABELS: Record<string, string> = {
  active: "In stock",
  out_of_stock: "Out of stock",
  draft: "Draft",
  discontinued: "Discontinued",
};

export function InventoryManagement({
  initialItems,
  canAdjust,
  canReceive,
}: {
  initialItems: InventoryRecord[];
  canAdjust: boolean;
  canReceive: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<InventoryRecord | null>(null);
  const [mode, setMode] = useState<"adjustment" | "receipt">("adjustment");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [history, setHistory] = useState<StockMovementRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const query = search.trim().toLowerCase();
  const visible = items.filter(
    (item) =>
      !query ||
      item.name.toLowerCase().includes(query) ||
      item.sku.toLowerCase().includes(query),
  );

  async function readJson<T>(response: Response, fallback: string): Promise<T> {
    const result = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(result.error || fallback);
    return result;
  }

  async function loadHistory(productId: string) {
    const response = await fetch(
      `/api/admin/inventory/movements?productId=${productId}`,
      { cache: "no-store" },
    );
    setHistory(await readJson<StockMovementRecord[]>(response, "History could not be loaded."));
  }

  async function refreshItems() {
    const response = await fetch("/api/admin/inventory", { cache: "no-store" });
    const next = await readJson<InventoryRecord[]>(response, "Inventory could not be loaded.");
    setItems(next);
    return next;
  }

  async function select(item: InventoryRecord, nextMode: "adjustment" | "receipt") {
    setSelected(item);
    setMode(nextMode);
    setDelta("");
    setReason("");
    setRequestKey(crypto.randomUUID());
    setMessage("");
    setError("");
    setHistory([]);
    try {
      await loadHistory(item.productId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "History could not be loaded.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    setMessage("");
    setError("");

    const receiving = mode === "receipt";
    const quantityDelta = Number(delta);
    if (delta.trim() === "" || !Number.isInteger(quantityDelta) || quantityDelta === 0) {
      setError("Enter a whole-number quantity change other than 0.");
      return;
    }
    if (receiving && quantityDelta < 0) {
      setError("Received stock must be a positive whole number.");
      return;
    }
    if (selected.quantityOnHand + quantityDelta < 0) {
      setError(`Stock cannot go below 0. Only ${selected.quantityOnHand} on hand.`);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(
        receiving ? "/api/admin/inventory/receipts" : "/api/admin/inventory",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: selected.productId,
            locationCode: selected.locationCode,
            quantityDelta,
            reason,
            idempotencyKey: requestKey,
          }),
        },
      );
      await readJson<unknown>(response, "The stock change could not be saved.");
      const next = await refreshItems();
      setSelected(next.find((item) => item.productId === selected.productId) ?? null);
      await loadHistory(selected.productId);
      setDelta("");
      setReason("");
      setRequestKey(crypto.randomUUID());
      setMessage(receiving ? "Stock received successfully." : "Stock adjusted successfully.");
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The stock change could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fragrance-management inventory-management">
      <header className="product-page-header">
        <div>
          <p className="admin-eyebrow">Stock</p>
          <h1>Inventory</h1>
          <p>Review stock levels and record adjustments with a reason.</p>
        </div>
      </header>

      {message && (
        <p className="fragrance-success" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="fragrance-error" role="alert">
          {error}
        </p>
      )}

      {selected && (
        <section className="fragrance-add-panel inventory-adjust-panel" aria-labelledby="adjust-title">
          <div>
            <h2 id="adjust-title">
              {mode === "receipt" ? "Receive stock" : "Adjust stock"}
            </h2>
            <p>
              {selected.name} ({selected.sku}) · {selected.locationName}:{" "}
              {selected.quantityOnHand} on hand, {selected.quantityReserved} reserved
            </p>
          </div>
          <form className="category-form" onSubmit={submit}>
            <div className="category-form-field">
              <label htmlFor="stock-delta">
                {mode === "receipt" ? "Quantity received" : "Quantity change"}
              </label>
              <input
                id="stock-delta"
                inputMode="numeric"
                min={mode === "receipt" ? 1 : undefined}
                onChange={(event) => setDelta(event.target.value)}
                placeholder={mode === "receipt" ? "e.g. 25" : "e.g. 10 or -3"}
                required
                step={1}
                type="number"
                value={delta}
              />
            </div>
            <div className="category-form-field">
              <label htmlFor="stock-reason">Reason</label>
              <input
                id="stock-reason"
                maxLength={500}
                minLength={3}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. Stock count correction"
                required
                value={reason}
              />
            </div>
            <div className="category-form-actions category-form-wide">
              <button
                className="product-button product-button-primary"
                disabled={busy}
                type="submit"
              >
                {busy
                  ? "Saving…"
                  : mode === "receipt"
                    ? "Save received stock"
                    : "Save adjustment"}
              </button>
              <button
                className="fragrance-inline-button fragrance-inline-button-muted"
                onClick={() => setSelected(null)}
                type="button"
              >
                Close
              </button>
            </div>
          </form>
          <div className="category-form-wide">
            <h3>Adjustment history</h3>
            {history.length === 0 ? (
              <p>No stock movements recorded yet.</p>
            ) : (
              <div className="fragrance-table-wrap">
                <table className="fragrance-table">
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Change</th>
                      <th scope="col">Stock after</th>
                      <th scope="col">Type</th>
                      <th scope="col">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((movement) => (
                      <tr key={movement.id}>
                        <td>{new Date(movement.createdAt).toLocaleString("en-IN")}</td>
                        <td>
                          {movement.quantityDelta > 0 ? "+" : ""}
                          {movement.quantityDelta}
                        </td>
                        <td>{movement.quantityAfter}</td>
                        <td>{movement.movementType}</td>
                        <td>{movement.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="fragrance-list-panel" aria-label="Inventory list">
        <div className="fragrance-toolbar">
          <div className="fragrance-search">
            <label htmlFor="inventory-search">Search products</label>
            <input
              id="inventory-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name or SKU"
              type="search"
              value={search}
            />
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="fragrance-empty">
            <h2>{items.length ? "No matching products" : "No products yet"}</h2>
            <p>
              {items.length
                ? "Try another search term."
                : "Add products to start tracking stock."}
            </p>
          </div>
        ) : (
          <div className="fragrance-table-wrap">
            <table className="fragrance-table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Location</th>
                  <th scope="col">On hand</th>
                  <th scope="col">Reserved</th>
                  <th scope="col">Available</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.productId}>
                    <td>{item.name}</td>
                    <td>{item.sku}</td>
                    <td>{item.locationCode}</td>
                    <td>{item.quantityOnHand}</td>
                    <td>{item.quantityReserved}</td>
                    <td>{item.availableQuantity}</td>
                    <td>
                      <span
                        className={
                          item.catalogStatus === "active"
                            ? "fragrance-status fragrance-status-active"
                            : "fragrance-status fragrance-status-inactive"
                        }
                      >
                        {STATUS_LABELS[item.catalogStatus] ?? item.catalogStatus}
                      </span>
                    </td>
                    <td>
                      <div className="fragrance-actions">
                        {canReceive && (
                          <button
                            className="fragrance-action-button"
                            onClick={() => void select(item, "receipt")}
                            type="button"
                          >
                            Receive
                          </button>
                        )}
                        {canAdjust && (
                          <button
                            className="fragrance-action-button"
                            onClick={() => void select(item, "adjustment")}
                            type="button"
                          >
                            Adjust
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
