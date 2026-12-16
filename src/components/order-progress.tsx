import { ORDER_STEPS, orderStep } from "@/lib/guest-order-view";

export function OrderProgress({ status, shipments }: {
  status: string;
  shipments: { carrier: string; number: string | null; url: string | null }[];
}) {
  const step = orderStep(status);
  if (step < 0) return null;
  return (
    <>
      <ol className="order-steps" aria-label="Order progress">
        {ORDER_STEPS.map((label, index) => (
          <li key={label} data-done={index <= step || undefined} aria-current={index === step ? "step" : undefined}>{label}</li>
        ))}
      </ol>
      {step >= 2 && shipments.length > 0 && (
        <section className="checkout-summary">
          <h2>Tracking</h2>
          {shipments.map((shipment, index) => (
            <p key={index}>
              Courier: {shipment.carrier}
              {shipment.number && <><br />Tracking number: <span className="order-reference">{shipment.number}</span></>}
              {shipment.url && <><br /><a href={shipment.url} rel="noreferrer noopener" target="_blank">Track your parcel</a></>}
            </p>
          ))}
        </section>
      )}
    </>
  );
}
