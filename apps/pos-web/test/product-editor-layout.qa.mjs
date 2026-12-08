/* global document, localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3462");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname));

const burger = {
  id: "fixture-burger", code: "BURG", name: "Sinov burger", categoryId: "fixture-cat",
  description: "Sinov tavsif", imageUrl: "/brand/mazetto-icon-512.png", preparationTime: 10,
  sellingPrice: "12000", isAvailable: true, isRecommended: false, isCombo: false, sortOrder: 0,
  catalogVisibility: "CANONICAL", printerRouting: "KITCHEN",
  variants: [{ id: "fixture-variant", name: "Asosiy", sellingPrice: "12000", isDefault: true }],
};
const basename = "/admin/products/fixture-burger";

const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

try {
  for (const width of [360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    try {
      await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "fixture-owner", isGlobalScope: true, roles: ["SUPER_ADMIN"], permissions: ["*"] },
        tokens: { accessToken: "fixture-token", tokenType: "Bearer" },
      })));
      let record = burger;
      const writes = [];
      await context.route("**/api/v1/**", (route) => {
        const { pathname } = new URL(route.request().url());
        let data = [];
        if (pathname.endsWith("/menu/products/fixture-burger")) {
          if (route.request().method() === "PATCH") {
            const body = route.request().postDataJSON();
            writes.push(body);
            record = { ...record, name: body.name, variants: record.variants.map((v, i) => ({ ...v, sellingPrice: String(body.variants[i].price) })) };
          }
          data = record;
        } else if (pathname.endsWith("/menu/categories")) data = [{ id: "fixture-cat", name: "Kategoriyam", miniCategories: [] }];
        else if (pathname.endsWith("/menu/products")) data = [record];
        else if (pathname.endsWith("/branches")) data = [{ id: "fixture-br", name: "Sinov filiali", code: "SF" }];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL(basename, origin).href);
      const basic = page.locator("#product-details");
      const name = basic.getByRole("textbox", { name: "Nomi", exact: true });
      const description = basic.getByRole("textbox", { name: "Tavsif", exact: true });
      await name.waitFor({ timeout: 60_000 });
      const box1 = await name.boundingBox();
      const box2 = await description.boundingBox();
      assert.ok(box1 && box2 && box1.width < box2.width);
      const bar = page.locator("[data-product-edit-controls]");
      const save = bar.getByRole("button", { name: "Saqlash", exact: true });
      await save.waitFor({ state: "hidden" });
      assert.equal(await bar.count(), 0);
      assert.equal(await page.getByRole("button", { name: "Orqaga", exact: true }).count(), 0);
      assert.equal(await page.getByRole("link", { name: "Orqaga", exact: true }).count(), 0);
      await page.getByRole("button", { name: "Rasmni kattalashtirish" }).click();
      const imageDialog = page.getByRole("dialog", { name: "Mahsulot rasmi" });
      await imageDialog.getByRole("img", { name: burger.name }).waitFor();
      await page.keyboard.press("Escape");
      await imageDialog.waitFor({ state: "hidden" });

      await name.fill("Sinov burger yangilandi");
      await save.waitFor();
      await page.getByRole("link", { name: "Narx va variantlar", exact: true }).click();
      const price = page.locator("#product-prices").getByRole("spinbutton", { name: "Narx", exact: true });
      await price.fill("16000");
      await save.waitFor();
      await page.locator("#product-details").scrollIntoViewIfNeeded();
      await name.fill(burger.name);
      await save.waitFor(); // Reverting name alone must not hide a changed price.
      await price.fill("12000");
      await save.waitFor({ state: "hidden" });
      assert.equal(writes.length, 0);

      await name.fill("Saqlangan nom");
      await page.evaluate(() => {
        document.activeElement?.blur();
        window.scrollTo(0, 500);
      });
      await page.waitForSelector('[data-product-edit-controls][data-scrolling="true"]', { state: "attached" });
      await page.waitForSelector('[data-product-edit-controls][data-scrolling="false"]', { state: "attached" });
      const productListLink = page.locator("main header nav").getByRole("link", { name: "Mahsulotlar", exact: true });
      await productListLink.click();
      const discard = page.getByRole("dialog", { name: "O'zgarishlarni bekor qilasizmi?" });
      await discard.waitFor();
      await discard.getByRole("button", { name: "Tahrirlashda qolish" }).click();
      await save.waitFor();
      assert.equal(await name.inputValue(), "Saqlangan nom");
      await save.click();
      await save.waitFor({ state: "hidden" });
      assert.equal(writes.length, 1);
      assert.equal(writes[0].name, "Saqlangan nom");
      assert.equal(writes[0].variants[0].price, 12000);
      await name.waitFor();
      await name.fill("Tashlanadigan nom");
      await bar.getByRole("button", { name: "Bekor qilish", exact: true }).click();
      await discard.getByRole("button", { name: /tashlab ketish/ }).click();
      await page.waitForURL((url) => url.pathname === "/admin/products");
      assert.equal(writes.length, 1);
      console.log(`Product editor layout, preview, dirty/revert, scrolling, guarded exit and save passed at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
