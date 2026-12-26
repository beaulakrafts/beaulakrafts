import { AdminShell } from "../../_components/admin-shell";
import { SkeletonPage } from "../../_components/ui/skeleton";

// Shown while an order loads.
export default function OrderLoading() {
  return (
    <AdminShell>
      <SkeletonPage cards={4} />
    </AdminShell>
  );
}
