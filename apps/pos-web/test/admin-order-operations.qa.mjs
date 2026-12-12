/* global document, innerWidth, localStorage */
// Run against a local POS-web instance only. All API responses here are fixtures.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3417");
assert.ok(["127.0.0.1", "localhost"].includes(baseUrl.hostname), "Use a local QA instance");

const order = {
  id: "qa-order", orderNumber: "QA-1048", displayOrderNumber: "#1048",
  source: "WEB", type: "DELIVERY", status: "SERVED", paymentStatus: "PAID",
  orderState: "ACCEPTED", version: 3, subtotal: "86000", discountTotal: "0",
  deliveryFeeTotal: "0", total: "86000", createdAt: "2026-12-06T08:30:00Z",
  branch: { id: "qa-branch", code: "QA", name: "Sinov filiali" }, items: [], payments: [],
  receipts: [
    { id: "qa-receipt", documentType: "RECEIPT", receiptNumber: "R-1048", printed: false, printJobs: [{ status: "SUBMITTED" }] },
    { id: "qa-kitchen-receipt", documentType: "KITCHEN", receiptNumber: "K-1048", printed: false, printJobs: [{ status: "DEAD_LETTER" }] },
  ],
};

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

try {
  for (const [width, canSeeOps] of [[390, true], [1440, false]]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    try {
      const permissions = ["ADMIN_ACCESS", "ORDER_VIEW", "ORDER_SEND_KITCHEN"];
      if (canSeeOps) permissions.push("KITCHEN_VIEW", "COURIER_MANAGE", "RECEIPT_VIEW");
      await context.addInitScript((perms) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: { id: "qa-operator", branchId: "qa-branch", employeeId: "qa-employee", roles: ["ADMIN"], permissions: perms },
          tokens: { accessToken: "qa-readonly-fixture", tokenType: "Bearer" },
        }));
      }, permissions);

      const requests = [];
      await context.route("**/api/v1/**", async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        const method = route.request().method();
        requests.push([method, pathname, searchParams.toString()]);
        if (pathname === "/api/v1/orders" || pathname.startsWith("/api/v1/orders/")) {
          assert.equal(method, "GET", "Order review must not mutate fixture data");
        }
        if (pathname.endsWith("/qa-order/timeline") || pathname.endsWith("/qa-order/allowed-actions")) {
          return route.fulfill({ status: 503, json: { success: false, error: { message: "Fixture unavailable" } } });
        }
        let data = [];
        if (pathname.endsWith("/orders")) data = [order];
        if (pathname.endsWith("/orders/qa-order")) {
          assert.ok([null, "operations"].includes(searchParams.get("view")));
          data = {
            ...order,
            operations: canSeeOps ? {
              kitchenTickets: [{ id: "ticket-1", ticketNumber: "KT-1048", status: "COOKING" }],
              courier: { firstName: "Demo", lastName: "Kuryer" },
            } : {},
          };
        }
        return route.fulfill({ json: { success: true, data } });
      });

      const page = await context.newPage();
      const start = new URL("/admin/orders?search=QA-1048&offset=25", baseUrl);
      await page.goto(start.href, { waitUntil: "domcontentloaded" });
      await page.getByRole("link", { name: "#1048", exact: true }).waitFor({ timeout: 30_000 });
      const selectPage = page.getByRole("checkbox", { name: width >= 768 ? "Bu sahifadagi buyurtmalarni belgilash: barchasi" : "Bu sahifadagi buyurtmalarni belgilash", exact: true });
      assert.equal(await selectPage.count(), 1, "Only one page selection control should be visible");
      if (width >= 768) {
        assert.equal(await page.getByRole("table").getByRole("columnheader").first().getByRole("checkbox").count(), 1);
      }
      await selectPage.check();
      await page.getByText("1 ta buyurtma tanlandi", { exact: true }).waitFor();
      await selectPage.uncheck();
      await page.getByText("1 ta buyurtma tanlandi", { exact: true }).waitFor({ state: "hidden" });
      await page.getByRole("link", { name: "#1048", exact: true }).click({ timeout: 30_000 });
      await page.getByText("Kanal va filial", { exact: true }).waitFor();
      assert.equal(await page.getByText("Sayt · Sinov filiali", { exact: true }).count(), 1);
      assert.equal(await page.getByText("Yo‘lda", { exact: true }).count(), 1);
      assert.equal(await page.getByText("Drayver qabul qildi", { exact: true }).count(), 1);
      assert.equal(await page.getByText("Chopda xato", { exact: true }).count(), 1);
      await page.getByText("Amallar mavjudligi tasdiqlanmadi.", { exact: false }).waitFor();
      await page.getByText("Amallar tarixi yuklanmadi.", { exact: false }).waitFor();
      assert.equal(await page.getByRole("link", { name: "Chekni ochish: R-1048", exact: true }).count(), canSeeOps ? 1 : 0);
      if (canSeeOps) {
        await page.getByText("KT-1048", { exact: true }).waitFor();
        await page.getByText("Demo Kuryer", { exact: true }).waitFor();
      } else {
        await page.getByText("Oshxona ma’lumoti mavjud emas", { exact: true }).waitFor();
        await page.getByText("Kuryer ma’lumoti mavjud emas", { exact: true }).waitFor();
      }
      assert.ok(requests.some(([, pathname, params]) => pathname.endsWith("/orders/qa-order") && new URLSearchParams(params).get("view") === "operations"));
      assert.ok(requests.some(([, pathname, params]) =>
        pathname.endsWith("/orders") && new URLSearchParams(params).get("search") === "QA-1048"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await page.getByRole("link", { name: "Buyurtmalar ro‘yxatiga", exact: false }).click();
      await page.getByRole("link", { name: "#1048", exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("search"), "QA-1048");
      assert.equal(new URL(page.url()).searchParams.get("offset"), "25");
      assert.equal(await page.getByRole("button", { name: "Arxiv", exact: true }).count(), 0);
      if (width < 768) await page.getByRole("button", { name: /^Filtr/ }).first().click();
      const status = page.getByRole("combobox", { name: "Holat", exact: true });
      const archivedRequest = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname.endsWith("/orders") && url.searchParams.get("adminArchive") === "archived";
      });
      await status.click();
      await page.getByRole("listbox").getByRole("option", { name: "Arxivlangan", exact: true }).click({ timeout: 8000 });
      await archivedRequest;
      await page.waitForURL((url) => url.searchParams.get("archive") === "1");
      assert.match(await status.innerText(), /Arxivlangan/);
      const visibleRequest = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname.endsWith("/orders") && url.searchParams.get("adminArchive") === "visible";
      });
      await status.click();
      await page.getByRole("listbox").getByRole("option", { name: "Barcha holatlar", exact: true }).click();
      await visibleRequest;
      await page.waitForURL((url) => !url.searchParams.has("archive"));
      console.log(`Admin order operations render and filtered return verified at ${width}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
