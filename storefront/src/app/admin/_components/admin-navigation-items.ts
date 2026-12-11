export type AdminNavigationIcon =
  | "overview"
  | "products"
  | "fragrances"
  | "categories"
  | "inventory"
  | "orders"
  | "customers"
  | "enquiries"
  | "content"
  | "settings";

export type AdminNavigationItem = {
  id: string;
  label: string;
  icon: AdminNavigationIcon;
  href?: string;
  viewPermission: string;
};

export const ADMIN_NAVIGATION_ITEMS: readonly AdminNavigationItem[] = [
  {
    id: "overview",
    label: "Overview",
    icon: "overview",
    viewPermission: "dashboard.view",
  },
  {
    id: "products",
    label: "Products",
    icon: "products",
    href: "/admin/products",
    viewPermission: "products.view",
  },
  {
    id: "fragrances",
    label: "Fragrances",
    icon: "fragrances",
    href: "/admin/fragrances",
    viewPermission: "catalog_options.manage",
  },
  {
    id: "categories",
    label: "Categories",
    icon: "categories",
    href: "/admin/categories",
    viewPermission: "categories.view",
  },
  {
    id: "inventory",
    label: "Inventory",
    icon: "inventory",
    href: "/admin/inventory",
    viewPermission: "inventory.view",
  },
  {
    id: "orders",
    label: "Orders",
    icon: "orders",
    href: "/admin/orders",
    viewPermission: "orders.view",
  },
  {
    id: "customers",
    label: "Customers",
    icon: "customers",
    href: "/admin/customers",
    viewPermission: "orders.view",
  },
  {
    id: "bulk-enquiries",
    label: "Bulk Enquiries",
    icon: "enquiries",
    href: "/admin/enquiries",
    viewPermission: "enquiries.view",
  },
  {
    id: "website-content",
    label: "Website Content",
    icon: "content",
    href: "/admin/content",
    viewPermission: "content.view",
  },
  {
    id: "settings",
    label: "Settings",
    icon: "settings",
    href: "/admin/settings",
    viewPermission: "settings.view",
  },
];

export const ADMIN_MODULES = ADMIN_NAVIGATION_ITEMS.filter(
  (item) => item.id !== "overview",
);
