/* global document, getComputedStyle, localStorage, innerWidth */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3462");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const nav = await readFile(new URL("../lib/admin-nav.ts", import.meta.url), "utf8");
const paths = [...new Set([...nav.matchAll(/href: "(\/admin\/[a-z-]+)"/g)].map((m) => m[1]))];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const branch = { id: "qa-b", name: "Mazetto QA" };
const profile = { id: "qa", email: "qa@example.test", branchId: branch.id, employeeId: "qa-e" };
const shift = { id: "qa-shift", status: "OPEN", shiftNumber: 1, openedAt: "2026-12-08T10:00:00Z", openingBalance: "0", branch, employee: { id: profile.employeeId, firstName: "QA" } };
const roles = [
  ["/pos", "CASHIER", ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE", "RECEIPT_VIEW"]],
  ["/kitchen", "KITCHEN", ["KITCHEN_VIEW"]],
  ["/courier", "COURIER", ["COURIER_DELIVERY_VIEW"]],
];

async function session(width, role, permissions) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 500, hasTouch: width < 500, colorScheme: "dark" });
  await context.addInitScript((user) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({ user, tokens: { accessToken: "qa-auth", tokenType: "Bearer" } }));
  }, { ...profile, roles: [role], permissions, isGlobalScope: role === "SUPER_ADMIN" });
  await context.route("**/api/v1/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (request.method() !== "GET") return route.fulfill({ status: 405, json: { success: false } });
    const data = path === "/branches" ? [branch]
      : path === "/cash-register/shift" ? shift
      : path === "/cash-register/courier-shift" ? null
      : path === "/dashboard/summary" ? { todayRevenue: 0, todayOrdersCount: 0, activeShifts: 0, averageOrderValue: 0 }
      : path === "/pos/catalog" ? { branchId: branch.id, products: [{ id: "qa-p", name: "Sinov lavash", sellingPrice: "12000", categoryId: "qa-c", variants: [], modifiers: [] }], categories: [{ id: "qa-c", name: "Lavashlar" }], paymentMethods: [] }
      : path === "/kitchen/orders" ? { items: [], hasMore: false }
      : path === "/courier/tracking/eligible" ? { orderIds: [] }
      : ["/staff", "/roles", "/shifts", "/courier/orders", "/courier/orders/history"].includes(path) ? [] : null;
    return data === null && path !== "/cash-register/courier-shift"
      ? route.fulfill({ status: 503, json: { success: false, message: "QA fixture not configured" } })
      : route.fulfill({ json: { success: true, data } });
  });
  return context;
}

async function pick(page, value) {
  await page.locator('html[data-mz-appearance-ready="true"]').waitFor();
  const profileMenu = page.getByRole("button", { name: "Profil menyusi" });
  await profileMenu.click();
  await page.getByLabel("Mavzu", { exact: true }).selectOption(value);
  await profileMenu.click();
}

async function verify(page, dark) {
  const appearance = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      chosen: document.documentElement.dataset.mzTheme,
      saved: localStorage.getItem("mazetto.staff.appearance"),
      scheme: style.colorScheme,
      scrollWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
      surface: style.getPropertyValue("--color-mz-surface").trim(),
    };
  });
  assert.equal(appearance.chosen, dark ? "dark" : "light", page.url() + JSON.stringify(appearance));
  assert.match(appearance.scheme, dark ? /^dark$/ : /light/);
  assert.match(appearance.surface, dark ? /^#182223$/ : /^#(?:fff|ffffff)$/);
  assert.ok(appearance.scrollWidth <= appearance.viewport + 1, `${page.url()} overflows: ${JSON.stringify(appearance)}`);
}

async function contrast(locator) {
  const value = await locator.evaluate((node) => {
    const rgb = (s) => [...s.matchAll(/[\d.]+/g)].map((m) => Number(m[0]));
    const luminance = ([r,g,b]) => [r,g,b].map((n) => n / 255).map((n) => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
    let surface = node;
    let background = [];
    while (surface && (!background.length || background[3] === 0)) {
      background = rgb(getComputedStyle(surface).backgroundColor);
      surface = surface.parentElement;
    }
    const text = luminance(rgb(getComputedStyle(node).color));
    const bg = luminance(background);
    return (Math.max(text, bg) + .05) / (Math.min(text, bg) + .05);
  });
  assert.ok(value >= 4.5, `Text contrast ${value.toFixed(2)} is below 4.5:1`);
}

try {
  for (const width of [390, 1440]) {
    const admin = await session(width, "SUPER_ADMIN", ["*"]);
    try {
      const page = await admin.newPage();
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await page.goto(new URL("/admin/staff", base).href, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Profil menyusi" }).waitFor({ timeout: 45_000 });
      await verify(page, false); // Dark OS does not silently change admin.
      await pick(page, "dark"); await verify(page, true);
      await page.reload({ waitUntil: "domcontentloaded" }); await verify(page, true);
      await pick(page, "system"); await verify(page, true);
      await page.emulateMedia({ colorScheme: "light" }); await page.locator('html[data-mz-theme="light"]').waitFor({ state: "attached" }); await verify(page, false);
      await pick(page, "dark"); await verify(page, true);
      await page.getByRole("button", { name: "Profil menyusi" }).click();
      await page.getByRole("button", { name: /Parolni o.zgartirish/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await contrast(dialog.getByRole("heading").first());
      await contrast(dialog.getByRole("button", { name: "Yopish" }).first());
      if (process.env.MAZ_ADMIN_ARTIFACT_DIR) {
        await page.screenshot({ path: join(process.env.MAZ_ADMIN_ARTIFACT_DIR, `dark-admin-dialog-${width}.png`), animations: "disabled" });
      }
      await dialog.getByRole("button", { name: "Yopish" }).first().click();
      for (const path of paths) {
        await page.goto(new URL(path, base).href, { waitUntil: "domcontentloaded" });
        await page.locator("main[data-mz-admin-controls]").waitFor({ timeout: 15_000 }).catch((error) => { throw new Error(path + ": " + error.message); });
        await verify(page, true);
        const heading = page.locator("main[data-mz-admin-controls] h1").first();
        if (await heading.isVisible()) await contrast(heading);
      }
      assert.deepEqual(errors, []);
      console.log(`${width}px: ${paths.length} dark admin routes + dialog contrast + theme persistence and System behavior`);
    } finally { await admin.close(); }
  }
  for (const width of [320, 390, 1440]) for (const [path, role, permissions] of roles) {
    const context = await session(width, role, permissions);
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await page.goto(new URL(path, base).href, { waitUntil: "domcontentloaded" });
      const shell = page.locator("[data-mz-staff-controls]");
      await shell.waitFor({ timeout: 45_000 });
      await verify(page, false);
      await pick(page, "dark");
      await verify(page, true);
      await contrast(shell);
      if (role === "CASHIER") {
        await page.getByRole("button", { name: /Sinov lavash, .*qo.shish/ }).waitFor({ timeout: 30_000 });
        await contrast(page.getByRole("heading", { name: "Sinov lavash" }));
        const plus = page.getByRole("button", { name: /Sinov lavash: savatga bittani/ });
        assert.equal(await plus.evaluate((button) => getComputedStyle(button).color), "rgb(20, 36, 32)");
      }
      if (role === "COURIER") await page.getByText(/Hozircha yetkazish/).waitFor();
      if (process.env.MAZ_ADMIN_ARTIFACT_DIR && width === 390) {
        await page.screenshot({ path: join(process.env.MAZ_ADMIN_ARTIFACT_DIR, `dark-${role.toLowerCase()}-${width}.png`), animations: "disabled" });
      }
      assert.deepEqual(errors, []);
      console.log(`${width}px: ${role} passed`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
