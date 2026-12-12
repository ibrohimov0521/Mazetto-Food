/* global localStorage, window */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3471");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "Use a local QA instance");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const desktopUserAgent = "Mozilla/5.0 QA MAZETTO-Desktop/0.1.133";
const output = process.env.POS_WEB_QA_SCREENSHOTS;
if (output) await mkdir(output, { recursive: true });
const installerLabel = "MAZETTO Desktop ilovasini yuklab olish";

async function createPage(userAgent, updater, cashier = false) {
  const context = await browser.newContext({ userAgent, viewport: { width: 1200, height: 750 } });
  await context.addInitScript(({ updater, cashier }) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: { id: "qa-owner", branch: { id: "qa-branch", name: "Sinov" }, email: "sinov.kassir@example.test", branchId: "qa-branch", employeeId: "qa-staff", roles: cashier ? ["CASHIER"] : ["ADMIN", "CASHIER"], permissions: cashier ? ["POS_USE", "SHIFT_VIEW_OWN"] : ["*"] },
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
      display: { getStatus: async () => ({ mode: "auto", percent: 100 }) },
      updates: {
        getStatus: async () => current,
        onStatus: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        check: async () => {
          window.qaCalls.push("check");
          if (upToDateOnce) {
            upToDateOnce = false;
            emit("checking");
            await new Promise((resolve) => { window.qaFinishCheck = resolve; });
            return emit("up-to-date");
          }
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
  const update = header.locator("[data-update-state]");
  const profile = header.getByRole("button", { name: "Profil menyusi" });
  async function assertCircles(width) {
    assert.equal(await update.count(), 1);
    for (const button of [update, profile]) {
      const box = await button.boundingBox();
      assert.equal(box.width, 36);
      assert.equal(box.height, 36);
      assert.equal(await button.evaluate((element) => window.getComputedStyle(element).borderRadius), "50%");
      assert.ok(box.x >= 0 && box.x + box.width <= width);
    }
    assert.equal(await profile.locator("svg").count(), 0);
    assert.match(await profile.evaluate((el) => window.getComputedStyle(el).backgroundColor), /rgb\(255, (216|218), (61|82)\)/);
  }
  async function capture(name) {
    if (output) await page.screenshot({ path: join(output, name), animations: "disabled", clip: { x: 0, y: 0, width: 1200, height: 255 } });
  }
  await check.waitFor();
  await assertCircles(1200);
  const icons = new Set();
  async function state(name) {
    await header.locator(`[data-update-state="${name}"]`).waitFor();
    const icon = await update.locator("svg.lucide").getAttribute("class");
    assert.ok(!icons.has(icon), `Icon reused for ${name}: ${icon}`);
    icons.add(icon);
  }
  await state("idle");
  await check.click();
  await state("checking");
  assert.equal(await update.isDisabled(), true);
  await page.evaluate(() => window.qaFinishCheck());
  await state("up-to-date");
  await check.click();
  await state("available");
  await capture("01-mazetto-yangilanish.png");
  await download.click();
  await state("error");
  await retry.click();
  await download.click();
  await state("downloading");
  const progress = header.getByRole("button", { name: "44%", exact: true });
  await progress.waitFor();
  assert.equal(await progress.isDisabled(), true);
  await capture("02-mazetto-yuklanmoqda.png");
  await page.evaluate(() => window.qaFinishDownload());
  await state("downloaded");
  await profile.click();
  await header.getByText("sinov.kassir@example.test", { exact: true }).filter({ visible: true }).last().waitFor();
  assert.equal(await profile.getAttribute("aria-expanded"), "true");
  await capture("03-mazetto-tayyor-va-profil.png");
  await page.keyboard.press("Escape");
  assert.equal(await profile.getAttribute("aria-expanded"), "false");
  await page.setViewportSize({ width: 600, height: 750 });
  await assertCircles(600);
  await page.setViewportSize({ width: 1200, height: 750 });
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
  const disabled = withoutBridge.page.locator("header").getByRole("button", { name: "Yangilash mavjud emas" });
  await disabled.waitFor();
  assert.equal(await disabled.isDisabled(), true);
  assert.equal(await withoutBridge.page.locator("header").getByRole("button", { name: /Yangilanish|Yuklab olish/ }).count(), 0);
  assert.deepEqual(await withoutBridge.page.evaluate(() => window.qaCalls), []);
  await withoutBridge.context.close();
  console.log("Desktop without update bridge: unavailable message, no external fallback");

  const normalWeb = await createPage(undefined, false);
  await normalWeb.page.goto(new URL("/admin/orders", base).href);
  const installer = normalWeb.page.getByRole("link", { name: installerLabel });
  await installer.waitFor();
  assert.match(await installer.getAttribute("href"), /^https:\/\/github\.com\/.*\/MAZETTO-Desktop-latest-x64\.exe$/);
  assert.equal(await normalWeb.page.locator("header [data-update-state]").count(), 0);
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
