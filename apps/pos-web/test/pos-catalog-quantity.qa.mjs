/* global document, localStorage, sessionStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3459");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});

const branch = { id: "qa-branch", name: "Menyu sinovi" };
const user = {
  id: "qa-cashier", branchId: branch.id, employeeId: "qa-employee",
  roles: ["CASHIER"], permissions: ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE", "RECEIPT_VIEW"],
};
const shift = {
  id: "qa-shift", shiftNumber: 1, status: "OPEN", openedAt: "2026-12-08T10:00:00Z",
  openingBalance: "0", branch, employee: { id: user.employeeId, firstName: "QA" },
};
const category = { id: "qa-menu", name: "Menyu" };
const baseProduct = { categoryId: category.id, isCombo: false, modifiers: [], variants: [], sellingPrice: "12000" };
const plain = { ...baseProduct, id: "qa-plain", name: "Lavash" };
const variant = { ...baseProduct, id: "qa-variant", name: "Pizza", variants: [
  { id: "small", name: "Kichik", isDefault: true, sellingPrice: "24000" },
  { id: "large", name: "Katta", isDefault: false, sellingPrice: "36000" },
]};
const modified = { ...baseProduct, id: "qa-modifier", name: "Burger", modifiers: [
  { isRequired: true, minSelect: 1, maxSelect: 1, modifier: { id: "cheese", name: "Pishloq", price: "2000" } },
]};

try {
  for (const [width, touch] of [[320, true], [390, true], [1440, false]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch });
    try {
      await context.addInitScript((sessionUser) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: sessionUser, tokens: { accessToken: "qa-cashier", tokenType: "Bearer" },
        }));
      }, user);
      await context.route("**/api/v1/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        assert.ok(!path.endsWith("/pos/orders") || route.request().method() === "GET", "quantity controls never send an order");
        const data = path.endsWith("/cash-register/shift") ? shift
          : path.endsWith("/pos/catalog") ? {
              branchId: branch.id, categories: [category], products: [plain, variant, modified], paymentMethods: [],
            } : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL("/pos", base).href, { waitUntil: "domcontentloaded" });
      const product = (name) => page.getByRole("button", { name: new RegExp(`^${name}, .*qo'shish$`) });
      const decrement = (name) => page.getByRole("button", { name: `${name}: savatdan bittani ayirish` });
      const tap = (target) => touch ? target.tap() : target.click();
      const lavash = product("Lavash");
      const minus = decrement("Lavash");
      await lavash.waitFor({ timeout: 45_000 });
      assert.equal(await minus.count(), 0);
      await tap(lavash.getByRole("heading", { name: "Lavash" }));
      await minus.waitFor();
      const plus = lavash.locator("[aria-hidden=true]").first();
      await tap(plus);
      const hit = await minus.boundingBox();
      assert.ok(hit && hit.height >= 44 && hit.width >= 44 && hit.x >= 0 && hit.x + hit.width <= width);
      await tap(minus);
      await minus.waitFor();
      await tap(minus);
      await minus.waitFor({ state: "hidden" });

      const dialog = page.getByRole("dialog");
      await tap(product("Pizza"));
      await dialog.getByRole("button", { name: "Qo'shish", exact: true }).click();
      await tap(product("Pizza"));
      await dialog.getByRole("radio", { name: /Katta/ }).check();
      await dialog.getByRole("button", { name: "Qo'shish", exact: true }).click();
      await tap(decrement("Pizza"));
      await dialog.getByRole("heading", { name: /qaysi qatordan/ }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: /Kichik.*1 ta/ }).count(), 1);
      await dialog.getByRole("button", { name: /Katta.*1 ta/ }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => {
        const draft = JSON.parse(sessionStorage.getItem("mazetto.pos.cart.qa-shift") ?? "{}");
        return draft.lines?.length === 1 && draft.lines[0].variantId === "small" && draft.lines[0].quantity === 1;
      });
      await tap(decrement("Pizza"));
      await decrement("Pizza").waitFor({ state: "hidden" });
      assert.equal(await dialog.count(), 0);

      await tap(product("Burger"));
      await dialog.getByText("Pishloq (majburiy)", { exact: true }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Pishloqni kamaytirish" }).isEnabled(), false);
      await dialog.getByRole("button", { name: "Qo'shish", exact: true }).click();
      await tap(decrement("Burger"));
      await decrement("Burger").waitFor({ state: "hidden" });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      assert.deepEqual(errors, []);
      console.log(`${width}px ${touch ? "touch" : "desktop"}: card and plus add, minus has no bubbling, zero hides, chosen variant removed, required modifier preserved`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
