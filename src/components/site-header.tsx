"use client";

import Link from "next/link";
import { HeaderSearch } from "./header-search";
import { BagIcon, MenuIcon } from "./icons";
import type { PublicCategory } from "@/lib/public-catalog";
import { useCart } from "@/components/cart-provider";
import { NavigationProgress } from "@/components/navigation-progress";

type NavigationProps = {
  categories: PublicCategory[];
  seasonLink?: { label: string; href: string };
};

function NavigationLinks({ categories, seasonLink }: NavigationProps) {
  const links = [
    { label: "Home", href: "/" },
    { label: "Shop", href: "/shop" },
    ...(seasonLink ? [seasonLink] : []),
    ...categories.slice(0, 4).map((category) => ({
      label: category.name,
      href: `/category/${category.slug}`,
    })),
    { label: "Our Story", href: "/#story" },
    { label: "Track Order", href: "/track-order" },
  ];
  return (
    <>
      {links.map((link) => (
        <Link className={link === seasonLink ? "season-link" : undefined} href={link.href} key={link.href} prefetch>
          {link.label}
        </Link>
      ))}
    </>
  );
}

export function SiteHeader({ categories, seasonLink }: NavigationProps) {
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
            <NavigationLinks categories={categories} seasonLink={seasonLink} />
          </nav>
        </details>
        <Link aria-label="BeaulaKrafts home" className="wordmark serif" href="/">
          BeaulaKrafts
        </Link>
        <div className="header-actions">
          <HeaderSearch />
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
      <nav aria-label="Main navigation" className="desktop-nav">
        <NavigationLinks categories={categories} seasonLink={seasonLink} />
      </nav>
    </header>
  );
}
