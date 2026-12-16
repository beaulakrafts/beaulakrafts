import Link from "next/link";
import type { ReactNode } from "react";
import { AdminAuthorizationError, getAdminAccess } from "@/lib/admin-auth";
import { NavigationProgress } from "@/components/navigation-progress";
import { AdminNavigation } from "./admin-navigation";

async function loadAccess() {
  try {
    return await getAdminAccess();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      return { displayName: "Admin", permissions: [] as string[] };
    }
    throw error;
  }
}

export async function AdminShell({ children }: { children: ReactNode }) {
  const { displayName, permissions } = await loadAccess();

  return (
    <div className="admin-shell">
      <NavigationProgress />
      <aside className="admin-sidebar">
        <Link aria-label="BeaulaKrafts storefront" className="admin-brand" href="/">
          <span className="admin-brand-name">BeaulaKrafts</span>
          <span className="admin-brand-label">Store administration</span>
        </Link>
        <AdminNavigation permissions={permissions} />
        <div className="admin-sidebar-footer">
          <span className="admin-status-dot" />
          <span>Signed in as {displayName}</span>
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
