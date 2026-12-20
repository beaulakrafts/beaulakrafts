import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { canEditContent } from "@/lib/content-catalog";
import { getPrivacyPolicy } from "@/lib/public-content";
import { AdminShell } from "../_components/admin-shell";
import { PrivacyEditor } from "./privacy-editor";

export const metadata: Metadata = {
  title: "Privacy Policy | BeaulaKrafts Admin",
  description: "What customers read about their information, and the cookie notice.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function PrivacyPage() {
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
          <p className="admin-eyebrow">Settings</p>
          <h1>Privacy Policy</h1>
          <p>What customers read about their information, and the cookie notice.</p>
        </header>
        <PrivacyEditor canEdit={canEdit} initial={await getPrivacyPolicy()} />
      </div>
    </AdminShell>
  );
}
