export type StaffRoleCode =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "BRANCH_MANAGER"
  | "CASHIER"
  | "WAITER"
  | "KITCHEN"
  | "KITCHEN_TV"
  | "COURIER"
  | "ACCOUNTANT";

export const branchScopedStaffRoles = new Set<StaffRoleCode>([
  "ADMIN",
  "BRANCH_MANAGER",
  "CASHIER",
  "WAITER",
  "KITCHEN",
  "KITCHEN_TV",
  "COURIER",
]);
