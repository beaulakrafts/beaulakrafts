import { AnnouncementBar } from "@/components/announcement-bar";
import { shownAnnouncements } from "@/lib/announcement-messages";
import { whatsAppOrderUrl } from "@/lib/order-contact";
import { getPublicCategories } from "@/lib/public-catalog";
import { getHomepageContent, getStoreSettings } from "@/lib/public-content";

export async function Announcement() {
  const { storefront } = await getStoreSettings();
  if (!storefront.announcementVisible) return null;
  const [content, categories] = await Promise.all([
    getHomepageContent(),
    // The bar must never stop a page from loading.
    getPublicCategories().catch(() => []),
  ]);
  const messages = shownAnnouncements(content.announcement.messages, {
    deliveryFee: storefront.deliveryFee,
    categorySlugs: categories.map(({ slug }) => slug),
    whatsAppUrl: whatsAppOrderUrl(),
  });
  return messages.length === 0 ? null : <AnnouncementBar messages={messages} />;
}
