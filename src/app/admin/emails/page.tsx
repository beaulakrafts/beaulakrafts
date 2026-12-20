import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { canEditContent } from "@/lib/content-catalog";
import { db } from "@/lib/db";
import { readEmailContent } from "@/lib/email-content";
import { AdminShell } from "../_components/admin-shell";
import { EmailEditor } from "./email-editor";

export const metadata: Metadata = {
  title: "Emails | BeaulaKrafts Admin",
  description: "The emails your customers get from the shop.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function EmailsPage() {
  let canEdit;
  try {
    canEdit = await canEditContent();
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
          <p className="admin-eyebrow">Customers</p>
          <h1>Emails</h1>
          <p>The emails your customers get from the shop.</p>
        </header>
        <EmailEditor canEdit={canEdit} initial={await readEmailContent(db)} />
      </div>
    </AdminShell>
  );
}
