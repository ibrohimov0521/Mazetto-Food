/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3477");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const roles = ["ADMIN", "ACCOUNTANT", "BRANCH_MANAGER", "CASHIER", "KITCHEN", "COURIER"].map((code) => ({
  id: code, code, name: code, isBranchScoped: code !== "ACCOUNTANT",
}));
roles.push({
  id: "custom", code: "CUSTOM_FINANCE", name: "Maxsus moliya", isBranchScoped: false,
  staffCapabilities: { management: true, operational: false },
});
const branch = { id: "branch", code: "QA", name: "QA filial", isActive: true };
const legacy = {
  id: "legacy", email: "legacy@example.test", displayName: "QA mixed", isActive: true,
  employee: { id: "qa-employee", branchId: branch.id, employeeCode: "QA", status: "ACTIVE" },
  roles: roles.filter(({ code }) => ["ADMIN", "CASHIER"].includes(code)),
};

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 }, isMobile: width < 500, hasTouch: width < 500,
    });
    try {
      const writes = [];
      await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa-super", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
        tokens: { accessToken: "qa-token", tokenType: "Bearer" },
      })));
      await context.route("**/api/v1/**", (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
        if (request.method() !== "GET") {
          if (path === "/devices/heartbeat") return route.fulfill({ json: { success: true, data: null } });
          writes.push(path);
          return route.fulfill({ status: 405, json: { success: false } });
        }
        const data = path === "/roles" ? roles : path === "/branches" ? [branch]
          : path === "/staff/legacy" ? legacy : path === "/staff" ? [legacy] : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
      await page.goto(new URL("/admin/staff/new", base).href, { waitUntil: "domcontentloaded" });
      for (const manager of ["Administrator", "Buxgalter", "Filial menejeri", "CUSTOM_FINANCE"]) {
        await checkbox(manager).check({ timeout: 45000 });
        for (const worker of ["Kassir", "Oshxona", "Kuryer"]) {
          await checkbox(worker).waitFor({ state: "detached" });
        }
        await checkbox(manager).uncheck();
        await checkbox("Kassir").waitFor();
      }
      await checkbox("Kassir").check();
      await checkbox("Kuryer").check();
      await checkbox("Administrator").waitFor({ state: "detached" });
      await checkbox("Buxgalter").waitFor({ state: "detached" });
      await page.goto(new URL("/admin/staff/legacy", base).href, { waitUntil: "domcontentloaded" });
      await checkbox("Administrator").waitFor();
      assert.ok(await checkbox("Administrator").isChecked());
      assert.ok(await checkbox("Kassir").isChecked());
      await checkbox("Kuryer").waitFor({ state: "detached" });
      await checkbox("Administrator").click();
      await checkbox("Kuryer").waitFor();
      assert.deepEqual(writes, []);
      console.log(`${width}px: separated new roles, restored options after removal; legacy selections preserved until edited.`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
