import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { canEditContent } from "@/lib/content-catalog";
import { db } from "@/lib/db";
import { readEmailContent } from "@/lib/email-content";
import { AdminShell } from "../_components/admin-shell";
import { PageHeader } from "../_components/ui/page-header";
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
      <PageHeader description="The emails your customers get from the shop." title="Emails" />
      <EmailEditor canEdit={canEdit} initial={await readEmailContent(db)} />
    </AdminShell>
  );
}
