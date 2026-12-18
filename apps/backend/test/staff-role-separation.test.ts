import assert from "node:assert/strict";
import test from "node:test";
import {
  assertSeparatedStaffRoles,
  staffRoleCapabilities,
} from "../src/common/auth/staff-role-separation";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { ShiftsService } from "../src/modules/shifts/shifts.service";

const role = (code: string, ...permissions: string[]) => ({
  code,
  permissions: permissions.map((code) => ({ permission: { code } })),
});

test("management and operational assignments cannot be combined, in either order", () => {
  for (const manager of ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"]) {
    for (const operator of ["CASHIER", "KITCHEN", "COURIER", "WAITER"]) {
      for (const codes of [[manager, operator], [operator, manager]]) {
        assert.throws(() => assertSeparatedStaffRoles(codes.map((code) => role(code))), /bitta xodimga/);
      }
    }
  }
  assert.doesNotThrow(() => assertSeparatedStaffRoles([role("CASHIER"), role("COURIER")]));
  assert.doesNotThrow(() => assertSeparatedStaffRoles([role("ADMIN"), role("ACCOUNTANT")]));
  assert.deepEqual(staffRoleCapabilities("BRANCH_MANAGER", ["ADMIN_ACCESS", "SHIFT_OPEN"]), {
    management: true, operational: false,
  });
});

test("custom roles are classified by permissions, not label or global scope", () => {
  const finance = role("CUSTOM_FINANCE", "DASHBOARD_VIEW", "PAYMENT_VIEW", "REPORT_EXPENSES_VIEW");
  assert.throws(() => assertSeparatedStaffRoles([finance, role("COURIER")]), /bitta xodimga/);
  assert.throws(() => assertSeparatedStaffRoles([role("CUSTOM_COMBINED", "ADMIN_ACCESS", "SHIFT_OPEN")]), /bitta xodimga/);
  assert.doesNotThrow(() => assertSeparatedStaffRoles([
    role("CUSTOM_DISPATCH", "ADMIN_ACCESS", "COURIER_MANAGE", "COURIER_DELIVERY_UPDATE"),
  ]));
});

test("both cashier and courier routes reject management self-opening before any writes", async () => {
  const shifts = new ShiftsService({} as never);
  const actor: AuthenticatedUser = {
    id: "actor", employeeId: "employee", branchId: "branch",
    roles: [], permissions: ["SHIFT_OPEN"],
  };
  for (const manager of ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"]) {
    const mixed = { ...actor, roles: [manager, "CASHIER", "COURIER"] };
    await assert.rejects(shifts.openShift({ openingBalance: 0 }, mixed), /ishchi smenasini/);
    await assert.rejects(shifts.openCourierShift({ openingBalance: 0 }, mixed), /ishchi smenasini/);
  }
  const customAdmin = { ...actor, roles: ["CUSTOM_CONTROL"], permissions: ["ADMIN_ACCESS", "SHIFT_OPEN"] };
  await assert.rejects(shifts.openShift({ openingBalance: 0 }, customAdmin), /ishchi smenasini/);
});

test("a delegated shift cannot be opened on a management account", async () => {
  const shifts = new ShiftsService({
    branch: {
      findUnique: async () => ({ tenantId: "tenant" }),
      findFirst: async () => ({ id: "branch" }),
    },
    employee: { findFirst: async () => ({ id: "target" }) },
    tenantMembership: {
      findFirst: async () => ({ roles: [{ role: role("ACCOUNTANT") }] }),
    },
  } as never);
  await assert.rejects(shifts.openShift({ employeeId: "target", openingBalance: 0 }, {
    id: "actor", employeeId: "employee", branchId: "branch",
    roles: ["BRANCH_MANAGER"], permissions: ["SHIFT_OPEN", "SHIFT_VIEW_BRANCH"],
  }), /ishchi smenasini/);
});
