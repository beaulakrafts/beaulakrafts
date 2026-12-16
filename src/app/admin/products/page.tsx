import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  AdminAuthorizationError,
} from "@/lib/admin-auth";
import { getProductManagementData } from "@/lib/product-catalog";
import { AdminShell } from "../_components/admin-shell";
import { ProductManagement } from "./product-management";

export const metadata: Metadata = {
  title: "Products | BeaulaKrafts Admin",
  description: "Manage BeaulaKrafts product information.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function ProductsPage() {
  let data;
  try {
    data = await getProductManagementData();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }

    throw error;
  }

  return (
    <AdminShell>
      <ProductManagement
        categories={data.categories}
        fragranceOptions={data.fragranceOptions}
        initialProducts={data.products}
      />
    </AdminShell>
  );
}
