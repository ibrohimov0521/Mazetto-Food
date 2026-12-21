/* global document, getComputedStyle, localStorage */
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3473");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname));
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

const categories = Array.from({ length: 23 }, (_, i) => ({
  id: `fixture-cat-${i}`, code: `C-${i}`, name: i === 17 ? "Sharbatlar" : `Sinov toifasi ${i}`,
  isActive: true, sortOrder: i, miniCategories: [],
}));
const product = {
  id: "fixture-product", code: "FIX", name: "Mevali ichimlik", categoryId: categories[17].id,
  category: categories[17], sellingPrice: "12000", isAvailable: true,
  isRecommended: false, isCombo: false, sortOrder: 0, catalogVisibility: "CANONICAL", variants: [],
};

async function fixture(context) {
  await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
    user: { id: "fixture-owner", isGlobalScope: true, roles: ["SUPER_ADMIN"], permissions: ["*"] },
    tokens: { accessToken: "fixture-token", tokenType: "Bearer" },
  })));
  await context.route("**/api/v1/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() !== "GET") return route.fulfill({ status: 405 });
    const data = pathname.endsWith("/menu/categories") ? categories :
      pathname.endsWith("/menu/products") ? [product] : [];
    return route.fulfill({ json: { success: true, data } });
  });
}

try {
  for (const width of [320, 360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 760 }, hasTouch: width < 768 });
    try {
      await fixture(context);
      const page = await context.newPage();
      await page.goto(new URL("/admin/products", origin).href);
      const field = page.getByRole("combobox", { name: "Kategoriya", exact: true });
      await page.locator('[data-mz-aligned-select]').first().waitFor({ timeout: 60_000 });
      const search = page.getByRole("searchbox", { name: "Mahsulotlarni qidirish", exact: true });
      assert.equal(await page.getByRole("link", { name: "Orqaga", exact: true }).count(), 0);
      const controls = await Promise.all([field.boundingBox(), search.locator("..").boundingBox()]);
      const expected = width < 768 ? [34, 34] : [32, 34];
      assert.deepEqual(controls.map((box) => box?.height), expected);
      if (width < 768) {
        const filters = page.getByRole("button", { name: /Qo.shimcha filtrlar/ });
        assert.equal((await filters.boundingBox())?.height, 34);
        assert.equal(await search.evaluate((node) => getComputedStyle(node).fontSize), "16px");
      }
      await field.focus();
      await field.press("Enter");
      const list = page.getByRole("listbox");
      const selected = list.getByRole("option", { selected: true, name: "Barchasi" });
      await selected.waitFor();
      const anchor = await field.boundingBox();
      const row = await selected.boundingBox();
      const popup = await list.boundingBox();
      assert.ok(anchor && row && popup);
      assert.equal(row.height, width < 768 ? 34 : 44);
      assert.ok(Math.abs(anchor.y + anchor.height / 2 - row.y - row.height / 2) <= 2, JSON.stringify({ anchor, row, popup }));
      assert.equal(await field.locator("span").evaluate((node) => getComputedStyle(node).opacity), "0");
      assert.ok(popup.x >= 8 && popup.y >= 8 && popup.x + popup.width <= width - 8 && popup.y + popup.height <= 752);
      assert.ok(await list.evaluate((node) => node.scrollHeight > node.clientHeight));

      if (width === 1440) {
        await list.hover();
        await page.mouse.wheel(0, 220);
        await page.waitForFunction(() => (document.querySelector('[role="listbox"]:popover-open')?.scrollTop ?? 0) > 0);
        assert.equal(await field.getAttribute("aria-expanded"), "true", "wheel should not dismiss");
      }

      await field.press("s");
      await field.press("h");
      const option = list.getByRole("option", { name: "Sharbatlar", exact: true });
      assert.equal(await field.getAttribute("aria-activedescendant"), await option.getAttribute("id"));
      await field.press("Enter");
      await list.waitFor({ state: "hidden" });
      assert.match(await field.innerText(), /Sharbatlar/);
      assert.equal(await field.getAttribute("aria-expanded"), "false");
      await page.getByText(product.name, { exact: true }).first().waitFor();
      if (width < 768) await field.tap();
      else await field.click();
      const current = list.getByRole("option", { selected: true, name: "Sharbatlar" });
      await current.waitFor();
      const [rowAfter, anchorAfter, popupAfter] = await Promise.all([current.boundingBox(), field.boundingBox(), list.boundingBox()]);
      assert.ok(rowAfter && anchorAfter && Math.abs(anchorAfter.y + anchorAfter.height / 2 - rowAfter.y - rowAfter.height / 2) <= 2,
        JSON.stringify({ anchorAfter, rowAfter, popupAfter }));
      if (process.env.MAZ_ADMIN_ARTIFACT_DIR) {
        // Exclude the local-only Next.js developer indicator from the user preview.
        await page.addStyleTag({ content: "nextjs-portal { display: none !important }" });
        await page.screenshot({ path: join(process.env.MAZ_ADMIN_ARTIFACT_DIR, `Mazetto-admin-dropdown-${width}.png`), animations: "disabled" });
      }
      await field.press("Home");
      if (width < 768) await list.getByRole("option", { name: "Sinov toifasi 0", exact: true }).tap();
      else await list.getByRole("option", { name: "Sinov toifasi 0", exact: true }).click();
      await list.waitFor({ state: "hidden" });
      await page.getByText(product.name, { exact: true }).first().waitFor({ state: "hidden" });

      if (process.env.MAZ_ADMIN_ARTIFACT_DIR && width === 360) {
        await page.getByRole("button", { name: "Menyuni ochish" }).click();
        const drawer = page.locator("#admin-sidebar[role=dialog]");
        await drawer.waitFor();
        await page.screenshot({ path: join(process.env.MAZ_ADMIN_ARTIFACT_DIR, "Mazetto-admin-sidebar-360.png"), animations: "disabled" });
        await drawer.getByRole("button", { name: "Menyuni yopish" }).click();
      }
      await page.goto(new URL("/admin/categories", origin).href);
      await page.getByRole("button", { name: "Yangi kategoriya", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: "Yangi kategoriya" });
      const parent = dialog.getByRole("combobox", { name: "Ota kategoriya", exact: true });
      await parent.click();
      const modalList = dialog.getByRole("listbox");
      const modalPopup = await modalList.boundingBox();
      assert.ok(modalPopup && modalPopup.y >= 8 && modalPopup.y + modalPopup.height <= 752);
      await parent.press("End");
      const last = modalList.getByRole("option", { name: "Sinov toifasi 22", exact: true });
      assert.equal(await parent.getAttribute("aria-activedescendant"), await last.getAttribute("id"));
      await parent.press("Escape");
      await modalList.waitFor({ state: "hidden" });
      assert.equal(await dialog.isVisible(), true, "Escape should close only picker");
      await parent.press("Enter");
      await parent.press("End");
      await parent.press("Enter");
      assert.match(await parent.innerText(), /Sinov toifasi 22/);
      await parent.press("Tab");
      assert.equal(await dialog.evaluate((node) => node.contains(document.activeElement)), true);
      await page.keyboard.press("Shift+Tab");
      assert.equal(await parent.evaluate(node => document.activeElement === node),true);
      console.log(`Admin catalog filter, viewport geometry, modal focus/escape and selection passed at ${width}px`);
    } finally {
      await context.close();
    }
  }

  const context = await browser.newContext({ forcedColors: "active" });
  try {
    await fixture(context);
    const page = await context.newPage();
    await page.goto(new URL("/admin/products", origin).href);
    const native = page.getByLabel("Kategoriya", { exact: true });
    await native.locator("option", { hasText: "Sharbatlar" }).waitFor({ state: "attached" });
    assert.equal(await native.evaluate((node) => node.tagName), "SELECT");
    await native.selectOption(categories[17].id);
    assert.equal(await native.inputValue(), categories[17].id);
    console.log("Forced colors retained native selection.");
  } finally {
    await context.close();
  }
} finally {
  await browser.close();
}

