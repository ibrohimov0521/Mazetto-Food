/* global document, localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3596");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const common = { branch: { id: "qa-branch", name: "Sergeli" }, employeeId: "qa-employee",
  employee: { id: "qa-employee", firstName: "QA" }, openingBalance: "0", openedAt: "2026-12-09T12:00:00Z" };
const shifts = [
  { ...common, id: "other-shift", shiftNumber: 12, status: "CLOSED", closedAt: "2026-12-09T13:00:00Z" },
  { ...common, id: "chosen-shift", shiftNumber: 41, orderCount: 101, status: "OPEN" },
];
const productSales = [{ productName: "Test choy", quantity: "2" }, { productName: "Test lavash", quantity: "10" }];
const orders = Array.from({ length: 101 }, (_, i) => ({
  id: "chosen-" + i, orderNumber: "CH-" + i, createdAt: "2026-12-09T12:15:00Z",
  status: i === 100 ? "CANCELLED" : "COMPLETED", paymentStatus: "PAID", total: "12000",
  items: [{ id: "item-" + i, quantity: "1", productName: "Not included in print", totalPrice: "12000" }],
}));
const cashier = { id: "qa-cashier", branchId: "qa-branch", employeeId: "qa-employee", roles: ["CASHIER"],
  permissions: ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE", "RECEIPT_VIEW"] };
const owner = { id: "qa-admin", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true };

try {
  for (const options of [
    { width: 390, user: cashier, route: "/pos/history", mode: "browser" },
    { width: 1440, user: owner, route: "/admin/shifts/history", mode: "desktop" },
    { width: 390, user: owner, route: "/admin/shifts", mode: "browser" },
  ]) {
    const context = await browser.newContext({ viewport: { width: options.width, height: 850 } });
    try {
      await context.addInitScript(({ user, mode }) => {
        if (window === window.top) {
          localStorage.setItem("mazetto.auth.session", JSON.stringify({ user, tokens: { accessToken: "qa-staff", tokenType: "Bearer" } }));
          window.__reportPrints = [];
          if (mode === "desktop") {
            window.mazettoDesktop = { api: { request: async (request) => {
              if (request.path === "/desktop/prints/shift-report") window.__reportPrints.push({ request });
              return { status: 202, body: JSON.stringify({ success: true, data: { queued: true } }) };
            } } };
          }
        } else {
          window.print = () => window.top.__reportPrints.push({ html: document.documentElement.outerHTML });
        }
      }, options);
      const requests = [];
      await context.route("**/api/v1/**", async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/^\/api\/v1/, "");
        if (route.request().method() !== "GET") {
          return route.fulfill({ status: 405 });
        }
        requests.push({ path, params: Object.fromEntries(url.searchParams) });
        let data = [];
        if (path === "/cash-register/shift/chosen-shift/product-sales") data = productSales;
        if (path === "/operations-history/shifts/chosen-shift") {
          data = {
            opened: { at: "2026-12-09T03:00:00Z", actor: null },
            closed: { at: null, actor: null },
            counts: { linked: 101, completed: 101, cancelled: 0, paid: 101 },
            orderCountAtClose: null,
          };
        }
        if (path === "/shifts" || path === "/cash-register/shifts") data = shifts;
        if (path === "/cash-register/shift/chosen-shift/orders") {
          const offset = Number(url.searchParams.get("offset") || 0);
          data = url.searchParams.has("search") ? [] : orders.slice(offset, offset + 100);
        }
        if (path === "/cash-register/shift/other-shift/orders") {
          data = [{ ...orders[0], id: "other", orderNumber: "OTHER-SHIFT-NUMBER" }];
        }
        return route.fulfill({ json: { success: true, data } });
      });

      const page = await context.newPage();
      const isShiftList = options.route === "/admin/shifts";
      await page.goto(new URL(options.route + (isShiftList ? "" : "?shiftId=chosen-shift"), base).href, { waitUntil: "domcontentloaded" });
      if (isShiftList) {
        await page.getByRole("button", { name: "#41 smenani ochish" }).click();
        await page.getByRole("dialog").getByRole("link", { name: "Smena tarkibi va buyurtmalari" }).waitFor();
      }
      const print = page.getByRole("button", { name: "Buyurtmalar hisobotini chop etish" });
      await print.waitFor();
      if (!isShiftList) {
        await page.getByText("Smena #41", { exact: false }).first().waitFor();
        const query = page.getByRole("searchbox", { name: "Buyurtma qidirish" }).or(page.getByRole("textbox", { name: "Buyurtma qidirish" }));
        await query.fill("excluded-from-screen");
        const filtered = page.waitForRequest((request) => new URL(request.url()).searchParams.get("search") === "excluded-from-screen");
        await query.press("Enter");
        await filtered;
      }
      const before = requests.length;
      await print.click();
      await page.waitForFunction(() => window.__reportPrints.length === 1);
      assert.ok(requests.slice(before).some(({ path, params }) => path.endsWith("/chosen-shift/product-sales") && !params.search));
      const [result] = await page.evaluate(() => window.__reportPrints);
      if (options.mode === "browser") {
        assert.match(result.html, /Smena #41 hisoboti/);
        assert.match(result.html, /Ochiq smena/);
        assert.match(result.html, /Buyurtmalar soni: 101/);
        assert.match(result.html, /Sotilgan mahsulotlar/);
        assert.match(result.html, /Test lavash/);
        assert.ok(result.html.indexOf("Test lavash") < result.html.indexOf("Test choy"));
        assert.doesNotMatch(result.html, /#CH-100|Buyurtmalar summasi/);
        assert.doesNotMatch(result.html, /OTHER-SHIFT-NUMBER|Not included in print/);
      } else {
        const payload = JSON.parse(result.request.body);
        assert.equal(result.request.path, "/desktop/prints/shift-report");
        assert.equal(result.request.method, "POST");
        assert.equal(payload.shift.id, "chosen-shift");
        assert.equal(payload.branchId, "qa-branch");
        assert.equal(payload.reportFormat, "COMPACT_ORDERS");
        assert.deepEqual(payload.productSales, productSales);
        assert.equal(payload.shift.orderCount, 101);
        await page.getByText("Hisobot sozlangan printerlar navbatiga yuborildi.").waitFor();
      }
      console.log(options.width + "px " + options.mode + ": selected open shift, ranked products, mock print only");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
