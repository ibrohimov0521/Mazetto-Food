/* global document, innerWidth, localStorage, window */
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:4921");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
const desktopState = {
  mode: "offline", cachedResponses: 3, pendingCommands: 2,
  sendingCommands: 0, conflictCommands: 0, deadLetterCommands: 0,
  pendingPrintJobs: 0, deadLetterPrintJobs: 1, lastOnlineAt: null,
};
const printJob = {
  id: "qa-print", documentType: "RECEIPT", state: "dead_letter",
  attempts: 1, createdAt: "2026-12-06T12:00:00.000Z", lastError: "Sinov printeri band.",
};
const fixtureHeaders = {
  "Access-Control-Allow-Origin": base.origin,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, x-mazetto-pos, x-mazetto-device",
};
const summary = { todayRevenue: 1420000, todayOrdersCount: 47, averageOrderValue: 30213, activeShifts: 2 };

try {
  for (const width of [960, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 820 },
      userAgent: "Mozilla/5.0 QA MAZETTO-Desktop/0.1.127",
    });
    try {
      await context.addInitScript(() => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: { id: "demo-owner", isGlobalScope: true, roles: ["SUPER_ADMIN"], permissions: ["*"] },
          tokens: { accessToken: "demo-session", tokenType: "Bearer" },
        }));
        window.mazettoDesktop = {
          updates: {
            getStatus: async () => ({ state: "idle" }),
            onStatus: (listener) => {
              window.addEventListener("qa-update-ready", listenerHandler);
              function listenerHandler() { listener({ state: "downloaded", version: "0.1.128" }); }
              return () => window.removeEventListener("qa-update-ready", listenerHandler);
            },
            check: async () => ({ state: "up-to-date" }),
          },
        };
      });
      await context.route(/\/desktop\/(status|outbox)$/, (route) => route.fulfill({
        headers: fixtureHeaders,
        json: { success: true, data: route.request().url().endsWith("/status")
          ? desktopState : { summary: desktopState, commands: [], printJobs: [printJob] } },
      }));
      await context.route("**/api/v1/**", (route) => {
        if (route.request().method() === "OPTIONS") {
          return route.fulfill({ status: 204, headers: fixtureHeaders });
        }
        const name = new URL(route.request().url()).pathname;
        const data = name.endsWith("/dashboard/summary") ? summary :
          name.endsWith("/reports/sales") ? { revenue: 1420000, orderCount: 47, cancelledOrders: 2,
            averageOrderValue: 30213, topProducts: [], timeSeries: { data: [] },
            branchBreakdown: [], paymentBreakdown: [], shiftBreakdown: [] } : [];
        return route.fulfill({ headers: fixtureHeaders, json: { success: true, data } });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL("/admin/dashboard", base).href);
      const header = page.locator('header[data-desktop="true"]');
      await header.waitFor();
      await page.getByRole("region", { name: "Asosiy ko‘rsatkichlar" }).getByText("Tushum", { exact: true }).waitFor();
      assert.equal(Math.round((await header.boundingBox()).height), 46);
      const metrics = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth }));
      assert.ok(metrics.width <= metrics.viewport + 1);
      const picker = header.locator("summary").filter({ hasText: "Bo‘limlar" });
      await picker.press("Enter");
      const nav = header.getByRole("navigation", { name: "Ruxsat berilgan panellar" });
      await nav.getByRole("link", { name: "Buxgalteriya", exact: true }).waitFor();
      assert.equal(await nav.getByRole("link", { name: "Kuryer", exact: true }).count(), 0);
      await nav.getByRole("link", { name: "Buxgalteriya" }).press("Escape");
      await nav.waitFor({ state: "hidden" });
      assert.equal(await picker.evaluate((element) => document.activeElement === element.closest("summary")), true);
      await header.getByRole("button", { name: "Yangilanishni tekshirish", exact: true }).waitFor();
      await header.getByRole("button", { name: /Desktop holati: Oflayn/ }).click();
      const modal = page.getByRole("dialog", { name: "Desktop holati" });
      await modal.getByText("Sinov printeri band.").waitFor();
      await modal.getByRole("button", { name: "Navbat", exact: true }).click();
      await modal.getByText("Navbat bo‘sh.").waitFor();
      await modal.getByRole("button", { name: "Qurilma", exact: true }).click();
      await modal.getByRole("link", { name: /Printer va chek/ }).waitFor();
      assert.equal(await modal.getByRole("button", { name: "Tekshirish", exact: true }).count(), 0);
      await modal.getByRole("button", { name: "Diagnostika fayli", exact: true }).waitFor();
      await modal.getByRole("button", { name: "Yopish", exact: true }).last().click();
      await page.evaluate(() => window.dispatchEvent(new Event("qa-update-ready")));
      await header.getByRole("button", { name: "Yangilanishni o'rnatish" }).waitFor();
      assert.deepEqual(errors, []);
      if (process.env.MAZ_DESKTOP_ARTIFACT_DIR && width === 960) {
        await picker.click();
        await page.screenshot({ path: join(process.env.MAZ_DESKTOP_ARTIFACT_DIR, "Mazetto-Windows-ixcham-sinov.png"), animations: "disabled" });
      }
      console.log(`Compact Desktop renderer verified at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
