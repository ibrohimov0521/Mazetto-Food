import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { DashboardService } from "../src/modules/dashboard/dashboard.service";

const actor = {
  id: "qa", tenantId: "tenant-a", membershipId: "membership-a", branchId: "branch-a",
  roles: ["BRANCH_MANAGER"], isGlobalScope: false,
  permissions: ["DASHBOARD_VIEW", "ADMIN_ACCESS", "ORDER_VIEW", "RECEIPT_VIEW", "INVENTORY_VIEW", "SHIFT_VIEW_BRANCH", "COURIER_MANAGE"],
} satisfies AuthenticatedUser;

function fixture({ enableFeatures = true, failOrders = false } = {}) {
  const calls = new Map<string, unknown>();
  const count = (name: string, value: number) => async ({ where }: { where: unknown }) => {
    calls.set(name, where);
    if (name === "orders" && failOrders) throw new Error("temporary database failure");
    return value;
  };
  const service = new DashboardService({
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }), findMany: async () => [{ id: "tenant-a" }] },
    branch: { findFirst: async ({ where }: { where: { id: string; tenantId: string } }) => where.id === "branch-a" && where.tenantId === "tenant-a" ? { id: "branch-a" } : null },
    tenantFeature: { findUnique: async () => ({ isEnabled: enableFeatures }) },
    order: { count: count("orders", 523) },
    printJob: { count: count("prints", 2) },
    shift: { count: count("shifts", 0) },
    employee: { count: count("employees", 3) },
    $queryRaw: async (strings: TemplateStringsArray, tenantId: string, branchCondition: Prisma.Sql) => {
      calls.set("inventory", { strings: strings.join(" "), tenantId, branchCondition });
      return [{ count: 9n }];
    },
  } as never);
  return { service, calls };
}

test("dashboard returns only scoped aggregates, including an accurate zero and >400 orders", async () => {
  const { service, calls } = fixture();
  const result = await service.getOperations(actor);
  assert.deepEqual(result.counts, { openOrders: 523, failedPrints: 2, lowStock: 9, cashDifferences: 0, activeCouriers: 3 });
  assert.deepEqual(Object.keys(result), ["counts"]);
  for (const name of ["orders", "prints", "shifts", "employees"]) {
    assert.deepEqual((calls.get(name) as { branch: object }).branch, { tenantId: "tenant-a", id: "branch-a" });
  }
  const employees = calls.get("employees") as { servedOrders: { some: object } };
  assert.deepEqual(employees.servedOrders.some, { branch: { tenantId: "tenant-a", id: "branch-a" }, type: "DELIVERY", status: { notIn: ["COMPLETED", "CANCELLED"] } });
  const inventory = calls.get("inventory") as { strings: string; tenantId: string; branchCondition: Prisma.Sql };
  assert.match(inventory.strings, /SELECT COUNT\(\*\)/);
  assert.equal(inventory.tenantId, "tenant-a");
  assert.deepEqual(inventory.branchCondition.values, ["branch-a"]);
  await assert.rejects(service.getOperations(actor, "foreign-branch"), /Boshqa filialga kirish huquqi yo'q/);
});

test("dashboard skips unauthorized metrics and preserves unknown states", async () => {
  const { service, calls } = fixture({ enableFeatures: false, failOrders: true });
  const result = await service.getOperations({
    ...actor, permissions: ["ADMIN_ACCESS", "DASHBOARD_VIEW", "ORDER_VIEW", "INVENTORY_VIEW", "COURIER_MANAGE"],
  });
  assert.deepEqual(result.counts, { openOrders: null, lowStock: null, activeCouriers: null });
  assert.deepEqual([...calls.keys()], ["orders"]);
  await assert.rejects(service.getOperations({ ...actor, permissions: ["DASHBOARD_VIEW", "ORDER_VIEW"] }), /Missing required permission/);
  const noOperationalPermissions = await service.getOperations({ ...actor, permissions: ["DASHBOARD_VIEW", "ADMIN_ACCESS"] });
  assert.deepEqual(noOperationalPermissions, { counts: {} });
  const global = { ...actor, isGlobalScope: true, branchId: undefined };
  await assert.rejects(service.getOperations(global, "foreign-branch"), /Branch not found/);
});
