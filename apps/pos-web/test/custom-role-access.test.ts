import assert from "node:assert/strict";
import test from "node:test";
import {
  canAccessStaffWorkspace,
  getAccessiblePanels,
  getPrimaryRedirect,
  type AuthUser,
} from "../lib/auth";
import { checkRouteAccess } from "../lib/route-access";
import { resolveAdminNav } from "../lib/admin-nav";
import { toCsv } from "../lib/csv";

const customUser = (permissions: string[]): AuthUser => ({
  id: "custom-user",
  roles: ["FLOOR_COORDINATOR"],
  permissions,
});

test("maxsus rol ochilmaydigan admin sahifasiga yo'naltirilmaydi", () => {
  const user = { ...customUser(["ADMIN_ACCESS", "TABLE_VIEW"]), branchId: "branch", employeeId: "employee" };

  assert.equal(getPrimaryRedirect(user), "/waiter");
  assert.equal(checkRouteAccess(user, "/admin/branches"), "denied");

  const branchUser = customUser([
    "ADMIN_ACCESS",
    "TABLE_VIEW",
    "BRANCH_VIEW",
  ]);
  assert.equal(getPrimaryRedirect(branchUser), "/admin/branches");
  assert.equal(checkRouteAccess(branchUser, "/admin/branches"), "allowed");
  assert.equal(
    getAccessiblePanels(branchUser).some(
      (panel) => panel.href === "/admin/dashboard",
    ),
    true,
  );
});

test("maxsus operatsion rol nomiga emas permissioniga ko'ra panel oladi", () => {
  const user = { ...customUser(["KITCHEN_VIEW"]), branchId: "branch", employeeId: "employee" };

  assert.equal(getPrimaryRedirect(user), "/kitchen");
  assert.deepEqual(
    getAccessiblePanels(user).map((panel) => panel.href),
    ["/kitchen"],
  );
});

test("ADMIN_ACCESS bo'lmasa admin route yopiq qoladi", () => {
  const user = customUser(["BRANCH_VIEW"]);

  assert.equal(checkRouteAccess(user, "/admin/branches"), "denied");
});

test("bitta maxsus hisobot permissioni hisobot route'ini ochadi", () => {
  const user = customUser(["ADMIN_ACCESS", "REPORT_PRODUCTS_VIEW"]);

  assert.equal(getPrimaryRedirect(user), "/admin/reports");
  assert.equal(checkRouteAccess(user, "/admin/reports"), "allowed");
  assert.ok(
    resolveAdminNav(user).some((group) =>
      group.items.some((item) => item.href === "/admin/reports"),
    ),
  );
});

test("custom admin role permissioni berilgan bo'limni sidebar'da ko'rsatadi", () => {
  const user = customUser(["ADMIN_ACCESS", "HOMEPAGE_MANAGE"]);

  assert.equal(getPrimaryRedirect(user), "/admin/homepage");
  assert.equal(checkRouteAccess(user, "/admin/homepage"), "allowed");
  assert.ok(
    resolveAdminNav(user).some((group) =>
      group.items.some((item) => item.href === "/admin/homepage"),
    ),
  );
});

test("Telegram dead-letter sahifasi alohida permission bilan himoyalanadi", () => {
  const withoutPermission = customUser(["ADMIN_ACCESS"]);
  assert.equal(checkRouteAccess(withoutPermission, "/admin/notifications"), "denied");
  const notificationManager = customUser(["ADMIN_ACCESS", "NOTIFICATION_MANAGE"]);
  assert.equal(checkRouteAccess(notificationManager, "/admin/notifications"), "allowed");
  assert.ok(resolveAdminNav(notificationManager).some((group) => group.items.some((item) => item.href === "/admin/notifications")));
});

test("Televizorlar alohida qurilma sahifasi va DEVICE_VIEW bilan ochiladi", () => {
  const path = "/admin/tv-devices";
  const viewer = customUser(["ADMIN_ACCESS", "DEVICE_VIEW"]);
  const other = customUser(["ADMIN_ACCESS"]);
  assert.equal(checkRouteAccess(viewer, path), "allowed");
  assert.equal(checkRouteAccess(other, path), "denied");
  const equipment = resolveAdminNav(viewer).find((group) => group.id === "equipment");
  assert.deepEqual(equipment?.items.map((item) => item.href), ["/admin/devices", path]);
  assert.ok(!resolveAdminNav(other).some((group) => group.items.some((item) => item.href === path)));
});

test("CSV qiymatlari vergul, qo'shtirnoq va yangi qatordan himoyalanadi", () => {
  assert.equal(
    toCsv(["Nomi", "Izoh"], [["Lavash, katta", 'U "maxsus"\nissiq']]),
    '"Nomi","Izoh"\r\n"Lavash, katta","U ""maxsus""\nissiq"',
  );
});

test("o‘chirilgan restoran modullari sidebar'dan yashiriladi", () => {
  const user: AuthUser = {
    ...customUser(["ADMIN_ACCESS", "ONLINE_ORDER_VIEW", "KITCHEN_VIEW", "INVENTORY_VIEW"]),
    tenantFeatures: ["INVENTORY"],
  };
  const nav = resolveAdminNav(user).flatMap((group) => group.items);
  assert.equal(nav.some((item) => item.href === "/admin/online-orders"), false);
  assert.equal(nav.some((item) => item.href === "/admin/kitchen-monitor"), false);
  assert.equal(nav.some((item) => item.href === "/admin/inventory"), true);
});

test("global owner without employee branch sees only admin and accounting", () => {
  const owner: AuthUser = { id: "owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true };
  assert.equal(getPrimaryRedirect(owner), "/admin/dashboard");
  assert.deepEqual(getAccessiblePanels(owner).map(({ href }) => href), ["/admin/dashboard", "/accounting"]);
  for (const path of ["/shift", "/pos", "/pos/history?shiftId=x", "/pos/payment", "/pos/shifts", "/pos/receipt/abc", "/kitchen", "/kitchen/history", "/waiter", "/courier"]) {
    assert.equal(canAccessStaffWorkspace(owner, path), false, path);
  }
  assert.equal(checkRouteAccess(owner, "/admin/dashboard"), "allowed");
  assert.equal(checkRouteAccess(owner, "/accounting"), "allowed");
  assert.equal(checkRouteAccess(owner, "/admin/kitchen-monitor"), "allowed");
});

test("operational routing requires the actual branch employee and existing permission", () => {
  const cashier: AuthUser = {
    id: "cashier", roles: ["CASHIER"], permissions: ["POS_USE", "SHIFT_VIEW_OWN", "PAYMENT_CREATE", "RECEIPT_VIEW"],
    branchId: "branch", employeeId: "employee",
  };
  assert.equal(getPrimaryRedirect(cashier), "/shift");
  for (const path of ["/shift", "/pos", "/pos/shifts", "/pos/history", "/pos/payment", "/pos/receipt/abc"]) {
    assert.equal(canAccessStaffWorkspace(cashier, path), true, path);
  }
  for (const path of ["/kitchen", "/waiter", "/courier", "/pos/unknown"]) {
    assert.equal(canAccessStaffWorkspace(cashier, path), false, path);
  }
  const withoutBranch = { ...cashier };
  delete withoutBranch.branchId;
  const withoutEmployee = { ...cashier };
  delete withoutEmployee.employeeId;
  for (const unassigned of [withoutBranch, withoutEmployee, { ...cashier, branchId: " " }]) {
    assert.equal(getPrimaryRedirect(unassigned), "/access-denied");
    assert.equal(canAccessStaffWorkspace(unassigned, "/pos"), false);
  }
  const kitchen: AuthUser = { ...cashier, roles: ["KITCHEN"], permissions: ["KITCHEN_VIEW"] };
  assert.equal(getPrimaryRedirect(kitchen), "/kitchen");
  assert.equal(canAccessStaffWorkspace(kitchen, "/kitchen/history/"), true);
  const courier: AuthUser = { ...cashier, roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW"] };
  assert.equal(getPrimaryRedirect(courier), "/courier");
  assert.equal(canAccessStaffWorkspace(courier, "/courier"), true);
  assert.equal(canAccessStaffWorkspace(courier, "/shift"), false);
});
