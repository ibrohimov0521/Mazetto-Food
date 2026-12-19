/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:39770");
assert.equal(base.hostname, "127.0.0.1", "Local Admin fixture only");
const owner = { id: "qa-owner", tenantId: "qa-tenant", membershipId: "qa-membership", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true };
const readonly = { id: "qa-role", tenantId: "qa-tenant", membershipId: "qa-membership2", roles: ["qa-custom"], permissions: ["ADMIN_ACCESS", "ROLE_VIEW"], isGlobalScope: true };
const browser = await chromium.launch();
async function fixture(user, width) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 800, isMobile: width < 500, serviceWorkers: "block" });
  await ctx.addInitScript((fixtureUser) => localStorage.setItem("mazetto.auth.session", JSON.stringify({ user: fixtureUser, tokens: { accessToken: "qa-token", tokenType: "Bearer" } })), user);
  await ctx.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base.origin) return route.abort();
    if (!url.pathname.startsWith("/api/v1/")) return route.continue();
    if (request.method() !== "GET") return route.abort();
    return route.fulfill({ status: 200, json: { success: true, data: url.pathname.endsWith("/auth/me") ? user : [] } });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  return { ctx, page };
}
async function openMenu(page, width) {
  if (width < 1024) await page.getByRole("button", { name: "Menyuni ochish" }).click();
  const sidebar = page.locator("#admin-sidebar");
  await sidebar.waitFor();
  await sidebar.locator("[data-mz-nav-group]").first().waitFor();
  return sidebar;
}

try {
  for (const width of [320, 390, 768, 1440]) {
    const { ctx, page } = await fixture(owner, width);
    try {
      await page.goto(new URL("/admin/orders", base).href);
      const sidebar = await openMenu(page, width);
      assert.equal(await sidebar.locator("[data-mz-nav-group]").count(), 9);
      const home = sidebar.locator("[data-mz-nav-group=home]");
      assert.equal(await home.getByRole("button").count(), 0);
      assert.equal(await home.getByRole("link", { name: "Bosh sahifa" }).getAttribute("href"), "/admin/dashboard");
      const active = sidebar.locator("[aria-current=page]");
      assert.equal(await active.getAttribute("href"), "/admin/orders");
      const pins = sidebar.getByRole("region", { name: "Tezkor bo‘limlar" });
      await pins.getByRole("button", { name: "Buyurtmalar — tezkor bo‘lim", pressed: false }).click();
      assert.equal(await pins.getByRole("link", { name: "Buyurtmalar", exact: true }).getAttribute("href"), "/admin/orders");
      await page.reload();
      await openMenu(page, width);
      await pins.getByRole("link", { name: "Buyurtmalar", exact: true }).waitFor();
      await pins.getByRole("button", { name: "Buyurtmalar — tezkor bo‘lim", pressed: true }).click();
      await pins.getByRole("link", { name: "Buyurtmalar", exact: true }).waitFor({ state: "hidden" });
      const finance = sidebar.getByRole("button", { name: "Moliya", exact: true });
      await finance.click();
      assert.equal(await finance.getAttribute("aria-expanded"), "true");
      assert.equal(await sidebar.getByRole("link", { name: "Smenalar", exact: true }).getAttribute("href"), "/admin/shifts");
      if (width < 1024) {
        await page.keyboard.press("Escape");
        await sidebar.waitFor({ state: "hidden" });
      }
      console.log(width + ": nine groups, direct Dashboard, active node, persisted scoped pin, finance link, drawer");
    } finally { await ctx.close(); }
  }
  const { ctx, page } = await fixture(readonly, 390);
  try {
    await page.goto(new URL("/admin/roles", base).href);
    const sidebar = await openMenu(page, 390);
    assert.equal(await sidebar.locator("[data-mz-nav-group]").count(), 1);
    assert.equal(await sidebar.getByRole("button", { name: "Jamoa", exact: true }).count(), 0);
    assert.equal(await sidebar.getByRole("link", { name: "Rollar va ruxsatlar" }).getAttribute("href"), "/admin/roles");
    assert.equal(await sidebar.getByRole("link", { name: "Bosh sahifa", exact: true }).count(), 0);
    assert.equal(await sidebar.getByRole("link", { name: /Mazetto Food boshqaruv paneli/ }).getAttribute("href"), "/admin/roles");
    console.log("390 limited role: one direct allowed route and no hidden-role links");
  } finally { await ctx.close(); }
} finally { await browser.close(); }
