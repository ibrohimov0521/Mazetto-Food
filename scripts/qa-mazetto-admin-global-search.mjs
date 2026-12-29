import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(process.env.QA_POS || "http://127.0.0.1:39778");
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch();
const launcherName = "Admin bo‘yicha qidirish";
const labels = ["Admin bo‘yicha qidirish", "Qidiruv so‘rovi", "Qidirish"];
const owner = { id: "fixture-admin", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true };
const slim = { id: "fixture-menu-reader", roles: ["ADMIN"], permissions: ["ADMIN_ACCESS", "MENU_VIEW"], isGlobalScope: true };
const product = { id: "fixture-item", name: "Sinov lavashi", code: "QA-11", sellingPrice: "25000", isAvailable: true, catalogVisibility: "CANONICAL", categoryId: "qa-cat", category: { id: "qa-cat", name: "Lavash", code: "LAVASH" }, variants: [] };
const groups = [
  { kind: "products", items: [{ id: product.id, title: product.name, href: "/admin/products?productId=" + product.id }] },
  { kind: "orders", items: [{ id: "fixture-order", title: "QA-101", href: "/admin/orders/fixture-order" }, { id: "bad", title: "unsafe link", href: "https://example.invalid/admin/orders/fixture-order" }] },
  { kind: "customers", items: [{ id: "fixture-customer", title: "Sinov mijoz", href: "/admin/customers?customerId=fixture-customer" }] },
  { kind: "staff", items: [{ id: "fixture-staff", title: "Sinov xodim", href: "/admin/staff?staffId=fixture-staff" }] },
  { kind: "receipts", items: [{ id: "fixture-receipt", title: "Sinov chek", href: "/admin/receipts?receiptId=fixture-receipt" }] },
  { kind: "shifts", items: [{ id: "fixture-shift", title: "Sinov smena", href: "/admin/shifts/history?shiftId=fixture-shift" }] },
];
async function session(width, user) {
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: width < 768, serviceWorkers: "block" });
  await ctx.addInitScript((profile) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
    user: profile, tokens: { accessToken: "fixture", refreshToken: "fixture", tokenType: "Bearer" },
  })), user);
  const calls = [];
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    if (!url.pathname.startsWith("/api/v1/")) return route.continue();
    const path = url.pathname.slice("/api/v1/".length);
    if (path === "admin-search") {
      assert.equal(route.request().method(), "POST");
      assert.equal(url.search, "");
      const query = route.request().postDataJSON().query;
      calls.push(query);
      if (query === "xato") return route.fulfill({ status: 503, json: { success: false, error: { message: "Sinov" } } });
      if (query === "sekin") await new Promise((resolve) => setTimeout(resolve, 350));
      return route.fulfill({ json: { success: true, data: { groups: query === "bo‘sh" ? [] : groups } } }).catch(() => {});
    }
    if (route.request().method() !== "GET" && path !== "devices/heartbeat") return route.abort();
    const match = {
      "dashboard/summary": { todayRevenue: 0, todayOrdersCount: 0, activeShifts: 0, averageOrderValue: 0 },
      "dashboard/operations": { counts: { openOrders: 0, failedPrints: 0, lowStock: 0, cashDifferences: 0, activeCouriers: 0 } },
      "reports/sales": {
        period: { from: "2026-12-19", to: "2026-12-19" }, revenue: 0, orderCount: 0, averageOrderValue: 0,
        cashSales: 0, cancelledOrders: 0, paymentBreakdown: [], branchBreakdown: [], shiftBreakdown: [],
        topProducts: [], timeSeries: { grain: "day", data: [] },
      },
      branches: [],
      orders: [],
      receipts: [],
      "receipts/print-jobs/error-count": { count: 0 },
      "receipts/fixture-receipt": {
        id: "fixture-receipt", orderId: "fixture-order", receiptNumber: "QA-RCPT-1",
        documentType: "RECEIPT", total: "25000", printed: false, createdAt: "2026-12-19T07:01:00Z",
        branch: { id: "branch-a", name: "Sinov filiali" },
        order: { orderNumber: "QA-101", status: "COMPLETED", source: "POS", type: "TAKEAWAY", items: [], payments: [] },
      },
      "menu/products": [product],
      "menu/categories": [product.category],
      "customers/directory": { items: [], hasMore: false },
      "staff/directory": { items: [], hasMore: false },
      "staff/directory/options": { branches: [], roles: [] },
      "auth/me": user,
    };
    return route.fulfill({ json: { success: true, data: match[path] ?? {} } });
  });
  const page = await ctx.newPage();
  return { ctx, page, calls };
}

try {
  for (const width of [320, 390, 430, 768, 1440]) {
    const { ctx, page, calls } = await session(width, owner);
    try {
      await page.goto(new URL("/admin/products", base).href, { waitUntil: "domcontentloaded", timeout: 120000 });
      const launcher = page.getByRole("button", { name: launcherName, exact: true });
      await launcher.waitFor();
      assert.deepEqual(calls, []);
      const trigger = await launcher.boundingBox();
      assert.ok(trigger.height >= 44 && trigger.width >= 44);
      await launcher.click();
      const modal = page.getByRole("dialog", { name: labels[0] });
      const input = modal.getByRole("searchbox", { name: labels[1] });
      await input.waitFor();
      assert.ok(await input.evaluate((node) => document.activeElement === node));
      const box = await modal.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      await input.fill("a");
      await input.press("Enter");
      assert.equal(calls.length, 0);
      await input.fill("Si");
      await input.fill("Sin");
      await input.fill(" Sinov ");
      await modal.getByText("6 ta natija").waitFor();
      assert.deepEqual(calls, ["Sinov"]);
      assert.equal(await modal.getByText("unsafe link").count(), 0);
      await modal.getByRole("button",{name:"Qidiruvni tozalash"}).click();
      assert.equal(await input.inputValue(),"");
      assert.ok(await input.evaluate(node=>document.activeElement===node));
      assert.equal(await modal.getByText("6 ta natija").count(),0);
      await input.fill("Sinov");
      await modal.getByText("6 ta natija").waitFor();
      await input.press("Tab");
      assert.ok(await modal.getByRole("button", { name: labels[2], exact: true }).evaluate((node) => document.activeElement === node));
      await input.press("Escape");
      await modal.waitFor({ state: "hidden" });
      assert.ok(await launcher.evaluate((node) => document.activeElement === node));

      await launcher.click();
      await input.fill("xato");
      await input.press("Enter");
      await modal.getByRole("alert").waitFor();
      await input.fill("bo‘sh");
      await input.press("Enter");
      await modal.getByText("Mos natija topilmadi.").waitFor();
      await input.fill("sekin");
      await input.press("Enter");
      await modal.getByText("Qidirilmoqda…").waitFor();
      await input.fill("Sinov");
      await input.press("Enter");
      await modal.getByText("6 ta natija").waitFor();
      await modal.getByRole("link", { name: product.name }).click();
      await page.waitForURL("**/admin/products?productId=fixture-item");
      await modal.waitFor({ state: "hidden" });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (width <= 430) {
        await page.goto(new URL("/admin/dashboard", base).href);
        await page.getByRole("region", { name: "Tezkor nazorat", exact: true }).waitFor();
        await launcher.click();
        await input.fill("Sinov");
        await input.press("Enter");
        await modal.getByRole("link", { name: "Sinov chek" }).click();
        await page.waitForURL("**/admin/receipts?receiptId=fixture-receipt");
        const receiptDetail = page.getByRole("dialog").filter({ has: page.getByRole("link", { name: "Buyurtmani ochish" }) });
        await receiptDetail.getByRole("link", { name: "Buyurtmani ochish" }).waitFor();
        assert.equal(await receiptDetail.getByRole("link", { name: "Buyurtmani ochish" }).getAttribute("href"), "/admin/orders/fixture-order");
        const rect = await receiptDetail.boundingBox();
        assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width + 1);
        await receiptDetail.getByRole("button", { name: "Yopish", exact: true }).last().click();
        await receiptDetail.waitFor({ state: "hidden" });
      }
      console.log("PASS Global search keyboard/privacy/stale-state/result routes: " + width);
    } finally {
      await ctx.close();
    }
  }
  for (const user of [slim, { ...owner, id: "platform", roles: ["PLATFORM_OWNER"] }, { ...slim, id: "empty", permissions: ["ADMIN_ACCESS"] }]) {
    const { ctx, page, calls } = await session(390, user);
    try {
      await page.goto(new URL("/admin/products", base).href, { waitUntil: "domcontentloaded", timeout: 120000 });
      const launch = page.getByRole("button", { name: launcherName, exact: true });
      if (user === slim) {
        await launch.click();
        const modal = page.getByRole("dialog");
        const input = modal.getByRole("searchbox");
        await input.fill("Sinov");
        await input.press("Enter");
        await modal.getByText("1 ta natija").waitFor();
        assert.equal(await modal.getByRole("link").count(), 1);
      } else {
        await page.waitForFunction(() => document.body.textContent.length > 20);
        assert.equal(await launch.count(), 0);
        assert.equal(calls.length, 0);
      }
    } finally {
      await ctx.close();
    }
  }
  console.log("PASS Global search permission-limited and denied sessions");
} finally {
  await browser.close();
}
