/* global document, getComputedStyle, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3462");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const category = { id: "food", code: "FOOD", name: "Taomlar", sortOrder: 0, isActive: true };
const variant = { id: "variant", name: "Asosiy", sellingPrice: "15000", isDefault: true };
const product = {
  id: "lavash", code: "LAV", name: "Sinov lavashi", categoryId: "food", category,
  sellingPrice: "15000", catalogVisibility: "CANONICAL", isAvailable: true, sortOrder: 0,
  modifiers: [], variants: [variant],
};
const branch = { id: "qa-branch", name: "Sinov filial", code: "QA" };
const employee = { id: "qa-employee", branchId: branch.id, employeeCode: "K-01", status: "ACTIVE", branch };
const shift = {
  id: "qa-shift", shiftNumber: 1, status: "OPEN", type: "CASHIER", openedAt: "2026-12-08T10:00:00Z",
  openingBalance: "0", branch, employee,
};
const table = {
  id: "qa-table", branchId: branch.id, name: "Sinov stoli", number: 1, capacity: 2,
  status: "OCCUPIED", orders: [{
    id: "qa-table-order", version: 1, orderNumber: "QA-1", status: "NEW",
    total: "0", items: [], createdAt: shift.openedAt,
  }],
};
const definitions = {
  SUPER_ADMIN: ["*"],
  CASHIER: ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE", "RECEIPT_VIEW"],
  KITCHEN: ["KITCHEN_VIEW"],
  COURIER: ["COURIER_DELIVERY_VIEW"],
  WAITER: ["TABLE_VIEW", "MENU_VIEW"],
};

async function prepare(role, width) {
  const touch = width < 500;
  const context = await browser.newContext({ viewport: { width, height: 850 }, hasTouch: touch, isMobile: touch });
  const user = {
    id: "qa-staff", branchId: branch.id, employeeId: employee.id, roles: [role],
    permissions: definitions[role], isGlobalScope: role === "SUPER_ADMIN",
  };
  await context.addInitScript((u) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
    user: u, tokens: { accessToken: "qa-staff", tokenType: "Bearer" },
  })), user);
  await context.route("**/api/v1/**", (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ status: 405 });
    const { pathname, searchParams } = new URL(route.request().url());
    const path = pathname.replace(/^\/api\/v1/, "");
    const staff = { id: "one", displayName: "Sinov kassir", email: "test@example.invalid", roles: [], employee, isActive: true };
    const staffQuery = (searchParams.get("search") ?? "").toLowerCase();
    const data = {
      "/staff/directory": { items: !staffQuery || staff.displayName.toLowerCase().includes(staffQuery) ? [staff] : [], hasMore: false },
      "/staff/directory/options": { branches: [branch], roles: [] },
      "/cash-register/shift": shift,
      "/cash-register/shifts": [shift],
      "/cash-register/courier-shift": null,
      "/courier/tracking/eligible": { orderIds: [] },
      "/kitchen/orders": { items: [], hasMore: false },
      "/menu/categories": [category],
      "/menu/products": [product],
      "/payments/methods": [{ code: "CASH", name: "Naqd" }],
      "/pos/catalog": { branchId: branch.id, categories: [category], products: [product], paymentMethods: [] },
      "/shifts": [shift],
      "/tables": [table],
      "/tables/qa-table": table,
      "/staff": [{ id: "one", displayName: "Sinov kassir", email: "test@example.invalid", roles: [], employee, isActive: true }],
    }[path];
    return route.fulfill({ json: { success: true, data: data === undefined ? [] : data } });
  });
  return context;
}

async function open(page, path) {
  console.log(`Checking ${path}`);
  await page.goto(new URL(path, origin).href, { waitUntil: "domcontentloaded" });
}

async function search(root, name, value = "1234567890-uzun-qidiruv-matni") {
  const box = root.getByRole("searchbox", { name, exact: true });
  await box.waitFor({ timeout: 40_000 });
  const wrap = box.locator("..");
  const measure = () => wrap.evaluate((node) => {
    const icon = node.querySelector(".mz-search-icon")?.getBoundingClientRect();
    const input = node.querySelector("input")?.getBoundingClientRect();
    const clear = node.querySelector(".mz-search-clear")?.getBoundingClientRect();
    return {
      icon: icon ? { right: icon.right, width: icon.width } : null,
      input: input ? { left: input.left, right: input.right, width: input.width } : null,
      clear: clear ? { left: clear.left, width: clear.width } : null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      focus: getComputedStyle(node).outlineStyle,
    };
  });
  const assertBounds = (m) => {
    assert.ok(m.icon && m.input && m.icon.width >= 16 && m.input.width > 20 && m.icon.right + 3 <= m.input.left, JSON.stringify(m));
    if (m.clear) assert.ok(m.clear.left >= m.input.right + 3);
    assert.ok(m.overflow <= 1, JSON.stringify(m));
  };
  assertBounds(await measure());
  await box.fill(value);
  assert.equal(await box.inputValue(), value);
  const typed = await measure();
  assertBounds(typed);
  assert.equal(typed.focus, "solid");
  return box;
}

try {
  for (const width of [320, 390, 1440]) {
    const admin = await prepare("SUPER_ADMIN", width);
    try {
      const page = await admin.newPage();
      await open(page, "/admin/staff");
      const staffSearch = await search(page, "Xodimlarni qidirish", "Sinov");
      await page.getByText("Sinov kassir", { exact: true }).filter({ visible: true }).first().waitFor();
      await staffSearch.fill("missing fixture");
      await page.getByText("Sinov kassir", { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Qidiruvni tozalash", exact: true }).click();
      assert.equal(await staffSearch.inputValue(), "");
      assert.equal(await staffSearch.evaluate((input) => input === document.activeElement), true);
      const filters = page.locator(".mz-staff-directory-filters > details");
      const [inputRect, filterRect] = await Promise.all([staffSearch.boundingBox(), filters.boundingBox()]);
      assert.ok(inputRect && filterRect && Math.abs(inputRect.y - filterRect.y) <= 2, JSON.stringify({ inputRect, filterRect }));
      await filters.locator("summary").click();
      await filters.getByRole("combobox", { name: "Holat", exact: true }).waitFor();
      assert.equal(await page.locator(".mz-staff-directory-filters").getByText("Qidirish", { exact: true }).count(), 0);

      await open(page, "/admin/products");
      const productSearch = await search(page, "Mahsulotlarni qidirish", "Lavash");
      await page.getByText(product.name, { exact: true }).filter({ visible: true }).first().waitFor();
      await productSearch.fill("not present");
      await page.getByText(product.name, { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden" });

      await open(page, "/admin/recipes");
      await page.getByRole("button", { name: product.name, exact: true }).click();
      await search(page.getByRole("dialog"), "Mahsulot qidirish");

      await open(page, "/admin/orders");
      await search(page, "Buyurtmani topish");
    } finally { await admin.close(); }

    const routes = [
      ["CASHIER", "/pos", "Mahsulot qidirish"],
      ["CASHIER", "/pos/payment", "Buyurtma qidirish"],
      ["CASHIER", "/pos/history", "Buyurtma qidirish"],
      ["KITCHEN", "/kitchen", "Buyurtma yoki taom qidirish"],
      ["KITCHEN", "/kitchen/history", "Buyurtma yoki taom qidirish"],
      ["COURIER", "/courier", "Buyurtma, mijoz yoki manzil qidirish"],
      ["WAITER", "/waiter", "Mahsulot qidirish"],
    ];
    for (const [role, path, label] of routes) {
      const context = await prepare(role, width);
      try {
        const page = await context.newPage();
        await open(page, path);
        if (path === "/waiter") {
          await page.getByRole("button", { name: /Sinov stoli/ }).click();
          await page.getByRole("button", { name: "Menyu", exact: true }).first().click();
        }
        await search(page, label);
        if (path === "/courier") {
          await page.getByRole("button", { name: "Tarix", exact: true }).click();
          await search(page.getByRole("dialog"), "Tarixdan qidirish");
        }
      } finally { await context.close(); }
    }
    console.log(`Search icon, input, focus, filtering and dialogs passed at ${width}px`);
  }
} finally { await browser.close(); }
