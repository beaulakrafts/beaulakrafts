"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "./brand-mark";
import { HeaderSearch } from "./header-search";
import { AccountIcon, BagIcon, HeartIcon, MenuIcon } from "./icons";
import type { MenuLink } from "@/lib/menu-content";
import { useCart } from "@/components/cart-provider";
import { useSaved } from "@/components/use-saved";
import { NavigationProgress } from "@/components/navigation-progress";

// Links to other websites open in a new tab.
function MenuAnchor({ link }: { link: MenuLink }) {
  const pathname = usePathname();
  if (link.external) {
    return (
      <a href={link.href} rel="noopener noreferrer" target="_blank">
        {link.label}
      </a>
    );
  }
  return (
    <Link aria-current={pathname === link.href ? "page" : undefined} href={link.href} prefetch>
      {link.label}
    </Link>
  );
}

// Opens on hover, or with the arrow button for keyboards and touch screens.
function MenuDropdown({ link }: { link: MenuLink }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="nav-dropdown"
      data-open={open || undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <MenuAnchor link={link} />
      <button
        aria-expanded={open}
        aria-label={`More in ${link.label}`}
        className="nav-dropdown-toggle"
        onClick={() => setOpen(!open)}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 12 12" width="12">
          <path d="m3 4.5 3 3 3-3" />
        </svg>
      </button>
      <div className="nav-dropdown-list">
        {link.children.map((child, index) => <MenuAnchor key={index} link={child} />)}
      </div>
    </div>
  );
}

const PHONE_FIRST: MenuLink[] = [{ label: "Home", href: "/", external: false, children: [] }];
const PHONE_LAST: MenuLink[] = [
  { label: "Our Story", href: "/our-story", external: false, children: [] },
  { label: "Track Order", href: "/track-order", external: false, children: [] },
];

// The wide header keeps to the menu itself; the phone menu also lists the rest.
function NavigationLinks({ menu, slim = false }: { menu: MenuLink[]; slim?: boolean }) {
  if (slim) {
    return menu.map((link, index) => (link.children.length
      ? <MenuDropdown key={index} link={link} />
      : <MenuAnchor key={index} link={link} />));
  }
  const listed = new Set(menu.flatMap((link) => [link.href, ...link.children.map((child) => child.href)]));
  const extra = (links: MenuLink[]) => links.filter((link) => !listed.has(link.href));
  return [...extra(PHONE_FIRST), ...menu, ...extra(PHONE_LAST)].map((link, index) => (
    <div className="mobile-nav-group" key={index}>
      <MenuAnchor link={link} />
      {link.children.length > 0 && (
        <div className="mobile-nav-sub">
          {link.children.map((child, index) => <MenuAnchor key={index} link={child} />)}
        </div>
      )}
    </div>
  ));
}

export function Header({ menu = [] }: { menu?: MenuLink[] }) {
  const { itemCount, hydrated } = useCart();
  const savedCount = useSaved().ids.length;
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
            <NavigationLinks menu={menu} />
          </nav>
        </details>
        <Link aria-label="BeaulaKrafts home" className="wordmark serif" href="/">
          <BrandMark />
          BeaulaKrafts
        </Link>
        <nav aria-label="Main navigation" className="desktop-nav">
          <NavigationLinks menu={menu} slim />
        </nav>
        <div className="header-actions">
          <HeaderSearch />
          <Link
            aria-label={savedCount > 0 ? `Saved items, ${savedCount}` : "Saved items"}
            className="header-saved"
            href="/saved"
          >
            <HeartIcon className="header-icon" />
            {savedCount > 0 ? <span className="bag-count">{savedCount}</span> : null}
          </Link>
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
