/* global localStorage, window, document, getComputedStyle */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3480");
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const branch = { id: "qa-branch", name: "Sinov filiali" };
const accounts = [
  { id: "qa-owner", email: "owner@example.test", roles: ["SUPER_ADMIN"], permissions: ["*"],
    isGlobalScope: true, path: "/admin/orders", title: "Boshqaruv" },
  { id: "qa-cashier", email: "cashier@example.test", roles: ["CASHIER"],
    permissions: ["SHIFT_VIEW_OWN", "POS_USE"], branchId: branch.id, employeeId: "qa-employee",
    isGlobalScope: false, path: "/pos", title: "Kassa" },
];
try {
  for (const width of [390, 500, 800, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 760 },
      userAgent: "Mozilla/5.0 MAZETTO-Desktop/0.2.0" });
    try {
      await context.addInitScript(() => {
        const options = ["auto", 75, 90, 100, 125];
        window.mazettoDesktop = {
          display: {
            getStatus: async () => ({ value: localStorage.getItem("qa.scale") ?? "auto", options }),
            setScale: async (value) => {
              localStorage.setItem("qa.scale", String(value));
              return { value, options };
            },
          },
          updates: {
            getStatus: async () => ({ state: "available", version: "0.2.0" }),
            onStatus: () => () => {},
          },
        };
      });
      await context.route("http://127.0.0.1:7359/desktop/status", (route) => route.fulfill({
        headers: { "Access-Control-Allow-Origin": "*" },
        json: { data: { mode: "online", cachedResponses: 0, pendingCommands: 0, pendingPrintJobs: 0 } },
      }));
      await context.route("**/api/v1/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        const data = path.endsWith("/cash-register/shift")
          ? { id: "shift", status: "OPEN", shiftNumber: 1, openedAt: "2026-12-09T09:00:00Z", openingBalance: "0", branch }
          : path.endsWith("/pos/catalog") ? { branchId: branch.id, categories: [], products: [], paymentMethods: [] }
          : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/login", base).href, { waitUntil: "load" });
      const measured = [];
      for (const [index, account] of accounts.entries()) {
        await page.evaluate((user) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user, tokens: { accessToken: "qa-token", tokenType: "Bearer" },
        })), account);
        await page.goto(new URL(account.path, base).href, { waitUntil: "domcontentloaded" });
        const header = page.locator(".mz-panel-header[data-desktop='true']");
        await header.getByRole("heading", { name: account.title, exact: true }).waitFor();
        if (index === 1) await page.getByRole("heading", { name: "Buyurtma qabul qilish" }).waitFor();
        const profile = header.getByRole("button", { name: "Profil menyusi" });
        const update = header.getByRole("button", { name: "Yuklab olish", exact: true });
        const scale = header.getByRole("button", { name: "Masshtab" });
        await update.waitFor();
        await header.getByRole("button", { name: /Desktop holati/ }).waitFor();
        measured.push(await header.evaluate((headerNode) => {
          const style = getComputedStyle(headerNode);
          const x = (selector) => Math.round(headerNode.querySelector(selector).getBoundingClientRect().x);
          const { x: left, width: barWidth, height } = headerNode.getBoundingClientRect();
          return { left, barWidth, height, background: style.backgroundColor,
            logo: x(".mz-panel-brand"), workspace: x("summary"), profile: x('button[aria-label="Profil menyusi"]'),
            update: x('button[aria-label="Yuklab olish"]'), scale: x('button[aria-label="Masshtab"]') };
        }));
        await scale.click();
        const scaleSelect = header.getByRole("combobox", { name: "Ekran masshtabi" });
        await scaleSelect.locator("option", { hasText: "90%" }).waitFor({ state: "attached" });
        if (index === 0) await scaleSelect.selectOption("90");
        else assert.equal(await scaleSelect.inputValue(), "90", "scale is shared across accounts");
        await scaleSelect.press("Escape");
        await header.locator("summary").click();
        const nav = header.getByRole("navigation", { name: "Ruxsat berilgan panellar" });
        if (index === 0) {
          await nav.locator('a[href^="/admin"][aria-current="page"]').waitFor();
        } else {
          await nav.getByRole("link", { name: "Kassa", exact: true }).waitFor();
          assert.equal(await nav.getByRole("link").count(), 1);
          assert.equal(await nav.locator('a[href^="/admin"]').count(), 0);
        }
        await header.locator("summary").press("Escape");
        if (index === 0 && width < 1024) {
          await header.getByRole("button", { name: "Menyuni ochish" }).click();
          const sidebar = page.getByRole("dialog", { name: "Admin navigatsiyasi" });
          await sidebar.getByRole("button", { name: "Menyuni yopish" }).click();
          await sidebar.waitFor({ state: "hidden" });
        }
        if (index === 0 && width >= 1024) {
          await header.getByRole("button", { name: "Menyuni yig'ish" }).click();
          assert.equal((await header.boundingBox()).x, 0);
          await header.getByRole("button", { name: "Menyuni kengaytirish" }).click();
        }
        await profile.click();
        await header.getByText(account.email, { exact: true }).last().waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      }
      assert.deepEqual(measured[0], measured[1], "desktop controls keep identical positions on both roles");
      assert.equal(measured[0].barWidth, width);
      assert.equal(measured[0].left, 0);
      assert.equal(measured[0].height, 46);
      console.log(width + "px: admin and cashier header geometry, scale, native update and permissions passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
