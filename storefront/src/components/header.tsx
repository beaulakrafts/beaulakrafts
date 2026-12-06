"use client";

import Link from "next/link";
import { BagIcon, MenuIcon, SearchIcon } from "./icons";
import type { PublicCategory } from "@/lib/public-catalog";
import { useCart } from "@/components/cart-provider";

function NavigationLinks({ categories }: { categories: PublicCategory[] }) {
  const links = [
    { label: "Home", href: "/" },
    { label: "Shop", href: "/shop" },
    ...categories.slice(0, 4).map((category) => ({
      label: category.name,
      href: `/category/${category.slug}`,
    })),
    { label: "Gifting", href: "#gifting" },
    { label: "Our Story", href: "#story" },
  ];
  return (
    <>
      {links.map((link) => (
        <Link href={link.href} key={link.label}>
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
      <div className="header-inner">
        <Link aria-label="BeaulaKrafts home" className="wordmark serif" href="/">
          BeaulaKrafts
        </Link>
        <nav aria-label="Main navigation" className="desktop-nav">
          <NavigationLinks categories={categories} />
        </nav>
        <div className="header-actions">
          <Link aria-label="Browse products" href="/shop">
            <SearchIcon className="header-icon" />
          </Link>
          <Link
            aria-label={`Shopping cart, ${hydrated ? itemCount : 0} items`}
            href="/cart"
          >
            <BagIcon className="header-icon" />
            {hydrated && itemCount > 0 ? (
              <span className="bag-count">{itemCount > 99 ? "99+" : itemCount}</span>
            ) : null}
          </Link>
        </div>
        <details className="mobile-menu">
          <summary aria-label="Open navigation menu">
            <MenuIcon className="header-icon" />
          </summary>
          <nav aria-label="Mobile navigation" className="mobile-nav">
            <NavigationLinks categories={categories} />
          </nav>
        </details>
      </div>
    </header>
  );
}
