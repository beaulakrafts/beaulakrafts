import type { Metadata } from "next";
import { CartPage } from "@/components/cart-page";
import { isOnlineCheckoutEnabled } from "@/lib/checkout-flags";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Announcement } from "@/components/announcement";
import { getPublicCategories } from "@/lib/public-catalog";
import { getStoreSettings } from "@/lib/public-content";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = {
  title: "Shopping Cart | BeaulaKrafts",
  description: "Review your BeaulaKrafts shopping cart.",
  robots: { index: false, follow: false },
};

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function CartRoutePage() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const [categories, { storefront }] = await Promise.all([getPublicCategories(), getStoreSettings()]);
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <CartPage deliveryFee={storefront.deliveryFee} onlineCheckout={isOnlineCheckoutEnabled()} />
      <Footer categories={categories} />
    </>
  );
}
