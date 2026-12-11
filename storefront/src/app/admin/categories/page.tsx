import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getCategoryManagementData } from "@/lib/category-catalog";
import { AdminShell } from "../_components/admin-shell";
import { CategoryManagement } from "./category-management";

export const metadata: Metadata = {
  title: "Categories | BeaulaKrafts Admin",
  description: "Manage BeaulaKrafts shop categories.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function CategoriesPage() {
  let categories;
  try {
    categories = await getCategoryManagementData();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  return (
    <AdminShell>
      <CategoryManagement initialCategories={categories} />
    </AdminShell>
  );
}
