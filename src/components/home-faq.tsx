import Link from "next/link";
import { withDelivery } from "@/lib/announcement-messages";
import type { HomepageContent } from "@/lib/content-validation";
import { ORDER_EMAIL, whatsAppOrderUrl } from "@/lib/order-contact";
import { getStoreSettings } from "@/lib/public-content";

// Tapping a question shows its answer. Plain <details>, so it works without JavaScript.
export async function HomeFaq({ content }: { content: HomepageContent["faq"] }) {
  const { store, storefront } = await getStoreSettings();
  const email = store.email || ORDER_EMAIL;
  return (
    <section aria-labelledby="faq-title" className="section faq-section" id="faq">
      <div className="section-heading">
        <h2 id="faq-title">{content.heading}</h2>
      </div>
      <div className="faq-list">
        {content.items.map(({ question, answer, href }, index) => (
          <details className="faq-item" key={index}>
            <summary>{question}</summary>
            <p>
              {withDelivery(answer, storefront.deliveryFee)}
              {href && (
                <>
                  {" "}
                  <Link aria-label={`Find out more: ${question}`} href={href}>
                    Find out more
                  </Link>
                </>
              )}
            </p>
          </details>
        ))}
      </div>
      <p className="faq-help">
        {content.helpText && <>{content.helpText} </>}
        <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">
          Message us on WhatsApp
        </a>
        {" or "}
        <a href={`mailto:${email}`}>email {email}</a>.
      </p>
    </section>
  );
}
