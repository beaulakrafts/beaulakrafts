"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandMark } from "./brand-mark";
import { HeaderSearch } from "./header-search";
import { AccountIcon, BagIcon, MenuIcon } from "./icons";
import type { PublicCategory } from "@/lib/public-catalog";
import { useCart } from "@/components/cart-provider";
import { NavigationProgress } from "@/components/navigation-progress";

// The wide header keeps to the shop itself; the phone menu also lists the rest.
function NavigationLinks({ categories, slim = false }: { categories: PublicCategory[]; slim?: boolean }) {
  const shop = [
    { label: "Shop", href: "/shop" },
    ...categories.slice(0, 4).map((category) => ({
      label: category.name,
      href: `/category/${category.slug}`,
    })),
  ];
  const links = slim
    ? shop
    : [
        { label: "Home", href: "/" },
        ...shop,
        { label: "Our Story", href: "/our-story" },
        { label: "Track Order", href: "/track-order" },
      ];
  const pathname = usePathname();
  return (
    <>
      {links.map((link) => (
        <Link
          aria-current={pathname === link.href ? "page" : undefined}
          href={link.href}
          key={link.href}
          prefetch
        >
          {link.label}
        </Link>
      ))}
    </>
  );
}

export function Header({ categories = [] }: { categories?: PublicCategory[] }) {
  const { itemCount, hydrated } = useCart();
  return (
    <header className="site-header">
      <NavigationProgress />
      <div className="header-inner">
        <details className="mobile-menu">
          <summary aria-label="Navigation menu">
            <MenuIcon className="header-icon" />
          </summary>
          <nav
            aria-label="Mobile navigation"
            className="mobile-nav"
            onClick={(event) => {
              // Links to a section of the current page do not reload it.
              if ((event.target as HTMLElement).closest("a")) {
                event.currentTarget.closest("details")?.removeAttribute("open");
              }
            }}
          >
            <NavigationLinks categories={categories} />
          </nav>
        </details>
        <Link aria-label="BeaulaKrafts home" className="wordmark serif" href="/">
          <BrandMark />
          BeaulaKrafts
        </Link>
        <nav aria-label="Main navigation" className="desktop-nav">
          <NavigationLinks categories={categories} slim />
        </nav>
        <div className="header-actions">
          <HeaderSearch />
          <Link aria-label="Your account" href="/account">
            <AccountIcon className="header-icon" />
          </Link>
          <Link
            aria-label={`Shopping cart, ${hydrated ? itemCount : 0} items`}
            href="/cart"
            prefetch
          >
            <BagIcon className="header-icon" />
            {hydrated && itemCount > 0 ? (
              <span className="bag-count">{itemCount > 99 ? "99+" : itemCount}</span>
            ) : null}
          </Link>
        </div>
      </div>
    </header>
  );
}
