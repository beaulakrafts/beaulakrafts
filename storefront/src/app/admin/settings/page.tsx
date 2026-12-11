import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getSettingsData } from "@/lib/settings-catalog";
import { STORE_CURRENCY } from "@/lib/settings-validation";
import { AdminShell } from "../_components/admin-shell";
import { SettingsForms } from "./settings-forms";

export const metadata: Metadata = {
  title: "Settings | BeaulaKrafts Admin",
  description: "Manage BeaulaKrafts store settings.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function SettingsPage() {
  let data;
  try {
    data = await getSettingsData();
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
            <p className="admin-eyebrow">Administration</p>
            <h1>Settings</h1>
            <p>Store details, storefront options and account information.</p>
          </div>
        </header>

        {data.tableMissing && (
          <p className="fragrance-error" role="alert">
            The settings database changes have not been applied yet, so settings
            cannot be saved.
          </p>
        )}
        {data.usingDefaults && !data.tableMissing && (
          <p role="status">
            No settings have been saved yet. The values shown are the storefront
            defaults.
          </p>
        )}

        <SettingsForms
          canManage={data.canManage && !data.tableMissing}
          initial={data.settings}
        />

        <section className="fragrance-list-panel" aria-label="Operations">
          <h2>Operations</h2>
          <p>Currency: {STORE_CURRENCY} (fixed)</p>
          <p>
            Default stock location:{" "}
            {data.defaultLocation
              ? `${data.defaultLocation.name} (${data.defaultLocation.code})`
              : "None set"}
            . This is managed in the inventory data.
          </p>
          <p>
            Order processing and notification preferences are not available
            yet. No emails or notifications are sent from this admin.
          </p>
        </section>

        <section className="fragrance-list-panel" aria-label="Security">
          <h2>Security</h2>
          <p>
            Signed in as {data.admin.name} ({data.admin.email})
          </p>
          <p>Role: {data.admin.roles.join(", ") || "No role assigned"}</p>
          <p>
            Sign-in, secrets and database credentials cannot be viewed or
            changed here.
          </p>
        </section>
      </div>
    </AdminShell>
  );
}
