import { ORDER_EMAIL, ORDER_PHONE_DISPLAY, whatsAppOrderUrl } from "@/lib/order-contact";
import { getStoreSettings } from "@/lib/public-content";

// Returns the closed notice while the owner has taken the shop offline, or null
// when it is open. Order status and policy pages stay available either way.
export async function shopClosedPage() {
  const { closure } = await getStoreSettings();
  if (!closure.closed) return null;
  return (
    <main className="shop-closed">
      <p className="wordmark serif">BeaulaKrafts</p>
      <h1>We&apos;ll be back soon</h1>
      <p className="shop-closed-message">{closure.message}</p>
      <a className="button button-dark" href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">
        Message us on WhatsApp
      </a>
      <p className="shop-closed-contact">
        Already ordered? Write to <a href={`mailto:${ORDER_EMAIL}`}>{ORDER_EMAIL}</a> or call <span>{ORDER_PHONE_DISPLAY}</span>.
      </p>
    </main>
  );
}
