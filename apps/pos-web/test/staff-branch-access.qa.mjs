/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3088");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Use an isolated local server");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const blockedPaths = [
  "/shift", "/pos", "/pos/payment", "/pos/history?shiftId=qa-shift",
  "/pos/receipt/qa-receipt", "/pos/shifts", "/kitchen", "/kitchen/history", "/waiter", "/courier",
];

const receipt = {
  id: "qa-receipt", receiptNumber: "QA-001", documentType: "RECEIPT",
  total: "20000", printed: false, createdAt: "2026-12-06T08:00:00Z",
  branch: { name: "Sinov filial" },
  order: { orderNumber: "401", items: [], payments: [] },
};
const shift = {
  id: "qa-shift", shiftNumber: 1, status: "OPEN",
  openedAt: "2026-12-06T08:00:00Z", openingBalance: "0",
  branch: { id: "qa-branch", name: "Sinov filial" },
  employee: { id: "qa-employee", firstName: "QA" },
};

async function userContext(user, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript((sessionUser) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: sessionUser, tokens: { accessToken: "qa-staff", tokenType: "Bearer" },
    }));
  }, user);
  const requests = [];
  await context.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/, "");
    requests.push(path);
    let data = [];
    if (path === "/kitchen/orders") data = { items: [], hasMore: false };
    if (path === "/receipts/qa-receipt") data = receipt;
    if (path === "/shifts") data = [shift];
    if (path === "/cash-register/shift") data = shift;
    if (path.endsWith("/orders") && path.startsWith("/cash-register/shift/")) data = [];
    if (path === "/pos/catalog") data = { branchId: "qa-branch", categories: [], products: [], paymentMethods: [] };
    if (path === "/dashboard/summary") data = { todayRevenue: 0, todayOrdersCount: 0, activeShifts: 0, averageOrderValue: 0 };
    if (path === "/reports/sales") data = {
      period: { from: "2026-12-06", to: "2026-12-06" },
      revenue: 0, orderCount: 0, averageOrderValue: 0, cashSales: 0, cancelledOrders: 0,
      paymentBreakdown: [], branchBreakdown: [], shiftBreakdown: [], topProducts: [],
      timeSeries: { grain: "day", data: [] },
    };
    await route.fulfill({ json: { success: true, data } });
  });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, requests, page, errors };
}

const go = (page, path) => page.goto(new URL(path, base).toString(), { waitUntil: "domcontentloaded" });
const waitPath = (page, path) => page.waitForURL((url) => url.pathname === path, { timeout: 16_000 });
try {
  const owner = await userContext({ id: "qa-owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true });
  await go(owner.page, "/workspace");
  await waitPath(owner.page, "/admin/dashboard");
  const switcher = owner.page.getByRole("navigation", { name: "Ruxsat berilgan panellar" }).first();
  await switcher.getByRole("link", { name: "Buxgalteriya" }).waitFor();
  assert.deepEqual(await switcher.getByRole("link").allTextContents(), ["Admin boshqaruv", "Buxgalteriya"]);
  for (const path of blockedPaths) {
    await go(owner.page, path);
    await waitPath(owner.page, "/admin/dashboard");
  }
  assert.ok(!owner.requests.some((path) =>
    /^\/(pos\/catalog|kitchen\/orders|courier\/orders|receipts\/qa-receipt|cash-register\/shift)(\/|$)/.test(path)),
  JSON.stringify(owner.requests));

  await go(owner.page, "/accounting");
  await owner.page.getByRole("heading", { name: "Buxgalteriya", exact: true }).waitFor();
  await go(owner.page, "/admin/receipts/qa-receipt/preview");
  await owner.page.getByRole("link", { name: "Cheklar ro'yxati" }).waitFor();
  await owner.page.getByRole("button", { name: "Brauzerda chop etish" }).waitFor();
  assert.ok(owner.requests.includes("/receipts/qa-receipt"));
  assert.equal(await owner.page.getByRole("link", { name: "Yangi buyurtma" }).count(), 0);
  await go(owner.page, "/admin/shifts/history?shiftId=qa-shift");
  await owner.page.getByRole("heading", { name: "Smena va buyurtmalar tarixi" }).waitFor();
  const sort = owner.page.getByRole("combobox", { name: "Tartiblash" });
  await sort.click();
  await owner.page.getByRole("option", { name: "Eski avval" }).click();
  assert.match(await sort.innerText(), /Eski avval/);
  await owner.page.getByRole("link", { name: "Smenalar ro'yxati" }).waitFor();
  assert.deepEqual(owner.errors, []);
  await owner.context.close();
  console.log("Unassigned owner: launcher + ten direct routes + accounting and administrative finance preserved");

  const mobileOwner = await userContext({
    id: "qa-mobile-owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true,
  }, 390);
  const mobile = mobileOwner.page;
  const adminMenu = mobile.getByRole("dialog", { name: "Admin navigatsiyasi" });
  await go(mobile, "/admin/shifts");
  const shell = mobile.locator("[data-mz-admin-shell]");
  await mobile.getByRole("button", { name: "#1 smenani ochish" }).waitFor();
  const originalShell = await shell.elementHandle();
  for (let attempt = 0; attempt < 3; attempt++) {
    await mobile.getByRole("button", { name: "#1 smenani ochish" }).click();
    await mobile.getByRole("dialog").getByRole("link", { name: "Smena tarkibi va buyurtmalari" }).click();
    await waitPath(mobile, "/admin/shifts/history");
    assert.equal(new URL(mobile.url()).searchParams.get("shiftId"), "qa-shift");
    await mobile.getByRole("heading", { name: "Smena va buyurtmalar tarixi" }).waitFor();
    await mobile.getByText("Smena #1", { exact: false }).first().waitFor();
    assert.equal(await shell.evaluate((node, original) => node === original, originalShell), true);
    assert.equal(await mobile.locator("#staff-sidebar").count(), 0);
    await mobile.getByRole("button", { name: "Menyuni ochish" }).click();
    const shiftNav = adminMenu.getByRole("link", { name: "Smenalar", exact: true });
    await shiftNav.waitFor();
    assert.equal(await shiftNav.getAttribute("aria-current"), "page");
    assert.ok(await adminMenu.getByRole("link", { name: "To'lovlar", exact: true }).isVisible());
    if (attempt === 0) {
      await adminMenu.getByRole("button", { name: "Menyuni yopish" }).click();
      await mobile.getByRole("link", { name: "Smenalar ro'yxati", exact: true }).click();
    } else if (attempt === 1) {
      await shiftNav.click();
    } else {
      await adminMenu.getByRole("button", { name: "Menyuni yopish" }).click();
      await mobile.goBack();
    }
    await waitPath(mobile, "/admin/shifts");
    await mobile.getByRole("button", { name: "#1 smenani ochish" }).waitFor();
    assert.equal(await shell.evaluate((node, original) => node === original, originalShell), true);
    assert.equal(await mobile.getByRole("heading", { name: "Smena va buyurtmalar tarixi" }).count(), 0);
  }
  assert.deepEqual(mobileOwner.errors, []);
  await mobileOwner.context.close();
  console.log("390px admin shift list → detail → list: full sidebar and active Smenalar retained, return links and browser back verified");

  const deniedAdmin = await userContext({
    id: "qa-no-branch-shifts", roles: ["ACCOUNTANT"], permissions: ["ADMIN_ACCESS", "DASHBOARD_VIEW"],
  });
  await go(deniedAdmin.page, "/admin/shifts/history?shiftId=qa-shift");
  await deniedAdmin.page.getByRole("heading", { name: "Bu bo'lim sizning rolingiz uchun ochilmagan" }).waitFor();
  await waitPath(deniedAdmin.page, "/admin/shifts/history");
  assert.ok(!deniedAdmin.requests.some((path) => path === "/shifts" || path.startsWith("/cash-register/shift")));
  await deniedAdmin.context.close();

  const roles = [
    { role: "CASHIER", route: "/shift", title: "Kassa", permissions: ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE", "RECEIPT_VIEW"] },
    { role: "KITCHEN", route: "/kitchen", title: "Oshxona", permissions: ["KITCHEN_VIEW"] },
    { role: "COURIER", route: "/courier", title: "Kuryer", permissions: ["COURIER_DELIVERY_VIEW"] },
    { role: "WAITER", route: "/waiter", title: "Ofitsiant", permissions: ["TABLE_VIEW"] },
  ];
  for (const { role, route, title, permissions } of roles) {
    const actor = await userContext({ id: role, branchId: "qa-branch", employeeId: "qa-employee", roles: [role], permissions });
    await go(actor.page, "/workspace");
    await waitPath(actor.page, route);
    await actor.page.getByRole("heading", { name: title, exact: true }).first().waitFor();
    const denied = route === "/kitchen" ? "/courier" : "/kitchen";
    await go(actor.page, denied);
    await waitPath(actor.page, route);
    if (role === "CASHIER") {
      await go(actor.page, "/pos/receipt/qa-receipt");
      await actor.page.getByRole("link", { name: "Kassaga qaytish" }).waitFor();
    }
    assert.deepEqual(actor.errors, [], role);
    await actor.context.close();
    console.log(`${role}: assigned workspace still reachable, unrelated route denied`);
  }
} finally {
  await browser.close();
}
