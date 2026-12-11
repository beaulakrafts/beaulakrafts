import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getInventoryManagementData } from "@/lib/inventory-catalog";
import { AdminShell } from "../_components/admin-shell";
import { InventoryManagement } from "./inventory-management";

export const metadata: Metadata = {
  title: "Inventory | BeaulaKrafts Admin",
  description: "Review and adjust BeaulaKrafts stock levels.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function InventoryPage() {
  let items;
  try {
    items = await getInventoryManagementData();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  return (
    <AdminShell>
      <InventoryManagement initialItems={items} />
    </AdminShell>
  );
}
