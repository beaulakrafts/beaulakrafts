import Link from "next/link";
import type { ReactNode } from "react";
import { AdminNavigation } from "./admin-navigation";

export function AdminShell({ children }: { children: ReactNode }) {
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Link aria-label="BeaulaKrafts storefront" className="admin-brand" href="/">
          <span className="admin-brand-name">BeaulaKrafts</span>
          <span className="admin-brand-label">Store administration</span>
        </Link>
        <AdminNavigation />
        <div className="admin-sidebar-footer">
          <span className="admin-status-dot" />
          <span>UI foundation · No store data connected</span>
        </div>
      </aside>
      <div className="admin-main-column">
        <header className="admin-topbar">
          <p>
            <span>BeaulaKrafts</span>
            <span aria-hidden="true">/</span>
            <strong>Admin workspace</strong>
          </p>
          <Link className="admin-storefront-link" href="/">
            View storefront <span aria-hidden="true">↗</span>
          </Link>
        </header>
        <main className="admin-main">{children}</main>
      </div>
    </div>
  );
}
