/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3496");
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname));
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
});
try {
  for (const optimistic of [true, false]) {
    const context = await browser.newContext({
      userAgent: "Mozilla/5.0 MAZETTO-Desktop/0.2.25",
    });
    try {
      await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "fixture-user", branchId: "fixture-branch", employeeId: "fixture-staff", roles: ["CASHIER"], permissions: ["POS_USE", "SHIFT_VIEW_OWN"] },
        tokens: { accessToken: "fixture", tokenType: "Bearer" },
      })));
      const shift = {
        id: "fixture-shift", shiftNumber: optimistic ? 0 : 53, status: "OPEN",
        openedAt: "2026-12-18T06:10:22Z", openingBalance: "100000", currentCash: "100000",
        orderCount: 0,
        ...(optimistic ? { pendingSync: true, offlineQueued: true } : {
          branch: { id: "fixture-branch", name: "Sinov filiali", address: "Sinov manzili" },
          employee: { id: "fixture-staff", firstName: "Sinov", lastName: "Kassir" },
        }),
      };
      await context.route("**/api/v1/**", (route) => {
        if (route.request().method() !== "GET") return route.fulfill({ status: 405, json: { success: false } });
        const isShift = new URL(route.request().url()).pathname.endsWith("/cash-register/shift");
        return route.fulfill({
          headers: isShift && optimistic ? { "X-Mazetto-Desktop": "online-optimistic" } : {},
          json: { success: true, data: isShift ? shift : [] },
        });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL("/shift", base).href);
      await page.getByText("Smena ochiq", { exact: true }).waitFor({ timeout: 12000 }).catch((error) => { throw new Error(errors.join("; ") || error.message); });
      await page.getByText(optimistic ? "Mahalliy smena" : "Smena #53", { exact: true }).waitFor();
      if (optimistic) {
        await page.getByText("Mahalliy smena hali server bilan sinxronlanmagan.", { exact: true }).waitFor();
      } else {
        await page.getByRole("heading", { name: "Sinov filiali" }).waitFor();
      }
      assert.deepEqual(errors, []);
      console.log("PASS", optimistic ? "partial optimistic shift" : "authoritative open shift");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
