export type AdminNavigationIcon =
  | "overview"
  | "products"
  | "images"
  | "fragrances"
  | "categories"
  | "orders"
  | "customers"
  | "emails"
  | "enquiries"
  | "content"
  | "menu"
  | "themes"
  | "settings"
  | "privacy";

export type AdminNavigationItem = {
  id: string;
  label: string;
  icon: AdminNavigationIcon;
  href?: string;
  // Shown indented under this item.
  parent?: string;
  viewPermission: string;
};

export const ADMIN_NAVIGATION_ITEMS: readonly AdminNavigationItem[] = [
  {
    id: "overview",
    label: "Home",
    icon: "overview",
    viewPermission: "dashboard.view",
  },
  {
    id: "orders",
    label: "Orders",
    icon: "orders",
    href: "/admin/orders",
    viewPermission: "orders.view",
  },
  {
    id: "products",
    label: "Products",
    icon: "products",
    href: "/admin/products",
    viewPermission: "products.view",
  },
  {
    id: "images",
    label: "Images",
    icon: "images",
    parent: "products",
    href: "/admin/images",
    viewPermission: "products.view",
  },
  {
    id: "categories",
    label: "Categories",
    icon: "categories",
    parent: "products",
    href: "/admin/categories",
    viewPermission: "categories.view",
  },
  {
    id: "fragrances",
    label: "Fragrances",
    icon: "fragrances",
    parent: "products",
    href: "/admin/fragrances",
    viewPermission: "catalog_options.manage",
  },
  {
    id: "customers",
    label: "Customers",
    icon: "customers",
    href: "/admin/customers",
    viewPermission: "orders.view",
  },
  {
    id: "emails",
    label: "Emails",
    icon: "emails",
    parent: "customers",
    href: "/admin/emails",
    viewPermission: "content.view",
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
    id: "menu",
    label: "Menu",
    icon: "menu",
    parent: "website-content",
    href: "/admin/menu",
    viewPermission: "content.view",
  },
  {
    id: "landing-pages",
    label: "Landing pages",
    icon: "content",
    parent: "website-content",
    href: "/admin/landing-pages",
    viewPermission: "content.view",
  },
  {
    id: "themes",
    label: "Themes",
    icon: "themes",
    href: "/admin/themes",
    viewPermission: "content.view",
  },
  {
    id: "settings",
    label: "Settings",
    icon: "settings",
    href: "/admin/settings",
    viewPermission: "settings.view",
  },
  {
    id: "privacy",
    label: "Privacy Policy",
    icon: "privacy",
    parent: "settings",
    href: "/admin/privacy",
    viewPermission: "content.view",
  },
];
