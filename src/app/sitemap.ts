import type { MetadataRoute } from "next";
import { getLandingPages } from "@/lib/landing-catalog";
import { LANDING_PATH } from "@/lib/landing-pages";
import { POLICIES, POLICIES_UPDATED } from "@/lib/policies";
import { getLastChanged, getPublicCategories, getPublicProducts } from "@/lib/public-catalog";
import { getPrivacyPolicy, getSeason } from "@/lib/public-content";
import { CHRISTMAS_GIFTS_PATH } from "@/lib/season";
import { SITE_URL } from "@/lib/site-url";

// Lists what is on sale right now, so read it when asked rather than at build time.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [categories, products, changed, privacy, season, landing] = await Promise.all([
    getPublicCategories(), getPublicProducts(), getLastChanged(), getPrivacyPolicy(), getSeason(), getLandingPages(),
  ]);
  const newest = products.map(({ id }) => changed.get(id)).filter((date) => date !== undefined)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const policiesUpdated = new Date(`${POLICIES_UPDATED} UTC`);
  // Our Story has no date: its words have no saved one, and a made-up date would mislead.
  const pages: [path: string, changed?: Date][] = [
    ["", newest],
    ["/shop", newest],
    ["/our-story"],
    ...(season?.hasGifts ? [[CHRISTMAS_GIFTS_PATH, newest] as [string, Date?]] : []),
    // Only published gift pages; drafts stay unknown to search engines.
    ...landing.filter(({ published }) => published).map(({ slug }): [string, Date?] => [`${LANDING_PATH}/${slug}`]),
    ...categories.map(({ id, slug }): [string, Date?] => [`/category/${slug}`, changed.get(id)]),
    ...products.map(({ id, slug }): [string, Date?] => [`/product/${slug}`, changed.get(id)]),
    ...POLICIES.map(({ slug }): [string, Date?] => [
      `/policies/${slug}`,
      slug === "privacy" ? new Date(privacy.updatedOn) : policiesUpdated,
    ]),
  ];
  return pages.map(([path, lastModified]) => ({
    url: `${SITE_URL}${path}`,
    ...(lastModified ? { lastModified } : {}),
  }));
}
