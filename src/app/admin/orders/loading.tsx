import { AdminShell } from "../_components/admin-shell";
import { SkeletonPage } from "../_components/ui/skeleton";

// Shown while the order list loads.
export default function OrdersLoading() {
  return (
    <AdminShell>
      <SkeletonPage cards={2} />
    </AdminShell>
  );
}
