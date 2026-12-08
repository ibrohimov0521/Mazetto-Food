/* global getComputedStyle, localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { join } from "node:path";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3096");
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
const style = (item) => item.evaluate((node) => {
  const result = getComputedStyle(node);
  return { fill: result.backgroundColor, gradient: result.backgroundImage, shadow: result.boxShadow, outline: result.outlineStyle, size: node.getBoundingClientRect().height };
});
const transparent = "rgba(0, 0, 0, 0)";

try {
  for (const width of [390, 1440]) {
    const mobile = width < 768;
    const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: mobile, hasTouch: mobile });
    try {
      await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "owner-qa", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
        tokens: { accessToken: "qa-token", tokenType: "Bearer" },
      })));
      await context.route("**/api/v1/**", (route) => route.fulfill({ status: 503, json: { success: false } }));
      const page = await context.newPage();
      await page.goto(new URL("/admin/orders", base).href);
      if (mobile) await page.getByRole("button", { name: "Menyuni ochish" }).click();
      const sidebar = page.locator("#admin-sidebar");
      await sidebar.getByRole("link", { name: "Buyurtmalar", exact: true }).waitFor();
      const active = sidebar.locator('[aria-current="page"]');
      assert.equal(await active.count(), 1);
      assert.notEqual((await style(active)).fill, transparent);
      assert.equal((await style(active)).shadow, "none");
      const idle = sidebar.getByRole("button", { name: "Menyu va marketing" });
      await page.mouse.move(width - 10, 220);
      const waitRest = () => idle.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished.catch(() => {}))));
      await waitRest();
      assert.deepEqual(await style(idle), { fill: transparent, gradient: "none", shadow: "none", outline: "none", size: mobile ? 44 : 32 });
      if (!mobile) {
        const topBar = page.locator(".mz-panel-header");
        const accounting = topBar.getByRole("link", { name: "Buxgalteriya", exact: true });
        const currentPanel = topBar.locator('.mz-panel-nav [aria-current="page"]');
        const profile = topBar.getByRole("button", { name: "Profil menyusi" });
        await accounting.waitFor();
        assert.equal((await style(accounting)).fill, transparent);
        assert.equal((await style(accounting)).gradient, "none");
        assert.equal((await style(profile)).fill, transparent);
        assert.equal((await style(profile)).shadow, "none");
        assert.notEqual((await style(currentPanel)).fill, transparent);
        await accounting.hover();
        await accounting.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished.catch(() => {}))));
        assert.notEqual((await style(accounting)).fill, transparent);
        await page.mouse.move(width - 10, 220);
        if (process.env.MAZ_NAV_ARTIFACT_DIR) {
          await page.screenshot({path: join(process.env.MAZ_NAV_ARTIFACT_DIR, "Mazetto-admin-navigation-desktop.png"), animations: "disabled"});
        }
        await idle.hover();
        await waitRest();
        assert.notEqual((await style(idle)).fill, transparent, "Pointer hover shows a card");
        await page.mouse.move(width - 10, 220);
        await waitRest();
        assert.equal((await style(idle)).fill, transparent);
        await idle.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.ok(await idle.evaluate((node) => node === document.activeElement));
        assert.equal((await style(idle)).outline, "solid");
        await page.keyboard.press("Enter");
        const leaf = sidebar.getByRole("link", { name: "Mahsulotlar", exact: true });
        await leaf.waitFor();
        assert.equal((await style(leaf)).fill, transparent);
        const download = sidebar.getByRole("button", { name: /Android sinov APK/ });
        await download.waitFor();
        assert.equal((await style(download)).gradient, "none");
        assert.equal((await style(download)).fill, transparent);
      } else {
        if (process.env.MAZ_NAV_ARTIFACT_DIR) {
          await page.screenshot({path: join(process.env.MAZ_NAV_ARTIFACT_DIR, "Mazetto-admin-navigation-mobile.png"), animations: "disabled"});
        }
        await idle.tap();
        await sidebar.getByRole("link", { name: "Mahsulotlar", exact: true }).waitFor();
        assert.equal(await idle.getAttribute("aria-expanded"), "true");
        await sidebar.getByRole("button", { name: "Menyuni yopish" }).tap();
        await sidebar.waitFor({ state: "hidden" });
      }
    } finally { await context.close(); }
    console.log(`${width}px: transparent idle, active marker, ${mobile ? "touch drawer" : "hover and keyboard"}, no bevel.`);
  }
} finally { await browser.close(); }
