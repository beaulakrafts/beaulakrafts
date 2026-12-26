import type { ReactNode } from "react";
import { AdminAuthorizationError, getAdminAccess } from "@/lib/admin-auth";
import { AdminFrame } from "./admin-frame";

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
    <AdminFrame displayName={displayName} permissions={permissions}>
      {children}
    </AdminFrame>
  );
}
