"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ADMIN_NAVIGATION_ITEMS,
  type AdminNavigationIcon,
} from "./admin-navigation-items";

function NavigationIcon({ name }: { name: AdminNavigationIcon }) {
  switch (name) {
    case "overview":
      return (
        <>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1" />
        </>
      );
    case "products":
      return (
        <>
          <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
          <path d="m4.5 7.8 7.5 4.4 7.5-4.4M12 12.5V21" />
        </>
      );
    case "images":
      return (
        <>
          <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="m4 17.5 5-4.5 3.5 3 3.5-4 4.5 4.5" />
        </>
      );
    case "fragrances":
      return (
        <>
          <path d="M8 3.5h8v4H8z" />
          <path d="M6.5 7.5h11l1.5 12h-14l1.5-12Z" />
          <path d="M9 11h6M9 14h6M9 17h4" />
        </>
      );
    case "categories":
      return (
        <>
          <path d="M3.5 5.5h7l2 2h8v11h-17v-13Z" />
          <path d="M3.5 9h17" />
        </>
      );
    case "orders":
      return (
        <>
          <path d="M6 3.5h12v17l-2.5-1.6-3.5 1.6-3.5-1.6L6 20.5v-17Z" />
          <path d="M9 8h6M9 12h6M9 16h3" />
        </>
      );
    case "customers":
      return (
        <>
          <circle cx="9" cy="8" r="3" />
          <path d="M3.5 19v-1.5a5.5 5.5 0 0 1 11 0V19h-11Z" />
          <path d="M15 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4V19H17" />
        </>
      );
    case "emails":
      return (
        <>
          <rect x="3.5" y="5.5" width="17" height="13" rx="1" />
          <path d="m4 6.5 8 6.5 8-6.5" />
        </>
      );
    case "enquiries":
      return (
        <>
          <path d="M4 5.5h16v11H11l-5 3v-3H4v-11Z" />
          <path d="M8 9.5h8M8 13h5" />
        </>
      );
    case "content":
      return (
        <>
          <rect x="3.5" y="4" width="17" height="16" rx="1" />
          <path d="M7 8h10M7 12h10M7 16h6" />
        </>
      );
    case "themes":
      return <path d="m12 4 2.3 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.8 2.7 1.1-5.4-4-3.7 5.4-.6L12 4Z" />;
    case "settings":
      return (
        <>
          <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h7M15 17h5" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="12" r="2" />
          <circle cx="13" cy="17" r="2" />
        </>
      );
    case "privacy":
      return (
        <>
          <path d="M12 3.5 19 6v5.5c0 4.2-2.8 7.4-7 9-4.2-1.6-7-4.8-7-9V6l7-2.5Z" />
          <path d="m9 12 2.2 2.2L15.2 10" />
        </>
      );
  }
}

export function AdminNavigation({
  permissions,
}: {
  permissions: readonly string[];
}) {
  const pathname = usePathname();
  const [hash, setHash] = useState("");
  // Only used on small screens; the menu is always visible on wide ones.
  const [menuOpen, setMenuOpen] = useState(false);
  const visibleItems = ADMIN_NAVIGATION_ITEMS.filter((item) =>
    permissions.includes(item.viewPermission),
  );

  useEffect(() => {
    const updateHash = () => setHash(window.location.hash);
    updateHash();
    window.addEventListener("hashchange", updateHash);
    return () => window.removeEventListener("hashchange", updateHash);
  }, []);

  return (
    <details className="admin-menu" open={menuOpen}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          setMenuOpen((open) => !open);
        }}
      >
        Menu
      </summary>
    <nav
      aria-label="Admin navigation"
      className="admin-navigation"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("a")) setMenuOpen(false);
      }}
    >
      {visibleItems.map((item) => {
        const href = item.href ?? `/admin#${item.id}`;
        const active = item.href
          ? pathname === item.href || pathname.startsWith(`${item.href}/`)
          : pathname === "/admin" && (!hash || hash === `#${item.id}`);

        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={`admin-navigation-link${item.parent ? " admin-navigation-child" : ""}`}
            href={href}
            key={item.id}
          >
            <svg
              aria-hidden="true"
              className="admin-navigation-icon"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
              viewBox="0 0 24 24"
            >
              <NavigationIcon name={item.icon} />
            </svg>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
    </details>
  );
}
