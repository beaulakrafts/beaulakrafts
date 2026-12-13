"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type Data = {
  packing: { status: string; pickup_name: string; pickup_pincode: string; active: boolean; extension_expires_at: string } | null;
  parcels: { id: string; length_cm: string; width_cm: string; height_cm: string; gross_weight_g: string }[];
  quote: { amount: string; expires_at: string; accepted_at: string | null } | null;
  invoices: { carrier_reference: string; amount: string; business_adjustment: string }[];
};

export function PackingPanel({ orderId, orderStatus }: { orderId: string; orderStatus: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const pending = useRef<Record<string, unknown> | null>(null);
  const [hasPending, setHasPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/orders/${orderId}/packing`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as Data & { error?: string };
        if (!response.ok) throw new Error(result.error || "Packing could not be loaded.");
        setData(result);
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Packing could not be loaded.");
      });
    return () => controller.abort();
  }, [orderId, revision]);

  async function run(body: Record<string, unknown>) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/packing`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        if (response.status < 500) {
          pending.current = null;
          setHasPending(false);
        }
        throw new Error(result.error || "Packing action failed.");
      }
      pending.current = null;
      setHasPending(false);
      setRevision((value) => value + 1);
      setMessage("Packing updated.");
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Packing action failed. Retry the same request.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function submitParcel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const request = pending.current ?? {
      action: "parcel", id: crypto.randomUUID(), lengthCm: String(form.get("lengthCm") ?? ""),
      widthCm: String(form.get("widthCm") ?? ""), heightCm: String(form.get("heightCm") ?? ""),
      grossWeightGrams: String(form.get("grossWeightGrams") ?? ""),
    };
    pending.current = request;
    setHasPending(true);
    void run(request).then((success) => { if (success) element.reset(); });
  }

  const active = data?.packing?.active === true && data.packing.status !== "revalidation_required";
  if (data && !data.packing && orderStatus !== "pending_shipping") return null;
  return (
    <section className="fragrance-list-panel workflow-panel" aria-label="Packing and shipping">
      <h2>Packing and shipping</h2>
      {message && <p role="status">{message}</p>}
      {!data ? <p>Loading packing information…</p> : !data.packing && orderStatus === "pending_shipping" ? (
        <form onSubmit={(event) => {
          event.preventDefault();
          const confirmed = new FormData(event.currentTarget).get("consolidated") === "on";
          void run({ action: "start", consolidated: confirmed });
        }}>
          <p>Confirm stock from all reserved locations is physically consolidated at the configured central pickup.</p>
          <label><input type="checkbox" name="consolidated" required /> Stock is physically consolidated at the central pickup</label>
          <button type="submit" disabled={busy}>Start packing and extend reservation once</button>
        </form>
      ) : data.packing ? (
        <>
          <p>Pickup: {data.packing.pickup_name} ({data.packing.pickup_pincode}) · {data.packing.status}</p>
          <p>Reservation expires: {new Date(data.packing.extension_expires_at).toLocaleString("en-IN")}</p>
          {!active && <p role="alert">Stock requires revalidation before further processing.</p>}
          {data.parcels.map((parcel) => (
            <p key={parcel.id}>{parcel.length_cm} × {parcel.width_cm} × {parcel.height_cm} cm · {parcel.gross_weight_g} g gross
              {active && data.packing?.status === "packing" && <button type="button" disabled={busy || hasPending} onClick={() => void run({ action: "void", parcelId: parcel.id })}>Remove parcel</button>}
            </p>
          ))}
          {active && data.packing.status === "packing" && (
            <>
              <form onSubmit={submitParcel}>
                <p>Enter actual packed parcel measurements, including packaging.</p>
                {([
                  ["lengthCm", "Length (cm)"], ["widthCm", "Width (cm)"],
                  ["heightCm", "Height (cm)"], ["grossWeightGrams", "Gross weight (g)"],
                ] as const).map(([name, label]) => (
                  <label key={name}>{label}<input name={name} type="number" min={name === "grossWeightGrams" ? "0.001" : "0.01"} step={name === "grossWeightGrams" ? "0.001" : "0.01"} required disabled={busy || hasPending} /></label>
                ))}
                <button type="submit" disabled={busy}>{hasPending ? "Retry parcel" : "Add parcel"}</button>
              </form>
              <button type="button" disabled={busy || data.parcels.length === 0 || hasPending} onClick={() => void run({ action: "finish" })}>Finish packing</button>
            </>
          )}
          {active && data.packing.status === "ready" && orderStatus === "pending_shipping" && (
            <>
              {data.parcels.length !== 1 ? <p>Single-parcel quoting requires exactly one parcel.</p> :
                <button type="button" disabled={busy} onClick={() => {
                  const request = pending.current ?? { action: "quote", requestId: crypto.randomUUID() };
                  pending.current = request;
                  setHasPending(true);
                  void run(request);
                }}>{hasPending ? "Retry quote" : "Request Delhivery estimate"}</button>}
              {!data.quote && <button type="button" disabled={busy || hasPending} onClick={() => void run({ action: "reopen" })}>Edit parcels</button>}
              {data.quote && <p>Estimate: ₹{data.quote.amount} · Expires {new Date(data.quote.expires_at).toLocaleString("en-IN")} {data.quote.accepted_at ? "· Accepted" : "· Awaiting customer acceptance"}</p>}
            </>
          )}
          {orderStatus !== "pending_shipping" && data.quote &&
            <p>Accepted shipping estimate: ₹{data.quote.amount}</p>}
          {data.invoices.map((invoice) => <p key={invoice.carrier_reference}>Carrier invoice {invoice.carrier_reference}: ₹{invoice.amount} · Business adjustment ₹{invoice.business_adjustment}</p>)}
          {orderStatus !== "pending_shipping" && <form onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void run({ action: "invoice", reference: String(form.get("reference") ?? ""), amount: String(form.get("amount") ?? "") });
          }}>
            <p>Record the eventual carrier invoice separately. This does not change the customer charge.</p>
            <label>Invoice reference<input name="reference" required maxLength={200} disabled={busy} /></label>
            <label>Invoice amount<input name="amount" type="number" min="0" step="0.01" required disabled={busy} /></label>
            <button type="submit" disabled={busy}>Record carrier invoice</button>
          </form>}
        </>
      ) : <p>No packing record.</p>}
    </section>
  );
}
