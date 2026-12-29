import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError, hasPermission, requireAdmin, requirePermission } from "@/lib/admin-auth";
import { getLandingPages } from "@/lib/landing-catalog";
import { getPublicProducts } from "@/lib/public-catalog";
import { AdminShell } from "../_components/admin-shell";
import { PageHeader } from "../_components/ui/page-header";
import { LandingEditor } from "./landing-editor";

export const metadata: Metadata = {
  title: "Landing pages | BeaulaKrafts Admin",
  description: "Gift pages for searches such as return gifts in Hyderabad.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function LandingPagesAdmin() {
  try {
    await requireAdmin();
    await requirePermission("content.view");
  } catch (error) {
    if (error instanceof AdminAuthorizationError) notFound();
    throw error;
  }
  const [pages, products, canEdit, canPublish] = await Promise.all([
    getLandingPages(),
    getPublicProducts(),
    hasPermission("content.update"),
    hasPermission("content.publish"),
  ]);

  return (
    <AdminShell>
      <PageHeader
        description="Gift pages for searches such as return gifts in Hyderabad. Each one stays a draft, seen only by you, until you tick Published and save."
        title="Landing pages"
      />
      <div className="settings-page">
        <LandingEditor
          canEdit={canEdit}
          canPublish={canPublish}
          initial={pages}
          products={products.map(({ id, name }) => ({ id, name }))}
        />
      </div>
    </AdminShell>
  );
}
