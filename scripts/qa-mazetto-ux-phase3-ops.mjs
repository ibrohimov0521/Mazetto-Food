/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_URL || "http://127.0.0.1:39834");
assert.equal(origin.hostname, "127.0.0.1", "Loopback fixtures only");
const branch = { id: "qa", code: "QA", name: "Sinov filiali" };
const cashier = { id: "qacashier", firstName: "Aziza", lastName: "Sinov" };
const shift = { id: "shift-47", branch, employee: cashier, shiftNumber: 47, status: "CLOSED", openedAt: "2026-12-19T07:00:00Z", closedAt: "2026-12-19T12:00:00Z", salesTotal: "25000", openingBalance: "0", cashTotal: "15000", expectedCash: "15000", closingBalance: "10000", cashDifference: "-5000", orderCount: 2 };
const receipt = { id: "receipt-201", orderId: "qaorder", branch, receiptNumber: "RCPT-201", documentType: "RECEIPT", total: "25000", printed: false, createdAt: "2026-12-19T07:01:00Z", order: { orderNumber: "001", status: "COMPLETED", source: "POS", type: "TAKEAWAY" } };
const item = { id: "ingredient", name: "Piyoz", unit: "kg", minimumStock: "2" };
const warehouse = { id: "warehouse", name: "Sinov ombori", branch };
const widths = process.env.QA_WIDTH ? [Number(process.env.QA_WIDTH)] : [320, 390, 768, 1440];
const browser = await chromium.launch();
try {
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: "block" });
    await context.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qaadmin", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true }, tokens: { accessToken: "fixture", tokenType: "Bearer" },
      }));
    });
    const hits = [];
    const writes = [];
    await context.route("**/api/v1/**", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api\/v1\//, "");
      hits.push([path, url.searchParams]);
      if (request.method() !== "GET") {
        if (path === "devices/heartbeat") return route.fulfill({ json: { success: true, data: {} } });
        writes.push([path, request.method()]);
        return route.abort();
      }
      let data = [];
      if (path === "branches") data = [branch];
      if (path === "shifts") {
        data = url.searchParams.get("adminArchive") === "archived"
          ? [{ ...shift, id: "shift-42", shiftNumber: 42, adminArchivedAt: "2026-12-19T12:00:00Z" }]
          : [shift];
      }
      if (path === "cash-register/shifts/shift-42") data = { ...shift, id: "shift-42", shiftNumber: 42 };
      if (path.endsWith("/timeline")) data = { events: [], lifecycle: {}, nextCursor: null, hasMore: false };
      if (path.endsWith("/transactions")) data = { items: [], total: 0 };
      if (path === "receipts" && url.searchParams.get("search") === "RCPT-201") data = [receipt];
      if (path === "receipts/print-jobs/error-count") data = { count: 2 };
      if (path === "inventory/warehouses") data = [warehouse];
      if (path === "inventory/ingredients") data = [item];
      return route.fulfill({ json: { success: true, data } });
    });
    const page = await context.newPage();
    const go = async (path) => page.goto(new URL(path, origin).href, { waitUntil: "domcontentloaded", timeout: 90_000 });
    const overflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    try {
      await go("/admin/shifts");
      const shiftOpen = page.getByRole("button", { name: "#47 smenani ochish" });
      await shiftOpen.waitFor();
      assert.ok(await page.getByText(/1 ta kassa farqi/).isVisible());
      const action = await shiftOpen.boundingBox();
      assert.ok(action && action.y + action.height <= 844, "First shift action should be in view");
      await page.getByText("Filtr", { exact: true }).click();
      assert.ok(await page.getByLabel("Holat", { exact: true }).isVisible());
      await page.getByText("Filtr", { exact: true }).click();
      await page.getByRole("button", { name: "Arxiv", exact: true }).click();
      await page.getByRole("button", { name: "#42 smenani ochish" }).waitFor();
      await page.getByRole("button", { name: "Arxivdan qaytarish", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");

      await page.getByText("Filtr", { exact: true }).click();
      const begin = page.getByLabel("Ochilgan (dan)", { exact: true });
      await begin.fill("2026-12-19");
      await page.getByRole("button", { name: "#42 smenani ochish" }).click();
      const enteringHistory = hits.length;
      await page.getByRole("link", { name: "Smena tarkibi va buyurtmalari" }).click();
      await page.getByRole("heading", { name: "Smena va buyurtmalar tarixi" }).waitFor();
      await page.getByText(/Smena #42 ·/).waitFor();
      assert.equal(hits.slice(enteringHistory).filter(([path, params]) => path === "shifts" && params.get("limit") === "100").length, 1);
      await page.getByRole("link", { name: "Smenalar ro'yxati", exact: true }).click();
      await page.getByRole("button", { name: "#42 smenani ochish" }).waitFor({ timeout: 6000 });
      await page.getByText("Filtr · 1", { exact: true }).click();
      assert.equal(await begin.inputValue(), "2026-12-19");
      assert.ok(hits.some(([path, params]) => path === "shifts" && params.get("from") === "2026-12-18T19:00:00.000Z" && params.get("adminArchive") === "archived"));
      assert.deepEqual(writes, []);
      await overflow();

      await go("/admin/receipts");
      const receiptSearch = page.getByRole("searchbox", { name: "Chek raqami" });
      await receiptSearch.waitFor();
      assert.equal(await page.locator("#admin-print-queue").count(), 0);
      assert.equal(hits.filter(([path]) => path === "receipts/print-jobs").length, 0);
      await receiptSearch.fill("RCPT-201");
      await page.getByText("RCPT-201", { exact: true }).filter({ visible: true }).first().waitFor();
      assert.ok(hits.some(([path, params]) => path === "receipts" && params.get("search") === "RCPT-201" && params.get("offset") === "0"));
      await page.getByRole("tab", { name: "Chop navbati · 2 xato", exact: true }).click();
      await page.locator("#admin-print-queue").waitFor();
      assert.ok(hits.some(([path]) => path === "receipts/print-jobs"));
      await overflow();

      await go("/admin/inventory");
      const branchField = page.getByLabel("Filial", { exact: true });
      const stock = page.getByRole("tab", { name: "Qoldiq" });
      await stock.waitFor();
      const [branchBox, stockBox] = await Promise.all([branchField.boundingBox(), stock.boundingBox()]);
      assert.ok(branchBox && stockBox && (width < 640 ? branchBox.y < stockBox.y : branchBox.x < stockBox.x));
      assert.ok(await stock.getAttribute("aria-selected") === "true");
      await page.getByText("Ma’lumotnoma: ingredientlar va omborlar", { exact: true }).click();
      await page.getByRole("button", { name: "Ingredient qo‘shish", exact: true }).waitFor();
      await page.getByRole("tab", { name: "Harakatlar", exact: true }).click();
      await page.getByRole("button", { name: "Harakat qo‘shish", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Ingredient qo‘shish", exact: true }).count(), 0);
      await overflow();
      assert.deepEqual(writes, []);
      console.log("Phase 3 admin shift, receipt, inventory fixture routes passed at", width);
    } catch (error) {
      console.error(page.url(), (await page.locator("body").innerText()).slice(0, 1800));
      throw error;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
