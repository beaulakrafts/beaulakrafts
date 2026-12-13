"use client";

import { useEffect, useState, type FormEvent } from "react";

type Pickup = { pickup_name: string; pickup_pincode: string; is_active: boolean };

export function ShippingPickup({ canManage }: { canManage: boolean }) {
  const [pickup, setPickup] = useState<Pickup>({ pickup_name: "", pickup_pincode: "", is_active: false });
  const [message, setMessage] = useState("Loading pickup configuration…");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/shipping-pickup", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as { pickup: Pickup | null; error?: string };
        if (!response.ok) throw new Error(result.error || "Pickup settings could not be loaded.");
        if (result.pickup) setPickup(result.pickup);
        setMessage(result.pickup ? "" : "Configure the active central pickup from Delhivery One.");
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Pickup settings could not be loaded.");
      });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch("/api/admin/shipping-pickup", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: pickup.pickup_name, pincode: pickup.pickup_pincode, active: pickup.is_active }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Pickup settings could not be saved.");
      setMessage("Pickup settings saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Pickup settings could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-card workflow-panel" aria-labelledby="shipping-pickup-title">
      <h2 id="shipping-pickup-title">Delhivery central pickup</h2>
      <p>Enter the pickup configured in Delhivery One. Confirm it is active there before enabling it here.</p>
      {message && <p role="status">{message}</p>}
      <form onSubmit={(event) => void submit(event)}>
        <label>Pickup name<input required maxLength={200} disabled={!canManage || busy} value={pickup.pickup_name} onChange={(event) => setPickup({ ...pickup, pickup_name: event.target.value })} /></label>
        <label>Pickup PIN<input required pattern="[1-9][0-9]{5}" inputMode="numeric" maxLength={6} disabled={!canManage || busy} value={pickup.pickup_pincode} onChange={(event) => setPickup({ ...pickup, pickup_pincode: event.target.value })} /></label>
        <label><input type="checkbox" disabled={!canManage || busy} checked={pickup.is_active} onChange={(event) => setPickup({ ...pickup, is_active: event.target.checked })} /> Active in Delhivery One</label>
        {canManage && <button type="submit" disabled={busy}>Save pickup</button>}
      </form>
    </section>
  );
}
