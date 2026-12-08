/* global document, getComputedStyle, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3467");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const baseUser = { id: "qa-staff", branchId: "qa-branch", employeeId: "qa-employee" };
const roles = {
  CASHIER: ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE", "RECEIPT_VIEW"],
  KITCHEN: ["KITCHEN_VIEW"],
  COURIER: ["COURIER_DELIVERY_VIEW"],
};
const shift = {
  id: "qa-shift", shiftNumber: 1, status: "OPEN", openedAt: "2026-12-08T10:00:00Z",
  openingBalance: "0", branch: { id: baseUser.branchId, name: "Menyu sinovi" },
  employee: { id: baseUser.employeeId, firstName: "QA" },
};

async function open(role, width, path) {
  const touch = width < 500;
  const context = await browser.newContext({ viewport: { width, height: 850 }, hasTouch: touch, isMobile: touch });
  await context.addInitScript((sessionUser) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: sessionUser, tokens: { accessToken: "qa-staff", tokenType: "Bearer" },
    }));
  }, { ...baseUser, roles: [role], permissions: roles[role] });
  await context.route("**/api/v1/**", (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    assert.ok(!/\/(?:pos\/orders|payments|cash-register\/transfers)$/.test(endpoint) || request.method() === "GET", `Unexpected mutation through visual control: ${endpoint}`);
    const data = endpoint === "/cash-register/shift" ? shift
      : endpoint === "/cash-register/courier-shift" ? null
      : endpoint === "/shifts" ? [shift]
      : endpoint === "/kitchen/orders" ? { items: [], hasMore: false }
      : endpoint === "/pos/catalog" ? {
          branchId: baseUser.branchId,
          categories: [{ id: "food", name: "Taomlar" }],
          products: [{ id: "lavash", name: "Lavash", categoryId: "food", sellingPrice: "15000", modifiers: [], variants: [] }],
          paymentMethods: [],
        }
      : endpoint === "/courier/tracking/eligible" ? { orderIds: [] }
      : [];
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL(path, base).href, { waitUntil: "domcontentloaded" });
  await page.locator("[data-mz-staff-controls]").waitFor({ timeout: 45_000 });
  return { context, page, errors };
}
async function overflow(page, width) {
  assert.ok(await page.evaluate((limit) => document.documentElement.scrollWidth <= limit + 1, width), "No document overflow");
}
async function filterToggle(button) {
  await button.waitFor();
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  assert.equal(await button.evaluate((node) => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
  await button.click();
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  assert.notEqual(await button.evaluate((node) => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
}
async function selectAt(page, name, current, next, width) {
  const picker = page.getByRole("combobox", { name, exact: true });
  await picker.waitFor();
  await picker.click();
  const list = page.getByRole("listbox");
  const currentOption = list.getByRole("option", { name: current, selected: true, exact: true });
  await currentOption.waitFor();
  assert.equal(await list.getByRole("option", { selected: true }).count(), 1);
  assert.equal(await picker.locator("span").first().evaluate((node) => getComputedStyle(node).opacity), "0", "No duplicate visible selected label");
  const [anchor, panel, row] = await Promise.all([picker.boundingBox(), list.boundingBox(), currentOption.boundingBox()]);
  assert.ok(anchor && panel && row && panel.x >= 7 && panel.x + panel.width <= width - 7);
  assert.ok(panel.y >= 7 && panel.y + panel.height <= 843);
  if (anchor.y >= 8 && anchor.y + anchor.height <= 842) {
    assert.ok(Math.abs(anchor.y + anchor.height / 2 - row.y - row.height / 2) <= 2, "Selected row centered on trigger");
  }
  await list.getByRole("option", { name: next, exact: true }).click();
  await list.waitFor({ state: "hidden" });
  assert.match(await picker.innerText(), new RegExp(next));
}

try {
  for (const width of [320, 390, 1440]) {
    const cashier = await open("CASHIER", width, "/pos");
    try {
      await filterToggle(cashier.page.getByRole("button", { name: "Taomlar", exact: true }));
      await cashier.page.getByRole("button", { name: /^Lavash,/ }).click();
      const minus = await cashier.page.getByRole("button", { name: /Lavash: savatdan/ }).boundingBox();
      assert.ok(minus && minus.width >= 44 && minus.height >= 44);
      await overflow(cashier.page, width);
      assert.deepEqual(cashier.errors, []);
    } finally { await cashier.context.close(); }

    const kitchen = await open("KITCHEN", width, "/kitchen");
    try {
      if (width <= 390) {
        const group = kitchen.page.getByLabel("Oshxona bosqichi", { exact: true });
        const inactive = group.locator("button[aria-pressed=false]").first();
        await inactive.waitFor();
        await filterToggle(group.getByRole("button", { name: (await inactive.innerText()).replace(/\s+/g, " ").trim(), exact: true }));
      }
      await kitchen.page.goto(new URL("/kitchen/history", base).href, { waitUntil: "domcontentloaded" });
      await selectAt(kitchen.page, "Saralash tartibi", "Yangi avval", "Eski avval", width);
      await overflow(kitchen.page, width);
      assert.deepEqual(kitchen.errors, []);
    } finally { await kitchen.context.close(); }

    const courier = await open("COURIER", width, "/courier");
    try {
      await filterToggle(courier.page.getByRole("button", { name: "Tayyor", exact: true }));
      await courier.page.getByRole("button", { name: "Tarix", exact: true }).click();
      await selectAt(courier.page, "Yetkazish holati", "Barcha holatlar", "Kuryer yo'lda", width);
      await courier.page.getByRole("dialog").getByRole("button", { name: "Yopish", exact: true }).click();
      await overflow(courier.page, width);
      assert.deepEqual(courier.errors, []);
    } finally { await courier.context.close(); }
    console.log(`Cashier, kitchen and courier controls verified at ${width}px`);
  }
} finally {
  await browser.close();
}
