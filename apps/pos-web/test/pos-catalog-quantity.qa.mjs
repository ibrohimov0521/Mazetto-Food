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
const category = { id: "qa-menu", name: "Asosiy taomlar" };
const drinks = { id: "qa-drinks", name: "Ichimliklar" };
const empty = { id: "qa-empty", name: "Bo‘sh toifa" };
const baseProduct = { categoryId: category.id, isCombo: false, modifiers: [], variants: [], sellingPrice: "12000" };
const plain = { ...baseProduct, id: "qa-plain", name: "Lavash" };
const variant = { ...baseProduct, id: "qa-variant", name: "Pizza", variants: [
  { id: "small", name: "Kichik", isDefault: true, sellingPrice: "24000" },
  { id: "large", name: "Katta", isDefault: false, sellingPrice: "36000" },
]};
const cola = { ...baseProduct, categoryId: drinks.id, id: "qa-cola", name: "Cola" };
const other = { ...baseProduct, categoryId: "unlisted", id: "qa-other", name: "Sovg‘a" };
const modified = { ...baseProduct, id: "qa-modifier", name: "Burger", modifiers: [
  { isRequired: true, minSelect: 1, maxSelect: 1, modifier: { id: "cheese", name: "Pishloq", price: "2000" } },
  { isRequired: false, minSelect: 0, maxSelect: 1, modifier: { id: "no-cucumber", name: "Bodiringsiz", price: "0" } },
  { isRequired: false, minSelect: 0, maxSelect: 3, modifier: { id: "sauce", name: "Sous", price: "1000" } },
]};

try {
  for (const [width, height, touch] of [[320, 720, true], [390, 844, true], [800, 560, false], [1024, 640, false], [1200, 750, false], [1440, 900, false]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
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
              branchId: branch.id, categories: [category, drinks, empty], products: [cola, plain, other, variant, modified], paymentMethods: [],
            } : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL("/pos", base).href, { waitUntil: "domcontentloaded" });
      const product = (name) => page.getByRole("button", { name: new RegExp(`^${name}, .*qo'shish$`) });
      const decrement = (name) => page.getByRole("button", { name: `${name}: savatdan bittani ayirish` });
      const increment = (name) => page.getByRole("button", { name: `${name}: savatga bittani qo'shish` });
      const quantity = (name) => page.getByRole("group", { name: `${name}: savat miqdori` }).locator("output");
      const waitForQuantity = async (name, count) => {
        await page.getByRole("group", { name: `${name}: savat miqdori` }).locator("output").filter({ hasText: new RegExp(`^${count}$`) }).waitFor();
      };
      const tap = (target) => touch ? target.tap() : target.click();
      const lavash = product("Lavash");
      const minus = decrement("Lavash");
      await lavash.waitFor({ timeout: 45_000 });
      assert.deepEqual(
        await page.locator('[class*="posCategoryHeading"]').allTextContents(),
        ["Asosiy taomlar", "Ichimliklar", "Boshqa mahsulotlar"],
      );
      assert.deepEqual(await page.locator('[class*="productInfo"] h3').allTextContents(), ["Lavash", "Pizza", "Burger", "Cola", "Sovg‘a"]);
      await tap(page.getByRole("button", { name: "Ichimliklar", exact: true }));
      assert.deepEqual(await page.locator('[class*="productInfo"] h3').allTextContents(), ["Cola"]);
      await tap(page.getByRole("button", { name: "Barchasi", exact: true }));
      const search = page.getByLabel("Mahsulot qidirish");
      await search.fill("cola");
      assert.deepEqual(await page.locator('[class*="posCategoryHeading"]').allTextContents(), ["Ichimliklar"]);
      assert.deepEqual(await page.locator('[class*="productInfo"] h3').allTextContents(), ["Cola"]);
      await search.fill("");
      const plus = increment("Lavash");
      assert.equal(await minus.count(), 0);
      await tap(plus);
      await waitForQuantity("Lavash", 1);
      // Read the three painted boxes in the same frame immediately after a tap.
      const [left, count, right] = await page.getByRole("group", { name: "Lavash: savat miqdori" })
        .evaluate(group => [...group.children].map(element => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        }));
      assert.ok(left && count && right);
      assert.equal(left.x + left.width, count.x);
      assert.equal(count.x + count.width, right.x);
      assert.equal(left.y, right.y);
      assert.ok(left.height >= 44 && left.width >= 44 && right.height >= 44 && right.width >= 44);
      assert.ok(left.x >= 0 && right.x + right.width <= width);
      assert.equal(count.height, 36, "counter face is uniform inside the 44px controls");
      await tap(lavash.getByRole("heading", { name: "Lavash" }));
      await waitForQuantity("Lavash", 2);
      await tap(plus);
      await waitForQuantity("Lavash", 3);
      await tap(minus);
      await waitForQuantity("Lavash", 2);
      await tap(minus);
      await waitForQuantity("Lavash", 1);
      if (touch) {
        await tap(minus);
      } else {
        await minus.focus();
        await minus.press("Enter");
        assert.equal(await plus.evaluate((el) => el === document.activeElement), true);
      }
      await minus.waitFor({ state: "hidden" });
      assert.equal(await quantity("Lavash").count(), 0);
      assert.equal(await plus.count(), 1);

      const dialog = page.getByRole("dialog");
      await tap(product("Pizza"));
      await dialog.getByRole("button", { name: "Qo'shish", exact: true }).click();
      await tap(product("Pizza"));
      await dialog.getByRole("radio", { name: /Katta/ }).check();
      await dialog.getByRole("button", { name: "Qo'shish", exact: true }).click();
      await waitForQuantity("Pizza", 2);
      await tap(decrement("Pizza"));
      await dialog.getByRole("heading", { name: /qaysi qatordan/ }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: /Kichik.*1 ta/ }).count(), 1);
      await dialog.getByRole("button", { name: /Katta.*1 ta/ }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => {
        const draft = JSON.parse(sessionStorage.getItem("mazetto.pos.cart.qa-shift") ?? "{}");
        return draft.lines?.length === 1 && draft.lines[0].variantId === "small" && draft.lines[0].quantity === 1;
      });
      await waitForQuantity("Pizza", 1);
      await tap(decrement("Pizza"));
      await decrement("Pizza").waitFor({ state: "hidden" });
      assert.equal(await dialog.count(), 0);

      await tap(product("Burger"));
      const required = dialog.getByRole("checkbox", { name: /Pishloq/ });
      await required.waitFor();
      assert.equal(await required.isChecked(), true);
      assert.equal(await required.isEnabled(), false);
      const withoutCucumber = dialog.getByRole("checkbox", { name: /Bodiringsiz/ });
      assert.equal(await withoutCucumber.isChecked(), false);
      assert.equal(await dialog.getByRole("button", { name: /Bodiringsiz/ }).count(), 0);
      await withoutCucumber.check();
      await withoutCucumber.uncheck();
      await withoutCucumber.check();
      await dialog.getByRole("button", { name: /Sousni ko.paytirish/ }).click();
      await dialog.getByRole("button", { name: /Sousni ko.paytirish/ }).click();
      await dialog.getByRole("button", { name: "Qo'shish", exact: true }).click();
      await page.waitForFunction(() => {
        const line = JSON.parse(sessionStorage.getItem("mazetto.pos.cart.qa-shift") ?? "{}").lines?.[0];
        const extras = line?.modifierQuantities;
        return extras?.["no-cucumber"] === 1 && extras.sauce === 2 && extras.cheese === 1;
      });
      await tap(decrement("Burger"));
      await decrement("Burger").waitFor({ state: "hidden" });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      if (!touch) {
        const checkout = await page.getByRole("button", { name: /To.lovga o.tish/i }).boundingBox();
        assert.ok(checkout && checkout.y >= 0 && checkout.y + checkout.height <= height + 1, `checkout button stays inside ${width}x${height}: ${JSON.stringify(checkout)}`);
      }
      assert.deepEqual(errors, []);
      console.log(`${width}x${height} ${touch ? "touch" : "desktop"}: grouped catalog, filters, cart steps, no horizontal overflow, desktop checkout fits`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
