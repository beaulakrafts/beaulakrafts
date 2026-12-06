import Link from "next/link";
import { AdminEmptyState } from "./_components/admin-empty-state";
import { AdminShell } from "./_components/admin-shell";
import { ADMIN_MODULES } from "./_components/admin-navigation-items";

const moduleDescriptions: Record<string, string> = {
  products: "Product listings and details will be managed here.",
  fragrances: "Fragrance names and availability will be managed here.",
  categories: "Shop categories and collections will be organised here.",
  inventory: "Stock levels and inventory changes will be reviewed here.",
  orders: "Customer orders and fulfilment will be managed here.",
  customers: "Customer records and account details will appear here.",
  "bulk-enquiries":
    "Requests for return favours, corporate gifting and custom hampers will be managed here.",
  "website-content":
    "Homepage content, collection details and brand information will be edited here.",
  settings: "Store preferences and administration options will be configured here.",
};

export default function AdminPage() {
  return (
    <AdminShell>
      <div className="admin-page">
        <section aria-labelledby="overview-title" className="admin-overview" id="overview">
          <div className="admin-page-heading">
            <div>
              <p className="admin-eyebrow">Store administration</p>
              <h1 id="overview-title">Overview</h1>
              <p className="admin-page-intro">
                A workspace for the day-to-day running of BeaulaKrafts.
              </p>
            </div>
            <span className="admin-preview-badge">UI foundation</span>
          </div>

          <div className="admin-welcome-panel">
            <div>
              <span className="admin-panel-kicker">Your workspace</span>
              <h2>Ready when you are.</h2>
              <p>
                This dashboard is not connected to store data yet. Sales,
                products, customers and orders are not shown.
              </p>
            </div>
            <Link className="admin-primary-link" href="#products">
              Explore products <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>

        <section aria-labelledby="modules-title" className="admin-modules">
          <div className="admin-section-heading">
            <div>
              <p className="admin-eyebrow">Workspace</p>
              <h2 id="modules-title">Store tools</h2>
            </div>
            <p>Choose an area to see what will be managed here.</p>
          </div>

          <div className="admin-module-grid">
            {ADMIN_MODULES.map((module) => (
              <section
                aria-labelledby={`${module.id}-title`}
                className="admin-module-card"
                id={module.id}
                key={module.id}
              >
                <div className="admin-module-heading">
                  <h3 id={`${module.id}-title`}>{module.label}</h3>
                  <span className="admin-module-status">Not connected</span>
                </div>
                <AdminEmptyState message={moduleDescriptions[module.id]} />
              </section>
            ))}
          </div>
        </section>
      </div>
    </AdminShell>
  );
}
