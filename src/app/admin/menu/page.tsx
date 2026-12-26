import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { canEditContent } from "@/lib/content-catalog";
import { db } from "@/lib/db";
import { automaticMenu, readMenuContent } from "@/lib/menu-content";
import { getPublicCategories } from "@/lib/public-catalog";
import { AdminShell } from "../_components/admin-shell";
import { PageHeader } from "../_components/ui/page-header";
import { MenuEditor, type MenuCategory } from "./menu-editor";

export const metadata: Metadata = {
  title: "Menu | BeaulaKrafts Admin",
  description: "The links across the top of the shop.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function MenuPage() {
  let canEdit;
  try {
    canEdit = await canEditContent();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  const [saved, shown, all] = await Promise.all([
    readMenuContent(db),
    getPublicCategories(),
    db.query<{ id: string; name: string; slug: string }>(
      "SELECT id, name, slug FROM categories ORDER BY sort_order, lower(name)",
    ),
  ]);
  const shownIds = new Set(shown.map((category) => category.id));
  const categories: MenuCategory[] = all.rows.map((category) => ({ ...category, shown: shownIds.has(category.id) }));

  return (
    <AdminShell>
      <PageHeader description="The links across the top of every shop page." title="Menu" />
      <MenuEditor canEdit={canEdit} categories={categories} initial={saved ?? automaticMenu(shown)} />
    </AdminShell>
  );
}
