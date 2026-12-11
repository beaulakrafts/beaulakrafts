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
};

export const ADMIN_NAVIGATION_ITEMS: readonly AdminNavigationItem[] = [
  { id: "overview", label: "Overview", icon: "overview" },
  {
    id: "products",
    label: "Products",
    icon: "products",
    href: "/admin/products",
  },
  {
    id: "fragrances",
    label: "Fragrances",
    icon: "fragrances",
    href: "/admin/fragrances",
  },
  {
    id: "categories",
    label: "Categories",
    icon: "categories",
    href: "/admin/categories",
  },
  {
    id: "inventory",
    label: "Inventory",
    icon: "inventory",
    href: "/admin/inventory",
  },
  {
    id: "orders",
    label: "Orders",
    icon: "orders",
    href: "/admin/orders",
  },
  {
    id: "customers",
    label: "Customers",
    icon: "customers",
    href: "/admin/customers",
  },
  {
    id: "bulk-enquiries",
    label: "Bulk Enquiries",
    icon: "enquiries",
    href: "/admin/enquiries",
  },
  {
    id: "website-content",
    label: "Website Content",
    icon: "content",
    href: "/admin/content",
  },
  {
    id: "settings",
    label: "Settings",
    icon: "settings",
    href: "/admin/settings",
  },
];

export const ADMIN_MODULES = ADMIN_NAVIGATION_ITEMS.filter(
  (item) => item.id !== "overview",
);
