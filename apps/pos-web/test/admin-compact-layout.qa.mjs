/* global document, innerHeight, innerWidth, localStorage */
// Run against a local POS-web instance. This QA intercepts API calls using fixtures.
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3447");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

const branch = { id: "demo-branch", name: "Sinov filiali", code: "DEMO", isActive: true, acceptsOrders: true };
const orders = Array.from({ length: 5 }, (_, index) => ({
  id: `qa-compact-${index}`, orderNumber: `QA-${1048 + index}`, displayOrderNumber: `#${1048 + index}`,
  source: index % 2 ? "POS" : "WEB", type: index % 2 ? "TAKEAWAY" : "DELIVERY",
  status: index % 2 ? "READY" : "PREPARING", paymentStatus: index % 2 ? "PAID" : "PENDING",
  orderState: "ACCEPTED", version: 2, subtotal: "86000", discountTotal: "0",
  deliveryFeeTotal: "0", total: String(86_000 + index * 8_000), createdAt: "2026-12-06T08:30:00Z",
  branch, items: [], payments: [], receipts: [],
}));
const summary = { todayRevenue: 1420000, todayOrdersCount: 47, averageOrderValue: 30213, activeShifts: 2 };
const report = {
  period: { from: "2026-12-06", to: "2026-12-06" },
  revenue: 1420000, orderCount: 47, averageOrderValue: 30213, cancelledOrders: 2,
  timeSeries: { grain: "day", data: [] }, branchBreakdown: [], paymentBreakdown: [],
  shiftBreakdown: [], topProducts: [{ productId: "test", productName: "Sinov lavashi", quantity: 12, amount: 312000 }],
};

function readWidth(page) {
  return page.evaluate(() => ({ bounds: document.documentElement.scrollWidth, viewport: innerWidth, height: innerHeight }));
}

try {
  for (const width of [360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    try {
      await context.addInitScript(() => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: { id: "demo-owner", isGlobalScope: true, roles: ["SUPER_ADMIN"], permissions: ["*"] },
          tokens: { accessToken: "demo-session", tokenType: "Bearer" },
        }));
      });
      const queries = [];
      await context.route("**/api/v1/**", (route) => {
        const { origin, pathname, searchParams } = new URL(route.request().url());
        if (origin !== base.origin || route.request().method() !== "GET") return route.abort();
        queries.push({ pathname, query: Object.fromEntries(searchParams) });
        let data = [];
        if (pathname.endsWith("/dashboard/summary")) data = summary;
        if (pathname.endsWith("/dashboard/operations")) data = { counts: { openOrders: searchParams.has("branchId") ? 4 : 20 } };
        if (pathname.endsWith("/reports/sales")) data = report;
        if (pathname.endsWith("/branches")) data = [branch];
        if (pathname.endsWith("/orders")) {
          data = searchParams.get("limit") === "100"
            ? searchParams.has("branchId") ? [orders[0]] : orders
            : searchParams.get("status") === "READY" ? orders.filter((order) => order.status === "READY") : orders;
        }
        return route.fulfill({ json: { success: true, data } });
      });

      const page = await context.newPage();
      await page.goto(new URL("/admin/dashboard", base).href, { waitUntil: "domcontentloaded" });
      const metrics = page.getByRole("region", { name: "Asosiy ko‘rsatkichlar" });
      await metrics.getByText("Tushum", { exact: true }).waitFor({ timeout: 30_000 });
      const operations = page.getByRole("region", { name: "Tezkor nazorat" });
      await operations.getByRole("link", { name: /Ochiq buyurtmalar/ }).getByText("20 ta", { exact: true }).waitFor();
      const dashboardWidth = await readWidth(page);
      assert.ok(dashboardWidth.bounds <= width + 1, `dashboard overflows at ${width}: ${JSON.stringify(dashboardWidth)}`);
      if (width === 360) {
        const metricsBox = await metrics.boundingBox();
        assert.ok(metricsBox && metricsBox.y + metricsBox.height <= 650, "All main metrics fit near top of mobile dashboard");
        const period = await page.getByRole("button", { name: "Bugun", exact: true }).boundingBox();
        assert.ok(period && period.height >= 44, "Period button is at least 44px tall");
        if (process.env.MAZ_ADMIN_ARTIFACT_DIR) {
          await page.screenshot({ path: join(process.env.MAZ_ADMIN_ARTIFACT_DIR, "Mazetto-admin-dashboard-360.png"), animations: "disabled" });
        }
      }
      await page.locator("#dashboard-branch[data-mz-aligned-select]").click();
      await page.getByRole("option", { name: branch.name, exact: true }).click();
      await operations.getByRole("link", { name: /Ochiq buyurtmalar/ }).getByText("4 ta", { exact: true }).waitFor();
      assert.ok(queries.some(({ pathname, query }) => pathname.endsWith("/dashboard/operations") && query.branchId === branch.id));
      assert.equal(queries.filter(({ pathname }) => pathname.endsWith("/orders")).length, 0);

      await page.goto(new URL("/admin/orders", base).href, { waitUntil: "domcontentloaded" });
      const first = page.getByRole("link", { name: "#1048", exact: true });
      await first.waitFor({ timeout: 30_000 });
      const rowSelection = first.locator("xpath=ancestor::*[self::li or self::tr][1]").getByRole("checkbox");
      await rowSelection.click();
      await page.getByText("1 ta buyurtma tanlandi", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Bazadan o.chirish/i }).count(), 0);
      assert.equal(await page.getByRole("combobox", { name: "Tanlangan buyurtmalar uchun ommaviy amal", exact: true }).isVisible(), true);
      await rowSelection.click();
      const orderWidth = await readWidth(page);
      assert.ok(orderWidth.bounds <= width + 1, `orders overflow at ${width}: ${JSON.stringify(orderWidth)}`);
      const filterSheet = page.getByRole("dialog", { name: "Buyurtma filtrlari" });
      const status = (width === 360 ? filterSheet : page).getByLabel("Holat", { exact: true });
      if (width === 360) {
        assert.equal(await status.isVisible(), false, "Advanced filters should be disclosed by default on phones");
        const refresh = await page.getByRole("button", { name: "Yangilash", exact: true }).boundingBox();
        assert.ok(refresh && refresh.height >= 44 && refresh.width >= 44, "Refresh target is at least 44px");
        const firstBox = await first.boundingBox();
        assert.ok(firstBox && firstBox.y + firstBox.height < 800 && firstBox.height >= 44, "First order is visible and easy to tap");
        if (process.env.MAZ_ADMIN_ARTIFACT_DIR) {
          await page.screenshot({ path: join(process.env.MAZ_ADMIN_ARTIFACT_DIR, "Mazetto-admin-orders-360.png"), animations: "disabled" });
        }
        await page.getByRole("button", { name: "Filtr", exact: true }).click();
        await filterSheet.waitFor();
        const frame = await filterSheet.boundingBox();
        assert.ok(frame && frame.width === width && Math.abs(frame.y + frame.height - 800) <= 1, "Mobile filters open at the bottom");
      }
      await status.click();
      await page.getByRole("option", { name: "Tayyor", exact: true }).click();
      if (width === 360) {
        await filterSheet.getByRole("button", { name: "Tayyor", exact: true }).click();
        await filterSheet.waitFor({ state: "hidden" });
      }
      await page.getByRole("link", { name: "#1049", exact: true }).waitFor();
      await first.waitFor({ state: "hidden" });
      await page.waitForURL((url) => url.searchParams.get("status") === "READY");
      if (width === 360) {
        const toggle = page.getByRole("button", { name: "Filtr (1)", exact: true });
        assert.equal(await toggle.evaluate(node => node === document.activeElement), true);
        await toggle.click();
        await status.waitFor();
        await page.keyboard.press("Escape");
        await filterSheet.waitFor({state:"hidden"});
        assert.equal(await status.isVisible(), false);
      }
      console.log(`Admin dashboard and order list compact layout verified at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
