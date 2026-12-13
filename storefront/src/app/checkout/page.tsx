import type { Metadata } from "next";
import Link from "next/link";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { getPublicCategories } from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Checkout | BeaulaKrafts",
  robots: { index: false, follow: false },
};

export default async function CheckoutRoutePage() {
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <main className="cart-page">
        <div className="cart-empty">
          <h1>Checkout is not yet available</h1>
          <p>Please return to your cart and check back later.</p>
          <Link className="button button-dark" href="/cart">
            Return to cart
          </Link>
        </div>
      </main>
      <Footer categories={categories} />
    </>
  );
}
