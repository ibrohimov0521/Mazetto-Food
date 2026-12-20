/* global document, localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3596");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const user = { id: "staff", employeeId: "emp", branchId: "branch", roles: ["CASHIER"], permissions: ["*"] };
const shift = { id: "shift-a", branchId: "branch", employeeId: "emp", branch: { id: "branch", name: "QA" },
  employee: { id: "emp", firstName: "QA" }, status: "OPEN", shiftNumber: 17,
  openedAt: "2026-12-13T06:00Z", openingBalance: "1000", currentBalance: "2000",
  expectedCash: "2000", orderCount: 3, cashSales: "1000", cashTotal: "1000",
  terminalTotal: "23500", clickTotal: "8000", paymeTotal: "5000", familiarTotal: "4000", otherPaymentTotal: "0", salesTotal: "41500" };
const orders = [["CARD", "74", "23500"], ["CASH", "75", "1000"], ["FAMILIAR", "76", "4000"]].map(([code, number, total]) => ({
  id: "order-" + number, status: "COMPLETED", paymentStatus: "PAID", total,
  displayOrderNumber: number, orderNumber: "M-" + number, createdAt: "2026-12-13T06:01Z", items: [],
  payments: [{ id: "payment-" + number, status: "PAID", amount: total, method: { code, name: code } }],
  revenueRecords: [{ paymentId: "payment-" + number }],
}));

try {
  for (const width of [390, 1200]) {
    const ctx = await browser.newContext({ viewport: { width, height: 820 } });
    try {
      let state = shift;
      const requests = [];
      await ctx.addInitScript((user) => {
        if (window === window.top) {
          localStorage.setItem("mazetto.auth.session", JSON.stringify({ user, tokens: { accessToken: "report-fixture", tokenType: "Bearer" } }));
          window.__printedShift = [];
        } else {
          window.print = () => window.top.__printedShift.push(document.documentElement.outerHTML);
        }
      }, user);
      await ctx.route("**/api/v1/**", async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/^.*\/api\/v1/, "");
        const q = Object.fromEntries(url.searchParams);
        requests.push({ path, q });
        let data = [];
        if (route.request().method() === "POST" && path === "/cash-register/shift/shift-a/close") {
          assert.equal(route.request().postDataJSON().closingBalance, 2000);
          state = { ...state, status: "CLOSED", closingBalance: "2000", cashDifference: "0", closedAt: "2026-12-13T07:00Z" };
          data = state;
        }
        if (path === "/cash-register/shift" || path === "/cash-register/shifts/shift-a") data = state;
        if (path === "/cash-register/shifts" || path === "/shifts") data = [state];
        if (path === "/cash-register/shift/shift-a/orders") {
          data = orders.filter((o) => !q.search || "#" + o.displayOrderNumber === q.search)
            .filter((o) => !q.paymentMethod || o.payments[0].method.code === q.paymentMethod);
          if (q.sort === "payment-method") data.reverse();
        }
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await ctx.newPage();
      await page.goto(new URL("/shift", base).href);
      const summary = page.getByRole("region", { name: "Smena to'lovlari" });
      await summary.getByText("Jami savdo tushumi", { exact: true }).waitFor();
      assert.match(await summary.innerText(), /23[ ,.\u00a0]500/);
      assert.match(await summary.innerText(), /41[ ,.\u00a0]500/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

      state = { ...state, terminalTotal: "26500", salesTotal: "44500" };
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await summary.getByText(/26[ ,.\u00a0]500/).waitFor();
      await summary.getByText(/44[ ,.\u00a0]500/).waitFor();

      await page.getByRole("link", { name: "Smena buyurtmalarini izlash va filtrlash" }).click();
      await page.getByRole("button", { name: /#74/ }).waitFor();
      await page.getByRole("button", { name: /#75/ }).waitFor();
      const method = page.getByRole("combobox", { name: "To'lov turi" });
      await method.click();
      await page.getByRole("option", { name: "Karta", exact: true }).click();
      await page.getByRole("button", { name: /#74/ }).waitFor();
      await page.getByRole("button", { name: /#75/ }).waitFor({ state: "hidden" });
      const input = page.getByLabel("Buyurtma qidirish", { exact: true });
      await input.fill("#74");
      const searched = page.waitForRequest((r) => new URL(r.url()).searchParams.get("search") === "#74");
      await input.press("Enter");
      await searched;
      await page.getByRole("button", { name: /#74/ }).waitFor();
      assert.ok(requests.some(({ q }) => q.search === "#74" && q.paymentMethod === "CARD"));
      await input.fill("");
      await input.press("Enter");
      await method.click();
      await page.getByRole("option", { name: "Tanishlarga", exact: true }).click();
      await page.getByRole("button", { name: /#76/ }).waitFor();
      assert.equal(await page.getByRole("button", { name: /#74/ }).count(), 0);
      assert.ok(requests.some(({ q }) => q.paymentMethod === "FAMILIAR"));
      await method.click();
      await page.getByRole("option", { name: "Barcha to'lov turlari", exact: true }).click();
      await page.getByRole("combobox", { name: "Tartiblash" }).click();
      await page.getByRole("option", { name: "To'lov turi bo'yicha", exact: true }).click();
      await page.getByRole("heading", { name: /Naqd/ }).waitFor();
      await page.getByRole("heading", { name: /Karta/ }).waitFor();
      await page.getByRole("heading", { name: /Tanishlarga/ }).waitFor();
      assert.ok(requests.some(({ q }) => q.sort === "payment-method"));
      await page.getByRole("button", { name: "Buyurtmalar hisobotini chop etish" }).click();
      await page.waitForFunction(() => window.__printedShift.length === 1);
      const html = await page.evaluate(() => window.__printedShift[0]);
      for (const label of ["Naqd tushum", "Karta tushumi", "Click tushumi", "Pay me tushumi", "Tanishlarga tushumi", "Jami savdo tushumi"]) assert.match(html, new RegExp(label));
      assert.match(html, /Buyurtmalar soni: 3/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.goto(new URL("/shift", base).href);
      await page.getByLabel("Haqiqiy naqd summa").fill("2000");
      await page.getByRole("button", { name: "Smenani yopish", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Yakunlash", exact: true }).click();
      await page.waitForFunction(() => window.__printedShift.length === 1);
      await summary.getByText(/44[ ,.\u00a0]500/).waitFor();
      const closedPaper = await page.evaluate(() => window.__printedShift[0]);
      assert.match(closedPaper, /Karta tushumi.*26[ ,.\u00a0]500/);
      assert.match(closedPaper, /Jami savdo tushumi.*44[ ,.\u00a0]500/);
      assert.match(closedPaper, /Tanishlarga tushumi.*4[ ,.\u00a0]000/);
      assert.doesNotMatch(closedPaper, /Ochiq smena/);
      console.log(width + "px: live Smena, exact search, payment filtering/sort, history and close paper; print intercepted");
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
