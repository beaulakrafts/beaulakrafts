import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { ProductCard } from "@/components/product-card";
import { shopClosedPage } from "@/components/shop-closed";
import { AdminAuthorizationError, requireAdmin } from "@/lib/admin-auth";
import { getLandingPages } from "@/lib/landing-catalog";
import { LANDING_PATH } from "@/lib/landing-pages";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";
import { ORDER_WHATSAPP_NUMBER } from "@/lib/order-contact";
import { getPublicCategories, getPublicProducts } from "@/lib/public-catalog";
import { pageMetadata, pageTitle, shorten } from "@/lib/seo";

type LandingPageProps = { params: Promise<{ slug: string }> };

// Reads the saved pages and the live catalogue, so render on request.
export const dynamic = "force-dynamic";

async function isSignedInAdmin() {
  try {
    await requireAdmin();
    return true;
  } catch (error) {
    if (error instanceof AdminAuthorizationError) return false;
    throw error;
  }
}

// A published page for everyone; an unpublished one only for a signed-in admin to check.
const findPage = cache(async (slug: string) => {
  const page = (await getLandingPages()).find((item) => item.slug === slug);
  if (!page) return null;
  if (page.published) return { page, preview: false };
  return (await isSignedInAdmin()) ? { page, preview: true } : null;
});

export async function generateMetadata({ params }: LandingPageProps): Promise<Metadata> {
  const found = await findPage((await params).slug);
  if (!found) return {};
  const { page, preview } = found;
  const metadata = pageMetadata({
    title: page.seoTitle || pageTitle(page.heading),
    description: shorten(page.seoDescription || page.intro || page.heading),
    path: `${LANDING_PATH}/${page.slug}`,
  });
  return preview ? { ...metadata, robots: { index: false, follow: false } } : metadata;
}

export default async function LandingPage({ params }: LandingPageProps) {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const found = await findPage((await params).slug);
  if (!found) notFound();
  const { page, preview } = found;
  const [allProducts, categories] = await Promise.all([getPublicProducts(), getPublicCategories()]);
  // In the order chosen; products that are gone or sold out are simply left out.
  const products = page.showAllProducts
    ? allProducts
    : page.productIds.flatMap((id) => allProducts.filter((product) => product.id === id));
  const whatsapp = `https://wa.me/${ORDER_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    page.whatsappText || "Hello BeaulaKrafts, I have a question.",
  )}`;

  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="catalogue-page landing-page">
        {preview && (
          <p className="landing-draft-note" role="status">
            Draft preview. Only you can see this page until you publish it in Admin, Landing pages.
          </p>
        )}
        <header className="catalogue-heading">
          <h1>{page.heading}</h1>
          {page.intro && <p className="catalogue-intro">{page.intro}</p>}
          <a className="button button-dark landing-whatsapp" href={whatsapp} rel="noopener noreferrer" target="_blank">
            Message us on WhatsApp
          </a>
        </header>
        {products.length > 0 && (
          <div className="product-grid">
            {products.map((product, index) => (
              <ProductCard eager={index < 4} key={product.id} product={product} />
            ))}
          </div>
        )}
        {page.questions.length > 0 && (
          <section aria-labelledby="landing-faq-title" className="section faq-section">
            <div className="section-heading">
              <h2 id="landing-faq-title">Questions</h2>
            </div>
            <div className="faq-list">
              {page.questions.map(({ question, answer }, index) => (
                <details className="faq-item" key={index}>
                  <summary>{question}</summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </section>
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
