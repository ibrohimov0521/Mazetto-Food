/* global localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3471");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "Use a local QA instance");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const desktopUserAgent = "Mozilla/5.0 QA MAZETTO-Desktop/0.1.133";
const installerLabel = "MAZETTO Desktop ilovasini yuklab olish";

async function createPage(userAgent, updater, cashier = false) {
  const context = await browser.newContext({ userAgent, viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ updater, cashier }) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: { id: "qa-owner", branchId: "qa-branch", employeeId: "qa-staff", roles: cashier ? ["CASHIER"] : ["ADMIN", "CASHIER"], permissions: cashier ? ["POS_USE", "SHIFT_VIEW_OWN"] : ["*"] },
      tokens: { accessToken: "qa-local-session", tokenType: "Bearer" },
    }));
    window.qaCalls = [];
    window.open = (url) => { window.qaCalls.push(`external:${url}`); return null; };
    if (!updater) return;
    const listeners = new Set();
    const status = (state, percent = null) => ({ state, version: "0.1.134", percent, message: null, checkedAt: null });
    let current = status("idle");
    let failOnce = true;
    let upToDateOnce = true;
    const emit = (state, percent) => {
      current = status(state, percent);
      for (const fn of listeners) fn(current);
      return current;
    };
    window.mazettoDesktop = {
      updates: {
        getStatus: async () => current,
        onStatus: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        check: async () => {
          window.qaCalls.push("check");
          if (upToDateOnce) { upToDateOnce = false; return emit("up-to-date"); }
          return emit("available");
        },
        download: async () => {
          window.qaCalls.push("download");
          if (failOnce) { failOnce = false; throw new Error("Simulated IPC failure"); }
          emit("downloading", 44);
          await new Promise((resolve) => { window.qaFinishDownload = resolve; });
          return emit("downloaded");
        },
        install: async () => { window.qaCalls.push("install"); return current; },
      },
    };
  }, { updater, cashier });
  await context.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith("/cash-register/shift") ? {
      id: "qa-shift", shiftNumber: 1, status: "OPEN", openedAt: "2026-12-08T10:00:00Z",
      openingBalance: "0", branch: { id: "qa-branch", name: "Sinov" },
      employee: { id: "qa-staff", firstName: "QA" },
    } : path.endsWith("/pos/catalog") ? {
      branchId: "qa-branch", categories: [], products: [], paymentMethods: [],
    } : [];
    return route.fulfill({ json: { success: true, data } });
  });
  return { context, page: await context.newPage() };
}

try {
  const { context, page } = await createPage(desktopUserAgent, true, true);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("/pos", base).href);
  const header = page.locator("header");
  const retry = header.getByRole("button", { name: "Qayta tekshirish" });
  const download = header.getByRole("button", { name: "Yuklab olish" });
  const check = header.getByRole("button", { name: "Yangilanishni tekshirish", exact: true });
  await check.click();
  await page.waitForFunction(() => window.qaCalls.length === 1);
  await check.click();
  await download.click();
  await retry.click();
  await download.click();
  const progress = header.getByRole("button", { name: "44%", exact: true });
  await progress.waitFor();
  assert.equal(await progress.isDisabled(), true);
  await page.evaluate(() => window.qaFinishDownload());
  await header.getByRole("button", { name: "Yangilanishni o'rnatish" }).click();
  await page.waitForFunction(() => window.qaCalls.includes("install"));
  assert.deepEqual(await page.evaluate(() => window.qaCalls), ["check", "check", "download", "check", "download", "install"]);
  assert.equal(new URL(page.url()).pathname, "/pos");
  assert.equal(context.pages().length, 1);
  assert.deepEqual(errors, []);
  console.log("Cashier top bar: native failure/retry/download/progress/install without a browser tab");

  await context.close();
  const desktopAdmin = await createPage(desktopUserAgent, true);
  await desktopAdmin.page.goto(new URL("/admin/orders", base).href);
  await desktopAdmin.page.locator("header").getByRole("button", { name: "Yangilanishni tekshirish", exact: true }).waitFor();
  assert.equal(await desktopAdmin.page.locator("#admin-sidebar section").count(), 0);
  assert.equal(await desktopAdmin.page.getByRole("button", { name: /Android sinov APK/ }).count(), 0);
  assert.equal(await desktopAdmin.page.getByRole("link", { name: installerLabel }).count(), 0);
  await desktopAdmin.context.close();

  const withoutBridge = await createPage(desktopUserAgent, false);
  await withoutBridge.page.goto(new URL("/pos", base).href);
  await withoutBridge.page.locator("header").getByText("Yangilash mavjud emas").waitFor();
  assert.equal(await withoutBridge.page.locator("header").getByRole("button", { name: /Yangilanish|Yuklab olish/ }).count(), 0);
  assert.deepEqual(await withoutBridge.page.evaluate(() => window.qaCalls), []);
  await withoutBridge.context.close();
  console.log("Desktop without update bridge: unavailable message, no external fallback");

  const normalWeb = await createPage(undefined, false);
  await normalWeb.page.goto(new URL("/admin/orders", base).href);
  const installer = normalWeb.page.getByRole("link", { name: installerLabel });
  await installer.waitFor();
  assert.match(await installer.getAttribute("href"), /^https:\/\/github\.com\/.*\/MAZETTO-Desktop-latest-x64\.exe$/);
  assert.equal(await normalWeb.page.locator("header").getByText("Yangilash mavjud emas").count(), 0);
  assert.equal(await normalWeb.page.getByRole("button", { name: /Android sinov APK/ }).count(), 1);
  await normalWeb.context.close();

  const bridgeOnly = await createPage(undefined, true);
  await bridgeOnly.page.goto(new URL("/admin/orders", base).href);
  await bridgeOnly.page.locator("header").getByRole("button", { name: "Yangilanishni tekshirish", exact: true }).waitFor();
  assert.equal(await bridgeOnly.page.getByRole("link", { name: installerLabel }).count(), 0);
  assert.equal(await bridgeOnly.page.getByRole("button", { name: /Android sinov APK/ }).count(), 0);
  await bridgeOnly.context.close();
  console.log("Desktop browser: the Admin sidebar still points to the official installer");
} finally {
  await browser.close();
}
