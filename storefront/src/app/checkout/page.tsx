import type { Metadata } from "next";
import Link from "next/link";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";
import { getPublicCategories } from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Checkout | BeaulaKrafts",
  robots: { index: false, follow: false },
};

// Reads the live catalogue, so render on request rather than at build time.
export const dynamic = "force-dynamic";

// Online checkout (src/components/checkout-page.tsx) stays off until the
// checkout migrations and payment tests are complete; customers order by WhatsApp.
export default async function CheckoutRoutePage() {
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header categories={categories} />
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
              className="button"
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
