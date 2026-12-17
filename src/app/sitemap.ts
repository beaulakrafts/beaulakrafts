import type { MetadataRoute } from "next";
import { POLICIES } from "@/lib/policies";
import { getPublicCategories, getPublicProducts } from "@/lib/public-catalog";
import { SITE_URL } from "@/lib/site-url";

// Lists what is on sale right now, so read it when asked rather than at build time.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [categories, products] = await Promise.all([getPublicCategories(), getPublicProducts()]);
  return [
    "",
    "/shop",
    "/our-story",
    "/track-order",
    ...categories.map(({ slug }) => `/category/${slug}`),
    ...products.map(({ slug }) => `/product/${slug}`),
    ...POLICIES.map(({ slug }) => `/policies/${slug}`),
  ].map((path) => ({ url: `${SITE_URL}${path}` }));
}
