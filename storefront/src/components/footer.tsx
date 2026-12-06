import Link from "next/link";
import type { PublicCategory } from "@/lib/public-catalog";

const supportLinks = [
  { label: "Privacy Policy", href: "#footer" },
  { label: "Terms and Conditions", href: "#footer" },
  { label: "Shipping and Returns", href: "#footer" },
];

export function Footer({ categories = [] }: { categories?: PublicCategory[] }) {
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
          <span>Contact details coming soon</span>
          <Link href="#instagram">Instagram · link coming soon</Link>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} BeaulaKrafts</span>
        <span>Made with care, always.</span>
      </div>
    </footer>
  );
}
