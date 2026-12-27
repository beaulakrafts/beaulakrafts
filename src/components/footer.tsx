import { cookies } from "next/headers";
import Link from "next/link";
import type { PublicCategory } from "@/lib/public-catalog";
import { BrandMark } from "./brand-mark";
import { FacebookIcon, InstagramIcon, WhatsAppIcon } from "./icons";
import { CookieNotice } from "./cookie-notice";
import { CopyEmailButton } from "./copy-email-button";
import { NOTICE_COOKIE, noticeSeen } from "@/lib/notice-cookie";
import { getPrivacyPolicy, getStoreSettings } from "@/lib/public-content";
import { ORDER_EMAIL, phoneLink, whatsAppOrderUrl } from "@/lib/order-contact";
import { POLICIES } from "@/lib/policies";

export async function Footer({
  categories = [],
}: {
  categories?: PublicCategory[];
}) {
  const [{ store, storefront }, policy, cookieStore] = await Promise.all([
    getStoreSettings(),
    getPrivacyPolicy(),
    cookies(),
  ]);
  const phone = phoneLink(store.phone);
  return (
    <footer className="site-footer" id="footer">
      <div className="footer-main">
        <div className="footer-brand">
          <Link className="wordmark serif" href="/">
            <BrandMark />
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
          {categories.slice(0, 4).map((category) => (
            <Link
              href={`/category/${category.slug}`}
              key={category.id}
            >
              {category.name}
            </Link>
          ))}
          <Link href="/our-story">Our Story</Link>
        </div>
        <div className="footer-column">
          <h2>Customer care</h2>
          <Link href="/account">Your account</Link>
          <Link href="/track-order">Track your order</Link>
          {POLICIES.map((policy) => (
            <Link href={`/policies/${policy.slug}`} key={policy.slug}>
              {policy.title}
            </Link>
          ))}
        </div>
        <div className="footer-column" id="contact">
          <h2>Say hello</h2>
          <div className="footer-email">
            <a href={`mailto:${store.email || ORDER_EMAIL}`}>{store.email || ORDER_EMAIL}</a>
            <CopyEmailButton email={store.email || ORDER_EMAIL} />
          </div>
          <a href={phone.href}>{phone.display}</a>
          {store.address && <span>{store.address}</span>}
          {storefront.contactUrl && <a href={storefront.contactUrl}>Contact us</a>}
          <div className="footer-social">
            <a aria-label="Instagram" href={storefront.instagramUrl || "https://instagram.com/beaulakrafts"} rel="noopener noreferrer" target="_blank">
              <InstagramIcon />
            </a>
            {storefront.facebookUrl && (
              <a aria-label="Facebook" href={storefront.facebookUrl} rel="noopener noreferrer" target="_blank">
                <FacebookIcon />
              </a>
            )}
            <a aria-label="WhatsApp us" href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">
              <WhatsAppIcon />
            </a>
          </div>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} BeaulaKrafts. All rights reserved.</span>
      </div>
      {!noticeSeen(cookieStore.get(NOTICE_COOKIE)?.value, policy.version) && (
        <CookieNotice text={policy.notice} />
      )}
    </footer>
  );
}
