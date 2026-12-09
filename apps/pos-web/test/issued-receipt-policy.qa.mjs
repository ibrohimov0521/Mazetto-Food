/* global localStorage */
// Uses browser fixtures; never sends sales or cancellation requests to production.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3497");
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname));
const shift = { id: "qa-shift", shiftNumber: 9, status: "OPEN", employeeId: "staff",
  openedAt: "2026-12-09T08:00:00Z", openingBalance: "10000" };
const paid = {
  id: "sale", version: 2, shiftId: shift.id, orderNumber: "PAID-9", status: "SERVED",
  orderState: "ACCEPTED", paymentStatus: "PAID", source: "POS", type: "TAKEAWAY",
  total: "50000", subtotal: "50000", discountTotal: "0", deliveryFeeTotal: "0",
  createdAt: "2026-12-09T08:01:00Z", branch: { id: "branch", code: "A", name: "Sinov" },
  receipts: [{ id: "receipt", documentType: "RECEIPT", receiptNumber: "R-9" }],
  payments: [{ id: "pay", amount: "50000", status: "SUCCESS", method: { code: "CASH", name: "Naqd" }, refunds: [] }],
  items: [{ id: "line", productName: "Lavash", quantity: "1", unitPrice: "15000", totalPrice: "15000", status: "ACTIVE" }],
};
const draft = { ...paid, id: "draft", orderNumber: "DRAFT-9", status: "NEW",
  paymentStatus: "PENDING", payments: [], receipts: [],
  items: [{ ...paid.items[0], productName: "Burger" }] };

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
try {
  for (const role of ["CASHIER", "ADMIN"]) {
    const context = await browser.newContext({ viewport: { width: role === "CASHIER" ? 390 : 1440, height: 844 } });
    const submissions = [];
    await context.addInitScript((roleCode) => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "user", employeeId: "staff", branchId: "branch", roles: [roleCode],
          permissions: ["ADMIN_ACCESS", "ORDER_VIEW", "ORDER_UPDATE", "PAYMENT_REFUND",
            "SHIFT_VIEW_OWN", "SHIFT_VIEW_BRANCH", "RECEIPT_VIEW", "POS_USE"] },
        tokens: { accessToken: "local-test", tokenType: "Bearer" },
      }));
    }, role);
    await context.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      let data = [];
      if (path.endsWith("/shifts")) data = [shift];
      if (path.endsWith("/shift/qa-shift/orders")) data = [paid, draft];
      if (path.endsWith("/orders/sale")) data = paid;
      if (path.endsWith("/orders/sale/allowed-actions")) data = { version: 2, actions: [] };
      if (path.endsWith("/orders/sale/items/line/actions/cancel")) {
        submissions.push({ body: request.postDataJSON(), key: request.headers()["idempotency-key"] });
        data = paid;
      }
      await route.fulfill({ json: { success: true, data } });
    });
    const page = await context.newPage();
    if (role === "CASHIER") {
      await page.goto(new URL("/pos/history", base).href);
      await page.getByRole("button", { name: /PAID-9/ }).click({ timeout: 30000 });
      await page.getByText("Lavash", { exact: false }).first().waitFor();
      assert.equal(await page.getByRole("button", { name: /Lavash mahsulotini bekor qilish/ }).count(), 0);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /DRAFT-9/ }).click();
      await page.getByRole("button", { name: /Burger mahsulotini bekor qilish/ }).waitFor();
      assert.equal(submissions.length, 0);
    } else {
      await page.goto(new URL("/admin/orders/sale", base).href);
      await page.getByText("Chekdagi mahsulotni bekor qilish", { exact: true }).click({ timeout: 30000 });
      await page.getByRole("button", { name: /Lavash .* bekor qilish/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Bekor qilish sababi").fill("Mijoz mahsulotdan voz kechdi");
      await dialog.getByRole("button", { name: "Tasdiqlash", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(submissions.length, 1);
      assert.deepEqual(submissions[0].body, {
        shiftId: "qa-shift", expectedVersion: 2, reasonCode: "ADMIN_RECEIPT_ITEM_CANCELLED",
        reason: "Mijoz mahsulotdan voz kechdi",
      });
      assert.match(submissions[0].key, /^[0-9a-f-]{36}$/);
    }
    await context.close();
  }
  console.log("Cashier paid history read-only; unpaid line & admin staffed correction verified.");
} finally {
  await browser.close();
}
