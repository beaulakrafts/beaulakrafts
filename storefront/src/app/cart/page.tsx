import type { Metadata } from "next";
import { CartPage } from "@/components/cart-page";
import { isOnlineCheckoutEnabled } from "@/lib/checkout-flags";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Announcement } from "@/components/announcement";
import { getPublicCategories } from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Shopping Cart | BeaulaKrafts",
  description: "Review your BeaulaKrafts shopping cart.",
};

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function CartRoutePage() {
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <CartPage onlineCheckout={isOnlineCheckoutEnabled()} />
      <Footer categories={categories} />
    </>
  );
}
