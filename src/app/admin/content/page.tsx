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
      <div className="settings-page">
        <header className="settings-header">
          <p className="admin-eyebrow">Storefront</p>
          <h1>Website Content</h1>
          <p>What shoppers see: the top bar, homepage sections and Our Story.</p>
        </header>
        <ContentEditor
          canPublish={data.canPublish}
          canUpdate={data.canUpdate}
          categories={data.categories}
          draft={data.draft}
          draftUpdatedAt={data.draftUpdatedAt}
          hasPublished={data.hasPublished}
          hasUnpublishedChanges={data.hasUnpublishedChanges}
          heroImageUrl={data.heroImageUrl}
          heroMobileImageUrl={data.heroMobileImageUrl}
          live={data.live}
          products={data.products}
          publishedAt={data.publishedAt}
        />
      </div>
    </AdminShell>
  );
}
