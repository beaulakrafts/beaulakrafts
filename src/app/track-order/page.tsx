import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { TrackOrderForm } from "@/components/track-order-form";
import { getPublicCategories } from "@/lib/public-catalog";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata = {
  title: "Track your order | BeaulaKrafts",
  description: "Check whether your BeaulaKrafts order has been packed or shipped.",
  robots: { index: false, follow: true },
};

export default async function TrackOrderPage({ searchParams }: {
  searchParams: Promise<{ order?: string | string[] }>;
}) {
  const [categories, { order }] = await Promise.all([getPublicCategories(), searchParams]);
  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <TrackOrderForm initialOrderNumber={typeof order === "string" ? order.slice(0, 45) : ""} />
      <Footer categories={categories} />
    </>
  );
}
