import type { Metadata } from "next";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { SavedPage } from "@/components/saved-page";
import { shopClosedPage } from "@/components/shop-closed";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";
import { getPublicCategories } from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Saved Items | BeaulaKrafts",
  description: "The BeaulaKrafts products you have saved for later.",
  robots: { index: false, follow: false },
};

// The shop may be closed, and the menu reads the live catalogue.
export const dynamic = "force-dynamic";

export default async function SavedRoutePage() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <SavedPage />
      <Footer categories={categories} />
    </>
  );
}
