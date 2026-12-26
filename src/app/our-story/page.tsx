import type { Metadata } from "next";
import Link from "next/link";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { PolicyText } from "@/components/policy-text";
import { shopClosedPage } from "@/components/shop-closed";
import { UspStrip } from "@/components/usp-strip";
import { getPublicCategories } from "@/lib/public-catalog";
import { getHomepageContent } from "@/lib/public-content";
import { pageMetadata } from "@/lib/seo";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = pageMetadata({
  title: "Our Story | BeaulaKrafts",
  description: "BeaulaKrafts is a handmade candle and gifting brand from Hyderabad.",
  path: "/our-story",
});

// Reads the live words and theme, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function OurStoryPage() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const [{ story, usp }, categories] = await Promise.all([
    getHomepageContent(),
    getPublicCategories(),
  ]);

  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main>
        <section className="story-copy">
          <p className="eyebrow">{story.eyebrow}</p>
          <h1>{story.heading}</h1>
          <div className="story-text">
            <PolicyText text={story.text} />
          </div>
          <Link className="text-link" href="/shop">
            Shop the collection <span aria-hidden="true">→</span>
          </Link>
        </section>
        {usp.visible && <UspStrip items={usp.items} />}
      </main>
      <Footer categories={categories} />
    </>
  );
}
