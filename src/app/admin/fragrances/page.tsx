import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getFragranceManagementData } from "@/lib/fragrance-catalog";
import { AdminShell } from "../_components/admin-shell";
import { FragranceManagement } from "./fragrance-management";

export const metadata: Metadata = {
  title: "Fragrances | BeaulaKrafts Admin",
  description: "Manage BeaulaKrafts fragrance catalogue records.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function FragrancesPage() {
  let fragrances;
  try {
    fragrances = await getFragranceManagementData();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  return (
    <AdminShell>
      <FragranceManagement initialFragrances={fragrances} />
    </AdminShell>
  );
}
