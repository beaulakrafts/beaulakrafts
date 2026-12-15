import Link from "next/link";
import type { PublicCategory } from "@/lib/public-catalog";
import { WhatsAppIcon } from "./icons";
import { getStoreSettings } from "@/lib/public-content";
import { ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";

const supportLinks = [
  { label: "Privacy Policy", href: "#footer" },
  { label: "Terms and Conditions", href: "#footer" },
  { label: "Shipping and Returns", href: "#footer" },
];

export async function Footer({
  categories = [],
}: {
  categories?: PublicCategory[];
}) {
  const { store, storefront } = await getStoreSettings();
  return (
    <footer className="site-footer" id="footer">
      <div className="footer-main">
        <div className="footer-brand">
          <Link className="wordmark serif" href="/">
            BeaulaKrafts
          </Link>
          <p>
            Handmade candles and thoughtful gifts, made with care for the
            moments you want to remember.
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
        </div>
        <div className="footer-column">
          <h2>Customer care</h2>
          {supportLinks.map((link) => (
            <Link href={link.href} key={link.label}>
              {link.label}
            </Link>
          ))}
          <span>Policy details coming soon</span>
        </div>
        <div className="footer-column" id="contact">
          <h2>Say hello</h2>
          {store.email && <a href={`mailto:${store.email}`}>{store.email}</a>}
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
        <span>Made with care, always.</span>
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
    </footer>
  );
}
