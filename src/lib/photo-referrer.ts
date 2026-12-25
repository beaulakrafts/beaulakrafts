// Which websites may show our photos. Everything else gets a refusal, so other
// shops cannot put our photos on their pages.
const ALLOWED_HOSTS = [
  "beaulakrafts.com",
  "netlify.app",
  "localhost",
  "127.0.0.1",
  // Search, and the apps people share links in.
  "google.com",
  "google.co.in",
  "googleusercontent.com",
  "bing.com",
  "whatsapp.com",
  "whatsapp.net",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "messenger.com",
  "fbcdn.net",
];

export function isAllowedPhotoReferrer(referrer: string | null): boolean {
  // No referrer: typed in, apps, email, link previews and crawlers.
  if (!referrer) return true;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return false;
  }
  return ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)) ||
    // Google's search sites in every country, such as google.co.uk.
    /(^|\.)google\.[a-z.]{2,6}$/.test(host);
}

// Only the public copies may be served; originals never are.
export function isServablePhotoKey(key: string): boolean {
  return /^products\/[0-9a-f-]{36}\.(webp|jpg|png|gif|avif)$/.test(key);
}
