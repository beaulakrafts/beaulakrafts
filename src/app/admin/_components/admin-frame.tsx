"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { NavigationProgress } from "@/components/navigation-progress";
import { AdminNavigation } from "./admin-navigation";

// Top bar, left sidebar and page area shared by every admin page.
// On small screens the sidebar opens from the menu button in the top bar.
export function AdminFrame({
  children,
  displayName,
  permissions,
}: {
  children: ReactNode;
  displayName: string;
  permissions: string[];
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <div className="admin-shell">
      <NavigationProgress />
      <header className="admin-topbar">
        <button
          aria-controls="admin-sidebar"
          aria-expanded={menuOpen}
          className="admin-menu-button"
          onClick={() => setMenuOpen((open) => !open)}
          type="button"
        >
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 24 24">
            {menuOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
          <span className="sr-only">{menuOpen ? "Close menu" : "Open menu"}</span>
        </button>
        <Link className="admin-brand" href="/admin">
          BeaulaKrafts <span className="admin-brand-label">Admin</span>
        </Link>
        {permissions.includes("orders.view") && (
          <form action="/admin/orders" className="admin-search" method="get" role="search">
            <label className="sr-only" htmlFor="admin-search">Search orders</label>
            <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              autoComplete="off"
              id="admin-search"
              name="q"
              placeholder="Search orders by number, name, email or phone"
              type="search"
            />
          </form>
        )}
        <div className="admin-topbar-end">
          <a className="admin-storefront-link" href="/" rel="noopener" target="_blank">
            View shop<span className="sr-only"> (opens in a new tab)</span>
          </a>
          <span className="admin-user" title={`Signed in as ${displayName}`}>
            <span className="admin-user-name">{displayName}</span>
            <span aria-hidden="true" className="admin-user-mark">
              {displayName.trim().charAt(0).toUpperCase() || "A"}
            </span>
          </span>
        </div>
      </header>
      <aside
        className="admin-sidebar"
        data-open={menuOpen}
        id="admin-sidebar"
        // Close the menu once a page in it is chosen.
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) setMenuOpen(false);
        }}
      >
        <AdminNavigation permissions={permissions} />
      </aside>
      <main className="admin-main">{children}</main>
    </div>
  );
}
