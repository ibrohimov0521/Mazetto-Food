import assert from "node:assert/strict";
import test from "node:test";
import {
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
  const user = customUser(["ADMIN_ACCESS", "TABLE_VIEW"]);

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
  const user = customUser(["KITCHEN_VIEW"]);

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

test("buxgalter moliyaviy ruxsat bilan ochadi va umumiy admin huquqini olmaydi", () => {
  const user: AuthUser = {
    id: "accountant",
    roles: ["ACCOUNTANT"],
    permissions: ["PAYMENT_VIEW", "REPORT_EXPENSES_VIEW"],
  };
  assert.equal(checkRouteAccess(user, "/admin/payments"), "allowed");
  assert.equal(checkRouteAccess(user, "/admin/reports"), "allowed");
  assert.equal(checkRouteAccess(user, "/admin/receipts"), "denied");
  assert.equal(checkRouteAccess(user, "/admin/dashboard"), "denied");
  assert.equal(checkRouteAccess(customUser(["PAYMENT_VIEW"]), "/admin/payments"), "denied");
});

test("Telegram-only restaurants have the online queue and the customer directory", () => {
  const user: AuthUser = {
    ...customUser(["ADMIN_ACCESS", "ONLINE_ORDER_VIEW", "CUSTOMER_VIEW"]),
    tenantFeatures: ["TELEGRAM_ORDERS"],
  };
  const routes = resolveAdminNav(user).flatMap((group) =>
    group.items.map((item) => item.href),
  );
  assert.ok(routes.includes("/admin/online-orders"));
  assert.ok(routes.includes("/admin/customers"));
});
