import type { Metadata } from "next";
import Link from "next/link";
import { Announcement } from "@/components/announcement";
import { CheckoutPage } from "@/components/checkout-page";
import { isOnlineCheckoutEnabled } from "@/lib/checkout-flags";
import { currentCustomer } from "@/lib/customer-session";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";
import { getPublicCategories } from "@/lib/public-catalog";
import { getPrivacyPolicy, getStoreSettings } from "@/lib/public-content";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = {
  title: "Checkout | BeaulaKrafts",
  description: "Enter your delivery details and pay for your BeaulaKrafts order.",
  robots: { index: false, follow: false },
};

// Reads the live catalogue, so render on request rather than at build time.
export const dynamic = "force-dynamic";

// Online checkout appears only when every payment gate is open
// (see isOnlineCheckoutEnabled); otherwise customers order by WhatsApp.
export default async function CheckoutRoutePage() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const categories = await getPublicCategories();
  if (isOnlineCheckoutEnabled()) {
    const [{ storefront }, policy, customer] = await Promise.all([
      getStoreSettings(), getPrivacyPolicy(),
      // Checkout must work even if accounts don't.
      currentCustomer().catch(() => null),
    ]);
    return (
      <>
        <Announcement />
        <Header menu={await getStorefrontMenu(categories)} />
        <CheckoutPage
          checkoutEnabled
          deliveryFee={storefront.deliveryFee}
          policyVersion={policy.version}
          saved={customer ? { ...customer.details, email: customer.email } : undefined}
        />
        <Footer categories={categories} />
      </>
    );
  }
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="cart-page">
        <header className="cart-heading">
          <p className="eyebrow">Place your order</p>
          <h1>Order on WhatsApp</h1>
        </header>
        <div className="cart-empty">
          <p>
            Send us your order on WhatsApp and we will confirm availability,
            shipping and payment with you.
          </p>
          <p>
            <Link className="button button-dark" href="/cart">
              Review cart and order
            </Link>
          </p>
          <p>
            <a
              className="button button-outline"
              href={whatsAppOrderUrl()}
              rel="noopener noreferrer"
              target="_blank"
            >
              Message us on WhatsApp
            </a>
          </p>
          <p>
            Or call us on <a href={ORDER_PHONE_HREF}>{ORDER_PHONE_DISPLAY}</a>
          </p>
        </div>
      </main>
      <Footer categories={categories} />
    </>
  );
}
