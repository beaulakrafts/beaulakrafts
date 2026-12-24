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
      <header className="admin-topbar">
        <Link className="admin-brand" href="/admin">BeaulaKrafts</Link>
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
      <aside className="admin-sidebar">
        <AdminNavigation permissions={permissions} />
      </aside>
      <main className="admin-main">{children}</main>
    </div>
  );
}
