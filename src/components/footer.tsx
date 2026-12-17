import { cookies } from "next/headers";
import Link from "next/link";
import type { PublicCategory } from "@/lib/public-catalog";
import { CookieNotice } from "./cookie-notice";
import { WhatsAppIcon } from "./icons";
import { NOTICE_COOKIE, noticeSeen } from "@/lib/notice-cookie";
import { getPrivacyPolicy, getSeason, getStoreSettings } from "@/lib/public-content";
import { CHRISTMAS_GIFTS_PATH } from "@/lib/season";
import { ORDER_EMAIL, ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";
import { POLICIES } from "@/lib/policies";

export async function Footer({
  categories = [],
}: {
  categories?: PublicCategory[];
}) {
  const [{ store, storefront }, policy, cookieStore, season] = await Promise.all([
    getStoreSettings(),
    getPrivacyPolicy(),
    cookies(),
    getSeason(),
  ]);
  return (
    <footer className="site-footer" id="footer">
      <div className="footer-main">
        <div className="footer-brand">
          <Link className="wordmark serif" href="/">
            BeaulaKrafts
          </Link>
          <p>
            Handmade candles and thoughtful gifts for the moments you want to
            remember.
          </p>
        </div>
        <div className="footer-column">
          <h2>Explore</h2>
          <Link href="/shop">Shop all</Link>
          {season?.hasGifts && <Link href={CHRISTMAS_GIFTS_PATH}>{season.christmas.linkText}</Link>}
          {categories.slice(0, 4).map((category) => (
            <Link
              href={`/category/${category.slug}`}
              key={category.id}
            >
              {category.name}
            </Link>
          ))}
        </div>
        <div className="footer-column">
          <h2>Customer care</h2>
          <Link href="/track-order">Track your order</Link>
          {POLICIES.map((policy) => (
            <Link href={`/policies/${policy.slug}`} key={policy.slug}>
              {policy.title}
            </Link>
          ))}
        </div>
        <div className="footer-column" id="contact">
          <h2>Say hello</h2>
          <a href={`mailto:${store.email || ORDER_EMAIL}`}>{store.email || ORDER_EMAIL}</a>
          {store.phone ? <span>{store.phone}</span> : <a href={ORDER_PHONE_HREF}>{ORDER_PHONE_DISPLAY}</a>}
          <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">WhatsApp us</a>
          {store.address && <span>{store.address}</span>}
          {storefront.contactUrl && <a href={storefront.contactUrl}>Contact us</a>}
          {storefront.instagramUrl ? (
            <a href={storefront.instagramUrl}>Instagram</a>
          ) : (
            <a href="https://instagram.com/beaulakrafts" rel="noopener noreferrer" target="_blank">Instagram</a>
          )}
          {storefront.facebookUrl && <a href={storefront.facebookUrl}>Facebook</a>}
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} BeaulaKrafts</span>
      </div>
      <a
        aria-label="Chat with us on WhatsApp"
        className="whatsapp-float"
        href={whatsAppOrderUrl()}
        rel="noopener noreferrer"
        target="_blank"
      >
        <WhatsAppIcon />
      </a>
      {!noticeSeen(cookieStore.get(NOTICE_COOKIE)?.value, policy.version) && (
        <CookieNotice text={policy.notice} />
      )}
    </footer>
  );
}
