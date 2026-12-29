/* global document, innerWidth, localStorage */
// Browser QA against an isolated loopback app with a synthetic catalog.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3462");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

const categories = [
  { id: "lavash", code: "LAVASH", name: "Lavashlar", sortOrder: 1, isActive: true, _count: { products: 25, children: 1 } },
  { id: "veggie", parentId: "lavash", code: "VEGGIE", name: "Sabzavotli", sortOrder: 2, isActive: true, _count: { products: 0, children: 0 } },
  { id: "drink", code: "DRINKS", name: "Ichimliklar", sortOrder: 3, isActive: false, _count: { products: 1 } },
];
async function setup(width, editable = true) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768, isMobile: width < 768 });
  await context.addInitScript((edit) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
    user: { id: "local-catalog", isGlobalScope: true, roles: edit ? ["SUPER_ADMIN"] : [],
      permissions: edit ? ["*"] : ["MENU_VIEW", "ADMIN_ACCESS"] },
    tokens: { accessToken: "qa-catalog-only", tokenType: "Bearer" },
  })), editable);
  let products = Array.from({ length: 26 }, (_, index) => ({
    id: "demo-" + index, updatedAt: "2026-12-29T10:00:00.000Z", categoryId: index < 25 ? "lavash" : "drink",
    name: index < 25 ? "Sinov Lavash " + (index + 1) : "Ichimlik",
    code: "QA_" + index, sellingPrice: "36000", isAvailable: index !== 1, sortOrder: index,
    catalogVisibility: "CANONICAL", category: index < 25 ? categories[0] : categories[2], variants: [],
  }));
  const writes = [];
  let failOne = true;
  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    let data = [];
    if (path.endsWith("/menu/categories")) data = categories;
    if (path.endsWith("/menu/products")) data = products;
    const productId = /\/menu\/products\/(demo-\d+)(?:\/restore)?$/.exec(path)?.[1];
    if (productId) {
      if (req.method() === "DELETE" || req.method() === "PATCH") {
        writes.push({ id: productId, method: req.method() });
        if (productId === "demo-2" && failOne) {
          failOne = false;
          return route.fulfill({ status: 503, json: { success: false, message: "QA xatosi" } });
        }
        products = products.map((item) => item.id === productId ? { ...item, isAvailable: req.method() === "PATCH" } : item);
      }
      data = products.find((item) => item.id === productId);
    }
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("Catalog fixture page error:", error));
  await page.goto(new URL("/admin/products", base).href, { waitUntil: "domcontentloaded" });
  await page.getByText("26 / 26 ta mahsulot", { exact: true }).waitFor({ timeout: 45_000 });
  return { page, context, writes };
}

async function assertNoOverflow(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
}

try {
  for (const width of [320, 390, 1440]) {
    const { page, context, writes } = await setup(width);
    try {
      await assertNoOverflow(page);
      const search = page.getByRole("searchbox", { name: "Mahsulotlarni qidirish" });
      await search.fill("Lavash");
      const all = page.getByRole("checkbox", { name: "Filtrdagi barchasini belgilash (25)" });
      await all.check();
      await page.getByText("25 ta tanlandi", { exact: true }).waitFor();
      const combo = page.getByRole("combobox", { name: "Tanlangan mahsulotlar uchun ommaviy amal" });
      await combo.click();
      await page.getByRole("option", { name: "Menyudan olish", exact: true }).click();
      await page.getByRole("button", { name: "Qo‘llash", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("heading", { name: "24 ta mahsulot menyudan olinsinmi?" }).waitFor();
      await dialog.getByRole("button", { name: "Bekor qilish" }).click();
      assert.equal(writes.length, 0);
      await search.fill("Sinov Lavash 3");
      assert.equal(await page.getByText("25 ta tanlandi", { exact: true }).count(), 0);
      await page.getByRole("checkbox", { name: "Filtrdagi barchasini belgilash (1)" }).check();
      await combo.click();
      await page.getByRole("option", { name: "Menyudan olish", exact: true }).click();
      await page.getByRole("button", { name: "Qo‘llash", exact: true }).click();
      await dialog.getByRole("button", { name: "Menyudan olish", exact: true }).click();
      await page.getByText(/0 ta bajarildi, 1 ta bajarilmadi/).waitFor();
      assert.equal(await page.getByText("1 ta tanlandi", { exact: true }).isVisible(), true);
      await page.getByRole("button", { name: "Qo‘llash", exact: true }).click();
      await dialog.getByRole("button", { name: "Menyudan olish", exact: true }).click();
      await page.getByText("1 ta mahsulot menyudan olindi.", { exact: true }).waitFor();
      assert.deepEqual(writes, [{ id: "demo-2", method: "DELETE" }, { id: "demo-2", method: "DELETE" }]);
      await search.fill("");
      if (width < 768) {
        const tile = page.locator("[data-admin-product-tile]").first();
        const checkbox = tile.getByRole("checkbox");
        const box = await tile.boundingBox();
        const hit = await checkbox.locator("xpath=ancestor::label").boundingBox();
        assert.ok(box.height <= 175 && hit.height >= 44 && hit.width >= 44 && hit.y < box.y + 6, "Compact top-corner selection with 44px target");
        await checkbox.check();
        assert.ok(page.url().endsWith("/admin/products"));
        await tile.getByRole("button", { name: "Sinov Lavash 1 - amallar" }).click();
        await dialog.getByRole("button", { name: "Menyudan olish", exact: true }).click();
        await dialog.getByRole("heading", { name: /Sinov Lavash 1 menyudan/ }).waitFor();
        await dialog.getByRole("button", { name: "Bekor qilish" }).click();
        assert.equal(writes.length, 2);
        await tile.getByRole("link", { name: "Sinov Lavash 1 - tahrirlash", exact: true }).click();
      } else {
        await page.getByRole("link", { name: "Sinov Lavash 1", exact: true }).click();
      }
      await page.waitForURL("**/admin/products/demo-0");
      await page.goto(new URL("/admin/categories", base).href, { waitUntil: "domcontentloaded" });
      await page.getByText("3 ta kategoriya · 2 ta faol").waitFor({ timeout: 45_000 });
      assert.equal(await page.getByRole("checkbox").count(), 0);
      await assertNoOverflow(page);
      if (width < 768) {
        const row = page.locator("[data-admin-category-compact]").getByRole("listitem").first();
        assert.ok((await row.boundingBox()).height <= 60, "Category rows fit dense mobile list");
        await row.getByRole("button", { name: "Lavashlar – tafsilot va amallar" }).click();
        assert.equal(await dialog.getByRole("link", { name: "Mahsulotlar" }).getAttribute("href"), "/admin/products?categoryId=lavash");
        await dialog.getByRole("button", { name: "Tahrirlash", exact: true }).click();
        await dialog.getByRole("heading", { name: /Lavashlar [—–-] tahrirlash/ }).waitFor();
        await dialog.getByRole("button", { name: "Bekor qilish" }).click();
      }
      console.log(width + "px: product tap, scoped bulk, retry and dense category list passed");
    } finally {
      await context.close();
    }
  }
  const { page, context } = await setup(390, false);
  try {
    assert.equal(await page.getByRole("checkbox").count(), 0);
    assert.equal(await page.getByRole("button", { name: /Lavash 1 - amallar/ }).count(), 0);
  } finally {
    await context.close();
  }
} finally {
  await browser.close();
}
