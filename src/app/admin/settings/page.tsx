import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { alertSenders } from "@/lib/order-alerts";
import { getSettingsData } from "@/lib/settings-catalog";
import { STORE_CURRENCY } from "@/lib/settings-validation";
import { AdminShell } from "../_components/admin-shell";
import { Card } from "../_components/ui/card";
import { PageHeader } from "../_components/ui/page-header";
import { StatusBadge } from "../_components/ui/status-badge";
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

  const alerts = alertSenders();
  const roles = data.admin.roles.join(", ") || "No role assigned";

  return (
    <AdminShell>
      <PageHeader
        description="Manage your store information and storefront preferences."
        title="Settings"
      />
      <div className="settings-page">

        {data.tableMissing && (
          <p className="settings-banner settings-banner-error" role="alert">
            The settings database changes have not been applied yet, so settings
            cannot be saved.
          </p>
        )}
        {data.usingDefaults && !data.tableMissing && (
          <p className="settings-banner" role="status">
            No settings have been saved yet. The values shown are the storefront
            defaults.
          </p>
        )}

        <SettingsForms
          canManage={data.canManage && !data.tableMissing}
          initial={data.settings}
        />

        <Card description="Read-only store operation details." id="settings-operations" title="Operations">
          <div className="settings-tiles">
            <div className="settings-tile">
              <span>Currency</span>
              <strong>{STORE_CURRENCY}</strong>
              <small>Fixed for this store</small>
            </div>
            <div className="settings-tile">
              <span>Default stock location</span>
              <strong>
                {data.defaultLocation
                  ? `${data.defaultLocation.name} (${data.defaultLocation.code})`
                  : "None set"}
              </strong>
              <small>Managed in the inventory data</small>
            </div>
            <div className="settings-tile">
              <span>New order alerts by email</span>
              <strong>{alerts.email ? "On" : "Not set up"}</strong>
              <small>Sent when a customer pays</small>
            </div>
            <div className="settings-tile">
              <span>New order alerts on WhatsApp</span>
              <strong>{alerts.whatsapp ? "On" : "Not set up"}</strong>
              <small>Sent when a customer pays</small>
            </div>
          </div>
          <p className="settings-note">
            Alerts go only to you. Customers get their own emails, which you can edit in Emails.
          </p>
        </Card>

        <Card description="Your current admin session." id="settings-security" title="Security">
          <div className="settings-profile">
            <span className="settings-avatar" aria-hidden="true">
              {(data.admin.name || data.admin.email).trim().charAt(0).toUpperCase()}
            </span>
            <div className="settings-profile-details">
              <strong>{data.admin.name}</strong>
              <span>{data.admin.email}</span>
            </div>
            <StatusBadge tone="neutral">{roles}</StatusBadge>
          </div>
          <p className="settings-note">
            Sign-in, secrets and database credentials cannot be viewed or
            changed here.
          </p>
        </Card>
      </div>
    </AdminShell>
  );
}

