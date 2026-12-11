import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getContentEditorData } from "@/lib/content-catalog";
import { AdminShell } from "../_components/admin-shell";
import { ContentEditor } from "./content-editor";

export const metadata: Metadata = {
  title: "Website Content | BeaulaKrafts Admin",
  description: "Manage BeaulaKrafts homepage content.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function ContentPage() {
  let data;
  try {
    data = await getContentEditorData();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  return (
    <AdminShell>
      <div className="fragrance-management category-management">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">Storefront</p>
            <h1>Website content</h1>
            <p>
              Edit the homepage as a draft, preview it, then publish. Nothing
              changes on the storefront until you publish.
            </p>
          </div>
        </header>
        <ContentEditor
          canPublish={data.canPublish}
          canUpdate={data.canUpdate}
          categories={data.categories}
          draft={data.draft}
          draftUpdatedAt={data.draftUpdatedAt}
          hasPublished={data.hasPublished}
          hasUnpublishedChanges={data.hasUnpublishedChanges}
          live={data.live}
          products={data.products}
          publishedAt={data.publishedAt}
        />
      </div>
    </AdminShell>
  );
}
