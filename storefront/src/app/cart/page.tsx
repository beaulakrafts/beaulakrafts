import type { Metadata } from "next";
import { CartPage } from "@/components/cart-page";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { getPublicCategories } from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Shopping Cart | BeaulaKrafts",
  description: "Review your BeaulaKrafts shopping cart.",
};

export default async function CartRoutePage() {
  const categories = await getPublicCategories();
  return (
    <>
      <div className="announcement">
        <p>Handmade with care, for the moments that matter</p>
      </div>
      <Header categories={categories} />
      <CartPage />
      <Footer categories={categories} />
    </>
  );
}
