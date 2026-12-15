import { redirect } from "next/navigation";

// Stock is managed on the Products page. Old bookmarks still land there.
export default function InventoryPage() {
  redirect("/admin/products");
}
