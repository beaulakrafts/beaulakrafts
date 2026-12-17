import { SiteHeader } from "@/components/site-header";
import type { PublicCategory } from "@/lib/public-catalog";
import { getSeason } from "@/lib/public-content";
import { CHRISTMAS_GIFTS_PATH } from "@/lib/season";

export async function Header({ categories = [] }: { categories?: PublicCategory[] }) {
  const season = await getSeason();
  return (
    <SiteHeader
      categories={categories}
      seasonLink={season?.hasGifts
        ? { label: season.christmas.linkText, href: CHRISTMAS_GIFTS_PATH }
        : undefined}
    />
  );
}
