/* global document, innerWidth, localStorage */
// Local UI fixtures only. Optional MAZ_ADMIN_BASELINE_URL runs the same measurements on the old build.
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

const current = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3162");
const baseline = process.env.MAZ_ADMIN_BASELINE_URL ? new URL(process.env.MAZ_ADMIN_BASELINE_URL) : null;
for (const url of [current, baseline].filter(Boolean)) assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));

const branch = { id: "fixture-branch", name: "Sinov filiali", code: "DEMO", isActive: true, acceptsOrders: true };
const devices = Array.from({ length: 6 }, (_, index) => ({
  id: `fixture-device-${index}`, name: `Sinov qurilma ${index + 1}`, type: index % 2 ? "KITCHEN_DISPLAY" : "POS_TERMINAL",
  branch, isActive: index % 2 === 0, enrolledAt: "2026-12-06T08:00:00Z",
  lastSeenAt: "2026-12-06T08:45:00Z", softwareVersion: "9.8.7-sinov",
}));
const summary = { todayRevenue: 1420000, todayOrdersCount: 47, averageOrderValue: 30213, activeShifts: 2 };
const report = {
  period: { from: "2026-12-06", to: "2026-12-06" }, revenue: 1420000, orderCount: 47, averageOrderValue: 30213,
  cancelledOrders: 2, timeSeries: { grain: "day", data: [] }, branchBreakdown: [], paymentBreakdown: [],
  shiftBreakdown: [], topProducts: [{ productId: "fixture-product", productName: "Sinov lavashi", quantity: 12, amount: 312000 }],
};
const artifactDir = process.env.MAZ_ADMIN_ARTIFACT_DIR;

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

async function measure(url, width, expectedCompact) {
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  try {
    await context.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "fixture-owner", isGlobalScope: true, roles: ["SUPER_ADMIN"], permissions: ["*"] },
        tokens: { accessToken: "density-fixtures", tokenType: "Bearer" },
      }));
    });
    const writes = [];
    await context.route("**/api/v1/**", (route) => {
      const { pathname } = new URL(route.request().url());
      if (route.request().method() !== "GET" && pathname.startsWith("/api/v1/devices") && !pathname.endsWith("/heartbeat")) writes.push(pathname);
      const data = pathname.endsWith("/dashboard/summary") ? summary
        : pathname.endsWith("/reports/sales") ? report
          : pathname.endsWith("/branches") ? [branch]
            : pathname.endsWith("/devices") ? devices : [];
      return route.fulfill({ json: { success: true, data } });
    });
    const page = await context.newPage();
    await page.goto(new URL("/admin/dashboard", url).href);
    const metrics = page.getByRole("region", { name: "Asosiy ko‘rsatkichlar" });
    await metrics.getByText("Ochiq buyurtmalar", { exact: true }).waitFor({ timeout: 60_000 });
    const metricRect = await metrics.boundingBox();
    const firstMetrics = await metrics.locator(":scope > *").evaluateAll((nodes) =>
      nodes.map((node) => ({ x: node.getBoundingClientRect().x, y: node.getBoundingClientRect().y })));
    assert.ok(metricRect && metricRect.y + metricRect.height < 640, "Dashboard key figures are visible without scrolling");
    if (width < 768) {
      assert.equal(firstMetrics[0].y, firstMetrics[1].y, "The first two KPIs share a row");
      assert.equal(firstMetrics[2].y, firstMetrics[3].y, "The next two KPIs share a row");
      assert.notEqual(firstMetrics[0].x, firstMetrics[1].x);
    }
    if (expectedCompact && artifactDir && width === 390) {
      await page.screenshot({ path: join(artifactDir, "Mazetto-dashboard-ixcham-390.png"), animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    }

    await page.goto(new URL("/admin/devices", url).href);
    const device = page.getByText(devices[0].name, { exact: true }).filter({ visible: true });
    await device.waitFor({ timeout: 60_000 });
    const row = device.locator(width < 768 ? "xpath=ancestor::li[1]" : "xpath=ancestor::tr[1]");
    const rowBox = await row.boundingBox();
    assert.ok(rowBox);
    const maxWidth = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      main: document.querySelector("main")?.scrollWidth ?? 0,
      width: innerWidth,
    }));
    assert.ok(maxWidth.document <= maxWidth.width + 1 && maxWidth.main <= maxWidth.width + 1, JSON.stringify(maxWidth));
    if (expectedCompact && artifactDir && width === 390) {
      await page.screenshot({ path: join(artifactDir, "Mazetto-qurilmalar-ixcham-390.png"), animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    }
    if (width < 768 && expectedCompact) {
      const role = row.getByRole("button", { name: "Tafsilot", exact: true });
      const edit = row.getByRole("link", { name: `${devices[0].name} tahrirlash` });
      const select = row.getByRole("checkbox");
      assert.equal(await role.getAttribute("aria-expanded"), "false");
      assert.equal(await row.getByText(devices[0].softwareVersion, { exact: true }).count(), 0);
      for (const control of [role, edit]) {
        const rect = await control.boundingBox();
        assert.ok(rect && rect.height >= 44 && rect.width >= 44, "Row touch targets retain 44×44px");
      }
      await select.check();
      assert.equal(await select.isChecked(), true);
      await select.uncheck();
      await role.press("Enter");
      await row.getByText(devices[0].softwareVersion, { exact: true }).waitFor();
      await row.getByText("Oxirgi ulanish", { exact: true }).waitFor();
      const close = row.getByRole("button", { name: "Yig‘ish", exact: true });
      assert.equal(await close.getAttribute("aria-expanded"), "true");
      assert.equal(await close.evaluate((element) => element === document.activeElement), true);
      if (artifactDir && width === 390) {
        await page.screenshot({ path: join(artifactDir, "Mazetto-qurilmalar-tafsilot-390.png"), animations: "disabled", style: "nextjs-portal { display: none !important; }" });
      }
      await close.press("Enter");
      await row.getByText(devices[0].softwareVersion, { exact: true }).waitFor({ state: "hidden" });
    }
    if (width >= 768) {
      assert.equal(await row.getByText(devices[0].softwareVersion, { exact: true }).count(), 1);
    }
    assert.deepEqual(writes, []);
    const screens = await page.evaluate(() => document.documentElement.scrollHeight);
    return { kpiTop: Math.round(metricRect.y), kpiBottom: Math.round(metricRect.y + metricRect.height),
      firstRowTop: Math.round(rowBox.y), rowHeight: Math.round(rowBox.height), devicesPageHeight: screens };
  } finally {
    await context.close();
  }
}

try {
  for (const width of [360, 390, 1440]) {
    const before = baseline ? await measure(baseline, width, false) : null;
    const after = await measure(current, width, true);
    if (before) {
      assert.ok(after.rowHeight <= before.rowHeight, "A dense row must not exceed its predecessor");
      assert.ok(after.firstRowTop <= before.firstRowTop, "The first row must not be pushed down");
    }
    console.log(JSON.stringify({ width, before, after }));
  }
} finally {
  await browser.close();
}
