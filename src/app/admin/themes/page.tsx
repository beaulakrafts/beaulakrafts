import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { indiaToday } from "@/lib/season";
import { getSeasonEditorData } from "@/lib/season-catalog";
import { AdminShell } from "../_components/admin-shell";
import { ThemeEditor } from "./theme-editor";

export const metadata: Metadata = {
  title: "Themes | BeaulaKrafts Admin",
  description: "Switch the shop to a seasonal look.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function ThemesPage() {
  let data;
  try {
    data = await getSeasonEditorData();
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
          <h1>Themes</h1>
          <p>Switch the look of your shop in one click. Each theme keeps its own colours and words.</p>
        </header>
        <ThemeEditor {...data} today={indiaToday()} />
      </div>
    </AdminShell>
  );
}
