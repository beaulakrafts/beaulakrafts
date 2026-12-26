import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { indiaToday } from "@/lib/season";
import { getSeasonEditorData } from "@/lib/season-catalog";
import { AdminShell } from "../_components/admin-shell";
import { PageHeader } from "../_components/ui/page-header";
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
      <PageHeader
        description="Switch the look of your shop in one click. Each theme keeps its own colours and words."
        title="Themes"
      />
      <div className="settings-page">
        <ThemeEditor {...data} today={indiaToday()} />
      </div>
    </AdminShell>
  );
}
