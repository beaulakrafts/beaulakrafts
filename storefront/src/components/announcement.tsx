import { getStoreSettings } from "@/lib/public-content";

export async function Announcement() {
  const { storefront } = await getStoreSettings();
  if (!storefront.announcementVisible || !storefront.announcementText) {
    return null;
  }
  return (
    <div className="announcement">
      <p>{storefront.announcementText}</p>
    </div>
  );
}
