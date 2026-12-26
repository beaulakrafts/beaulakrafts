import { AdminShell } from "../_components/admin-shell";
import { SkeletonPage } from "../_components/ui/skeleton";

// Shown while the product list loads.
export default function ProductsLoading() {
  return (
    <AdminShell>
      <SkeletonPage cards={2} />
    </AdminShell>
  );
}
