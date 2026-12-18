import { CashierHistory } from "../../../../../components/staff/cashier-history";

// The shared admin layout checks ADMIN_ACCESS and SHIFT_VIEW_BRANCH. Only
// the report body is reused from POS; navigation stays in the admin shell.
export default function AdminShiftHistoryPage() {
  return <CashierHistory administrative />;
}
