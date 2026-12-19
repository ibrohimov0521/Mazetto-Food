import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL || "http://127.0.0.1:39877");
assert.equal(base.hostname, "127.0.0.1", "Only isolated browser fixtures");
const browser = await chromium.launch();
const fullPermissions = ["ADMIN_ACCESS", "DASHBOARD_VIEW", "BRANCH_VIEW", "ORDER_VIEW", "RECEIPT_VIEW", "INVENTORY_VIEW", "SHIFT_VIEW_BRANCH", "COURIER_MANAGE"];
const scopedPermissions = ["ADMIN_ACCESS", "DASHBOARD_VIEW", "RECEIPT_VIEW"];
const widths = process.env.QA_WIDTH ? [Number(process.env.QA_WIDTH)] : [320, 390, 430, 768, 1440];

async function run(width, permissions, restricted) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: "block" });
  const requests = [];
  await ctx.addInitScript(({ permissions, restricted }) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: {
        id: "qa", tenantId: "tenant-a", membershipId: "membership-a", isGlobalScope: !restricted,
        roles: ["CUSTOM_QA_ADMIN"], permissions, tenantFeatures: ["INVENTORY", "DELIVERY"],
        ...(restricted ? { branchId: "branch-a" } : {}),
      },
      tokens: { accessToken: "fixture", tokenType: "Bearer" },
    }));
  }, { permissions, restricted });
  await ctx.route("**/api/v1/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const endpoint = url.pathname.replace(/^\/api\/v1\//, "");
    if (req.method() !== "GET" && endpoint !== "devices/heartbeat") return route.abort();
    requests.push({ endpoint, branch: url.searchParams.get("branchId") });
    let data = [];
    if (endpoint === "dashboard/summary") data = { todayRevenue: "0", todayOrdersCount: 0, activeShifts: 1, averageOrderValue: "0", branchId: url.searchParams.get("branchId") };
    if (endpoint === "branches") data = [{ id: "branch-b", code: "BR", name: "Sinov filiali" }];
    if (endpoint === "dashboard/operations") {
      const branch = url.searchParams.get("branchId");
      data = { counts: restricted ? { failedPrints: 0 } : { openOrders: branch ? 7 : 523, failedPrints: 2, lowStock: null, cashDifferences: 0, activeCouriers: 3 } };
    }
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await ctx.newPage();
  try {
    await page.goto(new URL("/admin/dashboard", base).href, { waitUntil: "domcontentloaded", timeout: 90_000 });
    const region = page.getByRole("region", { name: "Tezkor nazorat", exact: true });
    await region.waitFor();
    const prints = region.getByRole("link", { name: /Chop xatolari/ });
    await prints.getByText(restricted ? "0 ta" : "2 ta", { exact: true }).waitFor();
    assert.match(await prints.getAttribute("href"), /\/admin\/receipts#admin-print-queue$/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (restricted) {
      assert.equal(await region.getByRole("link").count(), 1);
      assert.equal(await page.locator("#dashboard-branch").count(), 0, "Branch-scoped admin cannot select another branch");
      for (const endpoint of ["orders", "receipts", "inventory/stock", "customers/couriers"]) assert.ok(!requests.some((request) => request.endpoint === endpoint));
    } else {
      assert.equal(await region.getByRole("link").count(), 5);
      await region.getByRole("link", { name: /Ochiq buyurtmalar/ }).getByText("523 ta", { exact: true }).waitFor();
      assert.ok(await region.getByRole("link", { name: /Kam qolgan zaxira/ }).getByText("Ma’lumot mavjud emas", { exact: true }).isVisible());
      assert.equal(requests.filter((request) => request.endpoint === "orders").length, 0, "Admin reads only count aggregates");
      await page.getByLabel("Filial", { exact: true }).click();
      await page.getByRole("option", { name: "Sinov filiali" }).click();
      await region.getByRole("link", { name: /Ochiq buyurtmalar/ }).getByText("7 ta", { exact: true }).waitFor();
      assert.ok(requests.some((request) => request.endpoint === "dashboard/operations" && request.branch === "branch-b"));
      assert.match(await region.getByRole("link", { name: /Ochiq buyurtmalar/ }).getAttribute("href"), /branchId=branch-b/);
    }
    console.log("Phase 7 operations dashboard", width, restricted ? "restricted" : "full", "passed");
  } finally {
    await ctx.close();
  }
}

try {
  for (const width of widths) await run(width, fullPermissions, false);
  await run(390, scopedPermissions, true);
} finally {
  await browser.close();
}
