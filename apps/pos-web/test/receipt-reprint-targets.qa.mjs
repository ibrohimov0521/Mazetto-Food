/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3459");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const branch = { id: "branch-a", code: "A", name: "Test filial" };
const shift = {
  id: "shift-a", shiftNumber: 1, openedAt: "2026-12-08T10:00:00Z",
  status: "CLOSED", type: "CASHIER", branch, openingBalance: "0",
};
const receipt = {
  id: "receipt-a", orderId: "order-a", receiptNumber: "RCPT-QA-1", documentType: "RECEIPT",
  printed: true, printedAt: shift.openedAt, order: { orderNumber: "0123", items: [], payments: [] }, total: "24000", createdAt: shift.openedAt, branch,
  content: { documentType: "RECEIPT", orderNumber: "0123", items: [], payments: [], total: "24000" },
};
const order = {
  id: "order-a", version: 1, shiftId: shift.id, orderNumber: "0123",
  displayOrderNumber: "0123", status: "COMPLETED", paymentStatus: "PAID",
  total: "24000", type: "TAKEAWAY", createdAt: shift.openedAt, items: [], receipts: [receipt],
};
try {
  for (const width of [360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 500 });
    const permissions = ["POS_USE", "SHIFT_VIEW_OWN", "RECEIPT_VIEW", "RECEIPT_PRINT"];
    const calls = [];
    let previewRequested = false;
    try {
      await context.addInitScript((p) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "cashier-a", branchId: "branch-a", employeeId: "employee-a", roles: ["CASHIER"], permissions: p },
        tokens: { accessToken: "synthetic", tokenType: "Bearer" },
      })), permissions);
      await context.route("**/api/v1/**", (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
        if (path === "/receipts/receipt-a/reprint" && request.method() === "POST") {
          calls.push({ ...request.postDataJSON(), key: request.headers()["idempotency-key"] });
          if (calls.length === 1) return route.fulfill({ status: 503, json: { success: false, error: { message: "Ulanish sinovi" } } });
          if (calls.length === 4) {
            previewRequested = true;
            return route.fulfill({ json: { success: true, data: { ...receipt, reprintJobId: "target-new", printJobs: [{ id: "target-new", status: "PENDING" }] } } });
          }
          return route.fulfill({ json: { success: true, data: receipt } });
        }
        if (request.method() !== "GET") return route.fulfill({ status: 405 });
        const data = path === "/cash-register/shifts" ? [shift] :
          path === "/cash-register/shift/shift-a/orders" ? [order] :
          path === "/receipts/receipt-a" ? {
            ...receipt,
            printJobs: [{ id: "old-job", status: "SUBMITTED" }, ...(previewRequested ? [{ id: "target-new", status: "CANCELLED" }] : [])],
          } : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/pos/history", origin).href);
      await page.getByRole("button", { name: /0123/ }).first().click();
      const orderDialog = page.getByRole("dialog");
      const open = orderDialog.getByRole("button", { name: /Chekni qayta chiqarish/ });
      const picker = orderDialog.getByRole("group", { name: "Qayta chop etish printeri" });
      await open.click();
      assert.deepEqual(await picker.getByRole("button").allTextContents(), ["Oshxona printeri", "Kassa printeri"]);
      assert.equal(calls.length, 0, "Opening the picker must not print");
      const kitchen = picker.getByRole("button", { name: "Oshxona printeri", exact: true });
      await kitchen.click();
      await picker.getByRole("alert").waitFor();
      await kitchen.evaluate((button) => { button.click(); button.click(); });
      await picker.waitFor({ state: "hidden" });
      assert.equal(calls.length, 2, "Only one request despite rapid double click");
      assert.deepEqual(calls.map((call) => call.target), ["KITCHEN", "KITCHEN"]);
      assert.match(calls[0].key, /^[0-9a-f-]{36}$/);
      assert.equal(calls[0].key, calls[1].key);

      await open.click();
      await picker.getByRole("button", { name: "Kassa printeri", exact: true }).click();
      await picker.waitFor({ state: "hidden" });
      assert.equal(calls[2].target, "RECEIPT");
      assert.notEqual(calls[2].key, calls[1].key);
      await page.goto(new URL("/pos/receipt/receipt-a", origin).href);
      await page.getByRole("button", { name: "Printerga yuborish", exact: true }).click();
      await page.getByRole("button", { name: "Oshxona printeri", exact: true }).click();
      await page.getByText("Qayta chop etish navbatdan bekor qilindi.").waitFor();
      assert.equal(await page.getByText(/Printer drayveri chekni qabul qildi/).count(), 0, "historical receipt status is not proof of new output");
      console.log(`Cashier details target selection, idempotent retry and double-click guard passed at ${width}px`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
