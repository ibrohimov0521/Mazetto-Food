/* global localStorage, performance */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3487");
assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const branch = { id: "branch-a", name: "Test filial", code: "TEST" };
const delay = 450;
const order = {
  id: "fixture-product", code: "TEST", categoryId: "food", name: "Sinov lavashi",
  sellingPrice: "10000", variants: [], modifiers: [],
};

try {
  const context = await browser.newContext({ userAgent: "MAZETTO-Desktop/0.2.14", viewport: { width: 1440, height: 900 } });
  try {
    await context.addInitScript((u) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: u, tokens: { accessToken: "fake", tokenType: "Bearer" },
    })), {
      id: "user-a", branchId: branch.id, employeeId: "employee-a",
      roles: ["CASHIER", "KITCHEN"], permissions: ["POS_USE", "SHIFT_VIEW_OWN", "KITCHEN_VIEW"],
    });
    let starts = {};
    let denyCatalog = false;
    await context.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/, "");
      let data = [];
      if (path === "/cash-register/shift" || path === "/pos/catalog") {
        starts[path] = performance.now();
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (path === "/pos/catalog" && denyCatalog) {
          return route.fulfill({ status: 403, json: { success: false, error: { message: "Katalog ruxsati bekor qilindi." } } });
        }
        data = path === "/cash-register/shift"
          ? { id: "shift-a", status: "OPEN", shiftNumber: 1, branchId: branch.id, branch }
          : { branchId: branch.id, categories: [{ id: "food", name: "Taomlar" }], products: [order], paymentMethods: [{ code: "CASH", name: "Naqd" }] };
      } else if (path === "/kitchen/orders") data = { items: [], hasMore: false };
      return route.fulfill({ json: { success: true, data } });
    });
    const page = await context.newPage();
    await page.goto(new URL("/kitchen", origin).href);
    const kassa = page.getByRole("navigation", { name: "Ruxsat berilgan panellar" }).getByRole("link", { name: "Kassa", exact: true });
    const catalog = page.getByRole("button", { name: /Sinov lavashi,/ });
    const times = [];
    for (let i = 0; i < 3; i++) {
      starts = {};
      const started = performance.now();
      await kassa.click();
      await catalog.waitFor();
      const gap = Math.abs(starts["/cash-register/shift"] - starts["/pos/catalog"]);
      if (process.env.EXPECT_SERIAL === "1") assert.ok(gap >= delay - 30, JSON.stringify(starts));
      else assert.ok(gap <= 180, JSON.stringify(starts));
      times.push({ opensMs: Math.round(performance.now() - started), startGapMs: Math.round(gap) });
      await page.getByRole("navigation", { name: "Ruxsat berilgan panellar" }).getByRole("link", { name: "Oshxona", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/kitchen");
    }
    denyCatalog = true;
    await kassa.click();
    await page.getByText(/Katalog ruxsati bekor qilindi/).first().waitFor();
    assert.equal(await catalog.count(), 0, "An authorization failure must not render the previous catalog");
    console.log(JSON.stringify({ upstreamDelayEachMs: delay, times, deniedCatalogHidden: true }));
  } finally { await context.close(); }
} finally { await browser.close(); }
