import assert from "node:assert/strict";
import test from "node:test";
import { PERMISSIONS } from "../src/common/auth/permissions";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { ShiftsService } from "../src/modules/shifts/shifts.service";

const actor: AuthenticatedUser = {
  id: "admin-a", isGlobalScope: true, roles: ["ADMIN"],
  permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH],
};
const input = { branchId: "branch-a", shiftIds: ["shift-old"], archived: true };

function fixture(status = "CLOSED", inBranch = true, archivedAt: Date | null = null) {
  const writes: Record<string, unknown>[] = [];
  const tx = {
    shift: {
      findMany: async () => [{ id: "shift-old", status, adminArchivedAt: archivedAt }],
      updateMany: async (args: Record<string, unknown>) => { writes.push(args); return { count: 1 }; },
    },
    auditLog: { create: async (args: Record<string, unknown>) => { writes.push(args); } },
  };
  const service = new ShiftsService({
    restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] },
    branch: { findFirst: async () => inBranch ? { id: "branch-a" } : null },
    $transaction: async (fn: (arg: typeof tx) => unknown) => fn(tx),
  } as never);
  return { service, writes };
}

test("archives closed shift metadata and audit within branch and tenant guards", async () => {
  const { service, writes } = fixture();
  assert.deepEqual(await service.setClosedShiftsArchived(input, actor), { updatedCount: 1 });
  assert.deepEqual(writes[0]?.where, {
    branchId: "branch-a", branch: { tenantId: "tenant-a" }, id: { in: ["shift-old"] },
    status: "CLOSED", adminArchivedAt: null,
  });
  assert.deepEqual(Object.keys(writes[0]?.data as object).sort(), ["adminArchivedAt", "adminArchivedByUserId"]);
  assert.equal(writes.length, 2);
});
test("restores archived shift without touching financial columns", async () => {
  const { service, writes } = fixture("CLOSED", true, new Date());
  assert.deepEqual(await service.setClosedShiftsArchived({ ...input, archived: false }, actor), { updatedCount: 1 });
  assert.deepEqual(writes[0]?.data, { adminArchivedAt: null, adminArchivedByUserId: null });
});
test("rejects open shifts and other branches without writes", async () => {
  for (const { service, writes } of [fixture("OPEN"), fixture("CLOSED", false)]) {
    await assert.rejects(service.setClosedShiftsArchived(input, actor));
    assert.equal(writes.length, 0);
  }
});
