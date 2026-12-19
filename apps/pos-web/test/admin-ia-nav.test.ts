import assert from "node:assert/strict";
import test from "node:test";
import { adminNavGroups, findAdminNavGroup, findAdminNavItem, resolveAdminNav } from "../lib/admin-nav";
import { adminNavPinKey, resolveAdminNavPins } from "../lib/admin-nav-pins";
import type { AuthUser } from "../lib/auth";

const owner: AuthUser = { id: "owner", tenantId: "t1", membershipId: "m1", roles: ["SUPER_ADMIN"], permissions: ["*"] };
const scoped = (permissions: string[]): AuthUser => ({ id: "staff", tenantId: "t1", roles: ["CUSTOM"], permissions });

test("nine admin navigation groups preserve canonical destinations and detail activation", () => {
  const groups = resolveAdminNav(owner);
  assert.deepEqual(groups.map(({ label }) => label), ["Bosh sahifa", "Buyurtmalar", "Menyu va aksiyalar", "Mijozlar va Telegram", "Moliya", "Ombor", "Filiallar va qurilmalar", "Jamoa", "Tizim"]);
  assert.deepEqual(groups[0]?.items.map(({ href }) => href), ["/admin/dashboard"]);
  for (const [path, group] of [
    ["/admin/devices", "branches"], ["/admin/tv-devices", "branches"],
    ["/admin/printers", "branches"], ["/admin/print-settings", "branches"],
    ["/admin/roles", "people"], ["/admin/shifts/history", "cash"],
    ["/admin/notifications", "customers-channels"],
    ["/admin/telegram/campaigns", "customers-channels"],
  ] as const) assert.equal(findAdminNavGroup(path)?.id, group);
  assert.equal(findAdminNavItem("/admin/shifts/history")?.href, "/admin/shifts");
  const destinations = adminNavGroups.flatMap(({ items }) => items.map(({ href }) => href));
  assert.equal(new Set(destinations).size, destinations.length);
});

test("new grouping does not grant missing permission or cross workspace", () => {
  const user = { ...scoped(["ADMIN_ACCESS", "ROLE_VIEW", "HOMEPAGE_MANAGE", "INVENTORY_VIEW", "CUSTOMER_VIEW"]), tenantFeatures: [] };
  assert.deepEqual(resolveAdminNav(user).flatMap(({ items }) => items.map(({ href }) => href)), ["/admin/telegram/campaigns", "/admin/roles"]);
  assert.deepEqual(resolveAdminNav(scoped(["ROLE_VIEW"])), []);
  const accountant: AuthUser = { id: "a", roles: ["ACCOUNTANT"], permissions: ["DASHBOARD_VIEW"] };
  assert.deepEqual(resolveAdminNav(accountant).flatMap(({ items }) => items.map(({ href }) => href)), ["/accounting"]);
});

test("pinned routes are viewable, bounded, deduplicated and scoped to tenant and membership", () => {
  assert.notEqual(adminNavPinKey(owner), adminNavPinKey({ ...owner, tenantId: "t2" }));
  assert.notEqual(adminNavPinKey(owner), adminNavPinKey({ ...owner, membershipId: "m2" }));
  assert.equal(adminNavPinKey({ id: owner.id, roles: owner.roles, permissions: owner.permissions }), null);
  const saved = JSON.stringify(["https://outside.invalid", "/admin/dashboard", "/admin/shifts/history?shiftId=abc", "/admin/orders", "/admin/orders", "/admin/roles", "/admin/shifts", "/admin/audit", "/admin/branches"]);
  assert.deepEqual(resolveAdminNavPins(saved, resolveAdminNav(owner)).map(({ href }) => href), ["/admin/orders", "/admin/roles", "/admin/shifts", "/admin/audit"]);
  assert.deepEqual(resolveAdminNavPins(saved, resolveAdminNav(scoped(["ADMIN_ACCESS", "ROLE_VIEW"]))).map(({ href }) => href), ["/admin/roles"]);
  assert.deepEqual(resolveAdminNavPins("{invalid", resolveAdminNav(owner)), []);
});
