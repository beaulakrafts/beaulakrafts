import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { GuestShipping } from "@/components/guest-shipping";
import { Header } from "@/components/header";
import { isOnlineCheckoutEnabled } from "@/lib/checkout-flags";
import { getPublicCategories } from "@/lib/public-catalog";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata = { title: "Your order | BeaulaKrafts", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

// Read the checkout flags on each request rather than at build time.
export const dynamic = "force-dynamic";

export default async function GuestOrderPage() {
  const categories = await getPublicCategories();
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <GuestShipping checkoutEnabled={isOnlineCheckoutEnabled()} />
      <Footer categories={categories} />
    </>
  );
}
