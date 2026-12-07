import { PermissionGuard } from "../../../../../components/auth/permission-guard";
import { CashierHistory } from "../../../../../components/staff/cashier-history";

// Reuse the existing cross-branch shift report under its admin permission,
// without entering the branch-bound cashier workspace.
export default function AdminShiftHistoryPage() {
  return (
    <PermissionGuard permission="ADMIN_ACCESS">
      <PermissionGuard permission="SHIFT_VIEW_BRANCH">
        <CashierHistory administrative />
      </PermissionGuard>
    </PermissionGuard>
  );
}
