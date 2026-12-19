import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getContentEditorData } from "@/lib/content-catalog";
import { db } from "@/lib/db";
import { readEmailContent } from "@/lib/email-content";
import { getPrivacyPolicy } from "@/lib/public-content";
import { AdminShell } from "../_components/admin-shell";
import { ContentEditor } from "./content-editor";
import { EmailEditor } from "./email-editor";
import { PrivacyEditor } from "./privacy-editor";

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
          <p>Manage homepage banners, promotional sections, customer emails and your privacy policy.</p>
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
        <EmailEditor canEdit={data.canUpdate && data.canPublish} initial={await readEmailContent(db)} />
        <PrivacyEditor canEdit={data.canUpdate && data.canPublish} initial={await getPrivacyPolicy()} />
      </div>
    </AdminShell>
  );
}
