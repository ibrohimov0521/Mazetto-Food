/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3469");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const actor = { id: "qa-cashier", branchId: "qa-branch", employeeId: "qa-employee",
  roles: ["CASHIER"], permissions: ["SHIFT_VIEW_OWN", "POS_USE", "CASH_TRANSACTION_CREATE"] };
const shift = { id: "qa-shift", shiftNumber: 1, status: "OPEN",
  openedAt: "2026-12-08T10:00:00Z", openingBalance: "5000", currentBalance: "5000",
  branch: { id: actor.branchId, name: "QA" }, employee: { id: actor.employeeId, firstName: "QA" } };
const transfer = { id: "qa-transfer", status: "PENDING", amount: "2000.25", createdAt: shift.openedAt, toShiftId: shift.id,
  fromShift: { employee: { firstName: "QA sender" } }, recountReason: "Sinov sababi" };

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: width < 500, hasTouch: width < 500 });
    try {
      await context.addInitScript((user) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user, tokens: { accessToken: "qa-staff", tokenType: "Bearer" },
      })), actor);
      const submissions = [];
      const evidenceRequests = [];
      await context.route("**/api/v1/**", (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, "");
        if (req.method() === "POST" && path === "/cash-register/transfers/qa-transfer/accept") {
          submissions.push({ body: req.postDataJSON(), key: req.headers()["idempotency-key"] });
          return route.fulfill({ json: { success: true, data: { ...transfer, status: "ACCEPTED" } } });
        }
        if (req.method() === "POST" && path === "/cash-register/transfers/qa-transfer/count-variance") {
          evidenceRequests.push({ body: req.postDataJSON(), key: req.headers()["idempotency-key"] });
          return route.fulfill({ json: { success: true, data: { id: transfer.id, status: "PENDING", varianceRecorded: true } } });
        }
        if (req.method() !== "GET") return route.fulfill({ status: 405 });
        const data = path === "/cash-register/shift" ? shift
          : path === "/cash-register/transfers/pending" && submissions.length === 0 ? [transfer] : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/shift", base).href, { waitUntil: "domcontentloaded" });
      await page.getByText("Rahbar qayta sanashni so'radi: Sinov sababi").waitFor();
      await page.getByRole("button", { name: "Qabul qilish", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const count = dialog.getByRole("textbox", { name: "Sanalgan naqd summa" });
      const submit = dialog.getByRole("button", { name: "Tasdiqlash" });
      assert.equal(await submit.isEnabled(), false);
      await count.fill("0");
      await dialog.getByRole("status").filter({ hasText: "Kamomad" }).waitFor();
      assert.equal(await submit.isEnabled(), false);
      await count.fill("2000.26");
      await dialog.getByRole("status").filter({ hasText: /Ortiqcha: 0[,.]01/ }).waitFor();
      assert.equal(await submit.isEnabled(), false);
      assert.equal(evidenceRequests.length, 0);
      await dialog.getByRole("button", { name: "Tafovutni qayd etish" }).click();
      await dialog.getByRole("status").filter({ hasText: "Tafovut qayd etildi" }).waitFor();
      assert.equal(evidenceRequests.length, 1);
      assert.deepEqual(evidenceRequests[0].body, { countedAmount: 2000.26 });
      assert.ok(evidenceRequests[0].key);
      assert.equal(submissions.length, 0);
      assert.equal(await submit.isEnabled(), false);
      await count.fill("2000,25");
      await dialog.getByRole("status").filter({ hasText: "Mos" }).waitFor();
      assert.equal(submissions.length, 0);
      await submit.click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(submissions.length, 1);
      assert.deepEqual(submissions[0].body, { countedAmount: 2000.25 });
      assert.ok(submissions[0].key);
      console.log(width + "px: counted transfer and explicit variance evidence without accepting cash passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
