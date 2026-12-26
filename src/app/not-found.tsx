import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { getPublicCategories } from "@/lib/public-catalog";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = {
  title: "Page not found | BeaulaKrafts",
  description: "This page could not be found. Browse BeaulaKrafts candles instead.",
};

export default async function NotFound() {
  // The header and footer read live categories and settings.
  await connection();
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="story-copy">
        <h1>We can&apos;t find that page</h1>
        <div className="story-text">
          <p>It may have moved, or the product may no longer be on sale.</p>
        </div>
        <Link className="button button-dark not-found-button" href="/shop">Shop all candles</Link>
      </main>
      <Footer categories={categories} />
    </>
  );
}
