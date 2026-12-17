import { AnnouncementBar } from "@/components/announcement-bar";
import { shownAnnouncements } from "@/lib/announcement-messages";
import { whatsAppOrderUrl } from "@/lib/order-contact";
import { getPublicCategories } from "@/lib/public-catalog";
import { getHomepageContent, getSeason, getStoreSettings } from "@/lib/public-content";
import { CHRISTMAS_GIFTS_PATH, withOrderDate } from "@/lib/season";

export async function Announcement() {
  const { storefront } = await getStoreSettings();
  if (!storefront.announcementVisible) return null;
  const [content, categories, season] = await Promise.all([
    getHomepageContent(),
    // The bar must never stop a page from loading.
    getPublicCategories().catch(() => []),
    getSeason(),
  ]);
  const source = season
    ? season.christmas.messages.flatMap(({ text, href }) => {
        const dated = withOrderDate(text, season.christmas.orderBy, season.today);
        if (!dated) return [];
        // Until a product is marked as a gift, the gifts page has nothing to show.
        return [{ text: dated, href: href === CHRISTMAS_GIFTS_PATH && !season.hasGifts ? "/shop" : href }];
      })
    : content.announcement.messages;
  const messages = shownAnnouncements(source, {
    deliveryFee: storefront.deliveryFee,
    categorySlugs: categories.map(({ slug }) => slug),
    whatsAppUrl: whatsAppOrderUrl(),
  });
  return messages.length === 0 ? null : <AnnouncementBar christmas={season !== null} messages={messages} />;
}
