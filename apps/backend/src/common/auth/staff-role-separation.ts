import { BadRequestException } from "@nestjs/common";
import { PERMISSIONS } from "./permissions";

const managementRoles = new Set(["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"]);
const operationalRoles = new Set(["CASHIER", "KITCHEN", "COURIER", "WAITER"]);
const operationalPermissions: ReadonlySet<string> = new Set([
  PERMISSIONS.POS_USE,
  PERMISSIONS.SHIFT_OPEN,
  PERMISSIONS.KITCHEN_ACCEPT,
  PERMISSIONS.KITCHEN_STATUS_UPDATE,
]);

export const STAFF_ROLE_CONFLICT =
  "Boshqaruv va ishchi rollarini bitta xodimga biriktirib bo‘lmaydi.";

export function isStaffManagement(
  roleCodes: readonly string[],
  permissions: readonly string[],
): boolean {
  return roleCodes.some((code) => managementRoles.has(code)) ||
    permissions.includes(PERMISSIONS.ADMIN_ACCESS) ||
    permissions.includes(PERMISSIONS.ALL) ||
    [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.PAYMENT_VIEW,
      PERMISSIONS.REPORT_EXPENSES_VIEW,
    ].every((permission) => permissions.includes(permission));
}

export function staffRoleCapabilities(
  code: string,
  permissions: readonly string[],
) {
  const management = isStaffManagement([code], permissions);
  return {
    management,
    // Built-in managers retain administrative oversight permissions; those
    // permissions do not make the built-in role an operational assignment.
    operational: operationalRoles.has(code) ||
      (!managementRoles.has(code) && permissions.some((permission) => operationalPermissions.has(permission))),
  };
}

export function assertSeparatedStaffRoles(
  roles: readonly { code: string; permissions?: readonly { permission: { code: string } }[] }[],
): void {
  const capabilities = roles.map((role) => staffRoleCapabilities(
    role.code, role.permissions?.map(({ permission }) => permission.code) ?? [],
  ));
  if (capabilities.some((role) => role.management) && capabilities.some((role) => role.operational)) {
    throw new BadRequestException(STAFF_ROLE_CONFLICT);
  }
}
