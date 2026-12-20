/* global localStorage, document, window */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3096");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "Use a local fixture, not production");
const navSource = await readFile(new URL("../lib/admin-nav.ts", import.meta.url), "utf8");
const menuPaths = [...new Set([...navSource.matchAll(/href: "(\/admin\/[a-z-]+)"/g)].map((m) => m[1]))];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const worker = { id: "qa-staff", email: "staff@example.test", displayName: "QA xodim", roles: [{ id: "cashier", code: "CASHIER", name: "Kassir" }], isActive: true, employee: { id: "qa-e", branchId: "qa-b", status: "ACTIVE" } };
const branch = { id: "qa-b", name: "QA filial", code: "QA", isActive: true };
const fixtures = {
  "/roles": worker.roles, "/staff": [worker], "/staff/qa-staff": worker, "/branches": [branch], "/devices": [],
  "/dashboard/summary": { todayRevenue: 0, todayOrdersCount: 0, activeShifts: 0, averageOrderValue: 0 },
};

async function check(width, exhaustive) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768, isMobile: width < 768 });
  await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
    user: { id: "qa-owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
    tokens: { accessToken: "qa-token", tokenType: "Bearer" },
  })));
  const fixtureFailures = [];
  const writes = [];
  await context.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    const path = url.pathname.replace(/^\/api\/v1/, "");
    if (path === "/staff/qa-staff" && route.request().method() === "PATCH") {
      assert.equal(route.request().headers().authorization, "Bearer qa-token");
      const patch = route.request().postDataJSON();
      writes.push(patch);
      return route.fulfill({ json: { success: true, data: { ...worker, displayName: patch.name } } });
    }
    if (path === "/staff/directory" && route.request().method() === "GET") {
      const items = url.searchParams.get("search") ? [] : [worker];
      return route.fulfill({ json: { success: true, data: { items, hasMore: false } } });
    }
    if (path === "/staff/directory/options" && route.request().method() === "GET")
      return route.fulfill({ json: { success: true, data: { branches: [branch], roles: worker.roles } } });
    if (path in fixtures) return route.fulfill({ json: { success: true, data: fixtures[path] } });
    if (path.startsWith("/products") || path === "/categories" || path === "/shifts") {
      return route.fulfill({ json: { success: true, data: [] } });
    }
    // Unmodeled resources fail closed (this is a layout test, not an API integration test).
    return route.fulfill({ status: 503, json: { success: false, message: "QA fixture not configured" } });
  });
  const page = await context.newPage();
  let pathUnderTest = "";
  page.on("pageerror", (e) => fixtureFailures.push(`${pathUnderTest}: ${e.message}`));
  try {
    for (const path of exhaustive ? menuPaths : ["/admin/products", "/admin/staff", "/admin/branches"]) {
      pathUnderTest = path;
      await page.goto(new URL(path, base).href, { waitUntil: "domcontentloaded" });
      const workspace = page.locator("main[data-mz-admin-controls]");
      await workspace.getByRole("heading", { level: 1 }).waitFor({ timeout: 25_000 });
      assert.equal(await workspace.getByRole("link", { name: "Orqaga", exact: true }).count(), 0, path);
      if (path !== "/admin/dashboard") {
        const home = workspace.locator("header nav").getByRole("link", { name: "Bosh sahifa", exact: true });
        assert.equal(await home.getAttribute("href"), "/admin/dashboard", path);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), path);
    }
    if (width < 768) {
      pathUnderTest = "/admin/staff";
      await page.goto(new URL(pathUnderTest, base).href, { waitUntil: "domcontentloaded" });
      const all = page.getByRole("checkbox", { name: "Ko‘rinayotganlarni belgilash" });
      await all.check();
      const selected = page.getByRole("button", { name: /1 ta o.chirish/i });
      await selected.waitFor();
      await page.getByRole("searchbox").first().fill("topilmaydigan-qidiruv");
      await selected.waitFor({ state: "hidden" });
      assert.equal(writes.length, 0);
    }
    pathUnderTest = "/admin/staff/qa-staff";
    await page.goto(new URL(pathUnderTest, base).href, { waitUntil: "domcontentloaded" });
    const back = page.locator("main header nav").getByRole("link", { name: "Xodimlar", exact: true });
    const name = page.locator(".mz-admin-workspace form input").first();
    await name.waitFor();
    assert.equal(await name.inputValue(), "QA xodim");
    const toolbar = page.getByRole("group", { name: "Forma amallari" });
    const save = toolbar.getByRole("button", { name: "Saqlash", exact: true });
    assert.equal(await save.count(), 0);
    assert.equal(await back.getAttribute("href"), "/admin/staff");
    assert.ok((await toolbar.boundingBox()).y < 844);
    await name.fill("QA xodim 2");
    await save.waitFor();
    assert.ok((await save.boundingBox()).height >= (width < 768 ? 44 : 32));
    await name.fill("QA xodim");
    assert.equal(await save.count(), 0);
    await name.fill("QA xodim 3");
    await back.click();
    const discard = page.getByRole("dialog");
    await discard.getByRole("button", { name: "Tahrirlashda qolish" }).click();
    assert.equal(await name.inputValue(), "QA xodim 3");
    await page.evaluate(() => { document.activeElement?.blur(); window.dispatchEvent(new Event("scroll")); });
    await toolbar.locator('xpath=self::*[@data-scrolling="true"]').waitFor();
    await toolbar.locator('xpath=self::*[@data-scrolling="true"]').waitFor({ state: "detached" });
    await save.click();
    await save.waitFor({ state: "detached" });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].name, "QA xodim 3");
    await name.fill("QA yangi");
    await back.click();
    await discard.getByRole("button", { name: /tashlab ketish/ }).click();
    await page.waitForURL("**/admin/staff");
    assert.deepEqual(fixtureFailures, []);
    console.log(`${width}px: ${exhaustive ? menuPaths.length : 3} menu layouts; staff dirty, revert, scroll and breadcrumb navigation.`);
  } finally {
    await context.close();
  }
}

try {
  await check(390, true);
  await check(1440, true);
} finally {
  await browser.close();
}
