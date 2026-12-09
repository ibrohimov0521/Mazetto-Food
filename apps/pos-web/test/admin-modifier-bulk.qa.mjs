/* global document, innerWidth, localStorage */
// Playwright fixture QA. The allowlisted loopback origin and routed API keep writes synthetic.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3462");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

async function setup(width, canEdit) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768,
  });
  await context.addInitScript((edit) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: {
        id: "qa-modifiers", isGlobalScope: true, roles: edit ? ["SUPER_ADMIN"] : [],
        permissions: edit ? ["*"] : ["MENU_VIEW", "ADMIN_ACCESS"],
      },
      tokens: { accessToken: "qa-modifiers-only", tokenType: "Bearer" },
    }));
  }, canEdit);
  let modifiers = [
    { id: "pepper-a", name: "Pepper A", code: "PEPPER_A", price: "3000", isActive: true, sortOrder: 1, _count: { products: 12 } },
    { id: "pepper-b", name: "Pepper B", code: "PEPPER_B", price: "4000", isActive: true, sortOrder: 2, _count: { products: 4 } },
    { id: "cheese", name: "Cheese", code: "CHEESE", price: "0", isActive: false, sortOrder: 3, _count: { products: 0 } },
  ];
  const writes = [];
  let failB = true;
  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "PATCH" && path.includes("/menu/modifiers/")) {
      const id = path.split("/").pop();
      const body = req.postDataJSON();
      writes.push({ id, body });
      if (id === "pepper-b" && failB) {
        return route.fulfill({ status: 503, json: { success: false, message: "QA failure" } });
      }
      modifiers = modifiers.map((row) => row.id === id ? { ...row, ...body } : row);
      return route.fulfill({ json: { success: true, data: modifiers.find((row) => row.id === id) } });
    }
    let data = [];
    if (path.endsWith("/menu/modifiers")) data = modifiers;
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await context.newPage();
  await page.goto(new URL("/admin/modifiers", base).href, { waitUntil: "domcontentloaded" });
  const search = page.getByRole("searchbox", { name: "Qo'shimchalarni qidirish" });
  await search.waitFor({ timeout: 45_000 });
  await page.getByText("Pepper A", { exact: true }).filter({ visible: true }).waitFor();
  return { context, page, search, writes, allowRetry: () => { failB = false; } };
}

try {
  for (const width of [320, 390, 1440]) {
    const { context, page, search, writes, allowRetry } = await setup(width, true);
    try {
      const list = page.locator("#admin-modifier-list");
      const widthBefore = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      assert.ok(widthBefore, "No initial horizontal overflow at " + width);
      const all = list.getByRole("checkbox", { name: "Barchasini belgilash", exact: true });
      await all.check();
      assert.ok(await list.getByText("3 ta tanlandi", { exact: true }).isVisible());
      const deactivate = list.getByRole("button", { name: "Nofaol qilish", exact: true });
      await deactivate.click();
      let dialog = page.getByRole("dialog");
      assert.ok(await dialog.getByText(/2 ta qo.*shimchaning holati/).isVisible());
      await dialog.getByRole("button", { name: "Bekor qilish", exact: true }).click();
      assert.equal(writes.length, 0, "Cancel does not mutate");
      await search.fill("Pepper");
      assert.ok(!await list.getByText("3 ta tanlandi", { exact: true }).isVisible(), "Filter drops previous selections");
      const filteredAll = list.getByRole("checkbox", { name: "Filtrdagi barchasini belgilash", exact: true });
      await filteredAll.check();
      assert.ok(await list.getByText("2 ta tanlandi", { exact: true }).isVisible());
      assert.equal(await list.getByRole("button", { name: "Butunlay o'chirish", exact: true }).count(), 0, "Linked add-ons are never eligible for permanent delete");
      await deactivate.click();
      dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Nofaol qilish", exact: true }).click();
      await list.getByRole("status").filter({ hasText: /1 ta yangilandi. 1 ta/ }).waitFor();
      assert.deepEqual(writes, [
        { id: "pepper-a", body: { isActive: false } },
        { id: "pepper-b", body: { isActive: false } },
      ]);
      assert.equal(await filteredAll.evaluate((input) => input.indeterminate), true);
      await list.getByText("1 ta tanlandi", { exact: true }).waitFor();
      allowRetry();
      await deactivate.click();
      await page.getByRole("dialog").getByRole("button", { name: "Nofaol qilish", exact: true }).click();
      await list.getByRole("status").filter({ hasText: /1 ta yangilandi/ }).waitFor();
      assert.equal(writes.length, 3);
      assert.equal(writes[2].id, "pepper-b");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (width < 768) {
        const row = list.locator("li").filter({ hasText: "Pepper A", visible: true });
        const box = await row.boundingBox();
        assert.ok(box && box.height <= 88, "Mobile modifier is a compact row");
        const checkboxBox = await row.locator("label").boundingBox();
        assert.ok(checkboxBox && checkboxBox.width >= 44 && checkboxBox.height >= 44);
      }
      console.log("Bulk modifiers:", width, "px OK");
    } finally {
      await context.close();
    }
  }
  const readOnly = await setup(390, false);
  try {
    const list = readOnly.page.locator("#admin-modifier-list");
    assert.equal(await list.getByRole("checkbox").count(), 0);
    assert.equal(await list.getByRole("button", { name: /nofaol qilish|faollashtirish/i }).count(), 0);
    assert.equal(readOnly.writes.length, 0);
    console.log("Bulk modifiers: view-only permissions OK");
  } finally {
    await readOnly.context.close();
  }
} finally {
  await browser.close();
}
