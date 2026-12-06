import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const baseUrl = process.env.POS_WEB_URL ?? "http://localhost:3001";
const categories = [
  { id: "food", parentId: null, code: "FOOD", name: "Taomlar", description: "Asosiy taomlar", imageUrl: null, isActive: true, sortOrder: 0, _count: { products: 0, children: 1 } },
  { id: "lavash", parentId: "food", code: "LAVASH", name: "Lavashlar", description: "Lavash turlari", imageUrl: null, isActive: true, sortOrder: 0, _count: { products: 1, children: 0 } },
];
const modifiers = [
  { id: "sauce", code: "SAUCE", name: "Achchiq sous", description: "Uy sousi", price: "3000", isActive: true, sortOrder: 0, _count: { products: 1 } },
];
const product = {
  id: "product-1", categoryId: "lavash", code: "BIG_LAVASH", name: "Kurinny Big Lavash", description: "Katta lavash", imageUrl: null,
  preparationTime: 12, sellingPrice: "42000", costPrice: "21000", isAvailable: true, isRecommended: true, isCombo: false, sortOrder: 1,
  catalogVisibility: "CANONICAL",
  variants: [{ id: "variant-1", code: "MAIN", name: "Asosiy", sellingPrice: "42000", costPrice: "21000", isDefault: true, isAvailable: true, sortOrder: 0 }],
  modifiers: [{ isRequired: true, minSelect: 1, maxSelect: 2, sortOrder: 0, modifier: modifiers[0] }],
  bundleItems: [], branchAvailabilities: [],
};
const drinkCategory = { id: "beverages", parentId: null, code: "DRINKS", name: "Ichimliklar", imageUrl: null, isActive: true, sortOrder: 2, _count: { products: 1, children: 0 } };
categories.push(drinkCategory);
const products = Array.from({ length: 29 }, (_, index) => {
  const isDrink = index === 1;
  const category = isDrink ? drinkCategory : categories[1];
  return {
    ...product,
    id: `product-${index + 1}`,
    code: index === 0 ? product.code : `QA-${index + 1}`,
    name: index === 0 ? product.name : isDrink ? "Anor sharbati" : `Sinov mahsuloti ${index + 1}`,
    categoryId: category.id,
    category,
    isCombo: index === 2,
    isAvailable: index !== 1,
  };
});
const branch = { id: "qa-branch", code: "SRG", name: "MAZETTO Sergeli" };

if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname)) throw new Error("Isolated local preview required");
const executablePath = process.env.QA_BROWSER_EXECUTABLE;
const output = process.env.QA_CATALOG_SCREENSHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
try {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
    { width: 360, height: 780 },
    { width: 320, height: 700 },
  ]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa-admin", email: "qa@local.preview", roles: ["SUPER_ADMIN"], permissions: ["*"], branchId: "qa-branch" },
        tokens: { accessToken: "qa", refreshToken: "qa", tokenType: "Bearer" },
      }));
    });
    const fulfill = (route, data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    await page.route("**/api/v1/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/menu/categories")) return fulfill(route, categories);
      if (url.pathname.endsWith("/menu/modifiers")) return fulfill(route, modifiers);
      if (url.pathname.endsWith("/menu/products/product-1")) return fulfill(route, product);
      if (url.pathname.endsWith("/menu/products")) return fulfill(route, products);
      if (url.pathname.endsWith("/homepage/hero-slides")) return fulfill(route, [{ id: "qa-slide", title: "Sinov slaydi", isActive: true, sortOrder: 0 }]);
      if (url.pathname.endsWith("/homepage/promotions")) return fulfill(route, [{ id: "qa-promo", title: "Sinov aksiyasi", isActive: true, sortOrder: 0 }]);
      if (url.pathname.endsWith("/homepage/sections")) return fulfill(route, { sections: { recommended: ["product-1"] }, categories, products });
      if (url.pathname.endsWith("/recipes")) return fulfill(route, [{
        id: "qa-recipe", variantId: "variant-1",
        variant: { id: "variant-1", name: "Asosiy", product: { id: "product-1", name: product.name } },
        items: [{ id: "qa-component", quantity: "50", unit: "GRAM", ingredient: { id: "qa-ingredient", name: "Pomidor", unit: "GRAM" } }],
      }]);
      if (url.pathname.endsWith("/inventory/ingredients")) return fulfill(route, [{ id: "qa-ingredient", name: "Pomidor", unit: "GRAM", costPerUnit: "100" }]);
      if (url.pathname.endsWith("/branches")) return fulfill(route, [branch]);
      return fulfill(route, []);
    });

    await page.goto(`${baseUrl}/admin/products`, { waitUntil: "domcontentloaded" });
    if (viewport.width < 768) {
      const tile = page.locator("[data-admin-product-tile]");
      await tile.first().waitFor();
      assert.equal(await tile.count(), 24);
      const first = await tile.nth(0).boundingBox();
      const second = await tile.nth(1).boundingBox();
      assert.equal(first.y, second.y, "First two products share one row");
      assert.ok(second.x > first.x, "Second tile occupies the other column");
      if (viewport.width >= 360) assert.ok(first.y + first.height <= viewport.height - 16, "First full product card is above fold");
      if (output) await page.screenshot({ path: join(output, `catalog-${viewport.width}.png`) });
      const archive = tile.first().getByRole("button", { name: /menyudan vaqtincha olib qo‘yish/ });
      const archiveBox = await archive.boundingBox();
      assert.ok(archiveBox.height >= 44 && archiveBox.width >= (viewport.width >= 360 ? 40 : 36), "Actions keep a usable touch target");
      await tile.first().getByRole("checkbox").check();
      await page.getByRole("button", { name: "1 ta tanlanganini o'chirish" }).waitFor();
      await tile.first().getByRole("checkbox").uncheck();
      await archive.click();
      await page.getByRole("dialog").getByRole("button", { name: "Bekor qilish" }).click();
      await page.getByRole("button", { name: /Yana ko‘rsatish/ }).click();
      assert.equal(await tile.count(), products.length);
      await page.getByRole("button", { name: /Qo‘shimcha filtrlar/ }).click();
      await page.getByLabel("Holat", { exact: true }).selectOption("ARCHIVED");
      assert.equal(await tile.count(), 1);
      assert.match(await tile.first().innerText(), /Anor sharbati/);
    } else {
      const table = page.getByRole("table", { name: "Mahsulotlar ro'yxati" });
      await table.getByText(product.name, { exact: true }).waitFor();
      const rows = table.locator("tbody tr");
      assert.equal(await rows.count(), products.length);
      if (output) await page.screenshot({ path: join(output, `catalog-${viewport.width}.png`) });
      const visibleRows = await rows.evaluateAll((list) => list.filter((row) => row.getBoundingClientRect().bottom < innerHeight - 10).length);
      if (viewport.width >= 1200) {
        assert.ok(visibleRows >= 6, `At least six fully visible desktop rows, got ${visibleRows}`);
        assert.equal((await rows.first().boundingBox()).height <= 80, true);
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    await page.goto(`${baseUrl}/admin/categories`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Kategoriyalar", exact: true }).waitFor();
    const childCode = page.locator("p:visible", { hasText: "Quyi bo'lim · LAVASH" }).first();
    await childCode.waitFor();
    const childIndent = await childCode.locator("..").evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingLeft));
    assert.ok(childIndent > 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.locator('button[aria-label="Lavashlar — tahrirlash"]:visible').click();
    const categoryDialog = page.getByRole("dialog");
    assert.equal(await categoryDialog.getByLabel("Ota kategoriya").inputValue(), "food");
    await categoryDialog.getByRole("button", { name: "Bekor qilish" }).click();

    await page.goto(`${baseUrl}/admin/modifiers`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1, name: "Qo'shimchalar", exact: true }).waitFor();
    await page.getByRole("button", { name: "Yangi qo'shimcha" }).click();
    const modifierDialog = page.getByRole("dialog");
    await modifierDialog.getByLabel("Tavsif").waitFor();
    await modifierDialog.getByLabel("Saralash tartibi").waitFor();
    await modifierDialog.getByRole("checkbox", { name: "Faol" }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await modifierDialog.getByRole("button", { name: "Bekor qilish" }).click();

    await page.goto(`${baseUrl}/admin/products/product-1`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Asosiy ma'lumot" }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Majburiy" }).isChecked(), true);
    assert.equal(await page.getByLabel("Eng kam").inputValue(), "1");
    assert.equal(await page.getByLabel("Eng ko'p").inputValue(), "2");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.getByRole("checkbox", { name: "Set mahsuloti", exact: true }).check();
    await page.getByRole("heading", { name: "Set tarkibi", exact: true }).waitFor();
    await page.getByRole("button", { name: "Mahsulot qo‘shish", exact: true }).click();
    const setPicker = page.getByRole("dialog", { name: "Setga mahsulot qo‘shish" });
    const setTiles = setPicker.locator("[data-catalog-tile]");
    await setTiles.first().waitFor();
    if (viewport.width < 768) {
      assert.equal((await setTiles.nth(0).boundingBox()).y, (await setTiles.nth(1).boundingBox()).y);
      assert.ok(await setPicker.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1));
    }
    await setPicker.getByRole("button", { name: "Yopish", exact: true }).click();

    await page.goto(`${baseUrl}/admin/homepage`, { waitUntil: "domcontentloaded" });
    await page.getByText("Sinov slaydi", { exact: true }).filter({ visible: true }).first().waitFor();
    await page.getByRole("tab", { name: "Kategoriyalar va mahsulotlar", exact: true }).click();
    await page.getByLabel("Bo‘lim", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Mahsulot qo‘shish", exact: true }).click();
    const homePicker = page.getByRole("dialog", { name: "Mahsulotlarni tanlash" });
    await homePicker.locator("[data-catalog-tile]").first().waitFor();
    assert.ok(await homePicker.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1));
    await homePicker.getByRole("button", { name: "Yopish", exact: true }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    await page.goto(`${baseUrl}/admin/recipes`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Retsept tarkibi", exact: true }).waitFor();
    await page.getByText("Pomidor", { exact: true }).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    console.log(`admin catalog ${viewport.width}: product grid/table, filters, selection, modal, categories, modifiers, editor, set picker, homepage picker, recipe passed`);
    await page.close();
  }
} finally {
  await browser.close();
}
