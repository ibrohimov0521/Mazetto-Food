/* global localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3471");
assert.equal(base.hostname, "127.0.0.1");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const branch = { id: "qa-branch", name: "QA" };
const categories = Array.from({ length: 20 }, (_, index) => ({ id: `c-${index}`, name: `Sinov kategoriyasi ${index + 1}` }));
const products = [{ id: "lavash", categoryId: categories[0].id, name: "Sinov Lavash", sellingPrice: "20000", isCombo: false, variants: [], modifiers: [] }];
const user =  { id: "cashier", branchId: branch.id, employeeId: "employee", roles: ["CASHIER"], permissions: ["SHIFT_VIEW_OWN", "POS_USE"] };
try {
  for (const scenario of [
    { label: "Web workbook", width: 1440, desktop: false, mobile: false },
    { label: "Web compact", width: 768, desktop: false, mobile: false },
    { label: "Mobile", width: 390, desktop: false, mobile: true },
    { label: "Windows", width: 800, desktop: true, mobile: false },
  ]) {
    const context = await browser.newContext({
      viewport: { width: scenario.width, height: 560 },
      isMobile: scenario.mobile,
      hasTouch: scenario.mobile,
      ...(scenario.desktop ? { userAgent: "Mozilla/5.0 MAZETTO-Desktop/0.1.133" } : {}),
    });
    try {
      await context.addInitScript(({ actor, desktop }) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: actor, tokens: { accessToken: "qa-fixture", tokenType: "Bearer" },
        }));
        if (desktop) {
          window.mazettoDesktop = { display: {
            getStatus: async () => ({ value: "auto", options: ["auto", 75, 90, 100, 125] }),
            setScale: async (value) => {
              window.qaAppliedScale = value;
              return { value, options: ["auto", 75, 90, 100, 125] };
            },
          } };
        }
      }, { actor: user, desktop: scenario.desktop });
      await context.route("**/api/v1/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        const data = path.endsWith("/cash-register/shift")
          ? { id: "shift", status: "OPEN", shiftNumber: 1, openedAt: "2026-12-08T09:00:00Z", openingBalance: "0", branch }
          : path.endsWith("/pos/catalog") ? { branchId: branch.id, categories, products, paymentMethods: [] } : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/pos", base).href, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Buyurtma qabul qilish" }).waitFor();
      const toggle = page.locator("header").getByRole("button", { name: "Masshtab", exact: true });
      if (!scenario.desktop) {
        assert.equal(await toggle.count(), 0);
      } else {
        await toggle.click();
        const select = page.getByRole("combobox", { name: "Ekran masshtabi" });
        await select.locator("option", { hasText: "90%" }).waitFor({ state: "attached" });
        await select.selectOption("90");
        await page.waitForFunction(() => window.qaAppliedScale === 90);
        assert.equal(await select.inputValue(), "90");
        const box = await select.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= scenario.width);
        await select.press("Escape");
        await select.waitFor({ state: "hidden" });
        assert.equal(await toggle.getAttribute("aria-expanded"), "false");

      }
      if (scenario.mobile) {
        assert.equal(await page.getByRole("button", { name: "Savatni yopish" }).count(), 0);
        await page.getByRole("button", { name: /^Buyurtma/ }).first().click();
        await page.getByRole("complementary", { name: "Joriy buyurtma" }).waitFor();
      } else {
        const categoriesBar = page.getByRole("navigation", { name: "Mahsulot kategoriyalari" });
        const receipt = page.getByRole("complementary", { name: "Joriy buyurtma" });
        const closeCart = page.getByRole("button", { name: "Savatni yopish" });
        const cart = await receipt.boundingBox();
        const nav = await categoriesBar.boundingBox();
        assert.ok(cart && nav && cart.y >= nav.y + nav.height - 1);
        assert.ok(nav.x + nav.width >= cart.x + cart.width - 20, JSON.stringify({ message:"category strip spans the cart column", nav, cart }));
        await categoriesBar.getByRole("button", { name: "Sinov kategoriyasi 20", exact: true }).scrollIntoViewIfNeeded();
        const initialScroll = await categoriesBar.evaluate((el) => el.scrollLeft);
        assert.ok(initialScroll > 0, "category strip can scroll horizontally above the cart");

        await page.getByRole("button", { name: /Sinov Lavash, .*qo'shish/ }).click();
        await receipt.getByText("Sinov Lavash", { exact: true }).waitFor();
        await closeCart.click();
        await receipt.waitFor({ state: "hidden" });
        assert.ok((await categoriesBar.boundingBox()).width >= nav.width - 1);
        assert.ok(await categoriesBar.evaluate((el) => el.scrollLeft) > 0);
        const openCart = page.getByRole("button", { name: "Savatni ochish" });
        assert.equal(await openCart.getAttribute("aria-expanded"), "false");
        await openCart.click();
        await receipt.getByText("Sinov Lavash", { exact: true }).waitFor();
        assert.equal(await closeCart.getAttribute("aria-expanded"), "true");
      }
      console.log(scenario.label + ": POS horizontal category strip and cart behavior passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
