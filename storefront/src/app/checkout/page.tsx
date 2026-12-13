import type { Metadata } from "next";
import { Announcement } from "@/components/announcement";
import { CheckoutPage } from "@/components/checkout-page";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { getPublicCategories } from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Checkout | BeaulaKrafts",
  robots: { index: false, follow: false },
};

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function CheckoutRoutePage() {
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <CheckoutPage checkoutEnabled={false} />
      <Footer categories={categories} />
    </>
  );
}
