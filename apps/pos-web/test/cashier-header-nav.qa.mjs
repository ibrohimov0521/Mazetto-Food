/* global document, getComputedStyle, localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3479");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
});
const branch = { id: "fixture-branch", name: "Sinov filial", code: "QA" };
const shift = { id: "fixture-shift", shiftNumber: 1, status: "OPEN", openingBalance: "0", openedAt: "2026-12-12T10:00:00Z", branch };
const retained = { id: "left", orderNumber: "01", type: "DINE_IN", status: "READY", paymentStatus: "PENDING", total: "10000", items: [], payments: [{ id: "p1", amount: "5000", status: "SUCCESS" }] };

try {
  for (const [width, desktop, canPay, cashierOnly] of [[320, false, true, true], [390, true, true], [960, false, true], [1440, true, true], [360, false, false], [390, false, true], [430, false, true]]) {
    const context = await browser.newContext({
      viewport: { width, height: 880 }, hasTouch: width < 500, isMobile: !desktop && width < 500,
      ...(desktop ? { userAgent: "MAZETTO-Desktop/0.2.12" } : {}),
    });
    try {
      const permissions = ["POS_USE", "SHIFT_VIEW_OWN", "ORDER_VIEW"];
      if (!cashierOnly) permissions.push("KITCHEN_VIEW", "COURIER_DELIVERY_VIEW");
      if (canPay) permissions.push("PAYMENT_CREATE");
      await context.addInitScript(({ branchId, permissions }) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: { id: "fixture-staff", branchId, employeeId: "fixture-employee", roles: ["CASHIER"], permissions },
          tokens: { accessToken: "fixture", tokenType: "Bearer" },
        }));
      }, { branchId: branch.id, permissions });
      let orders = [{ ...retained, status: "CANCELLED" }, { ...retained, type: "DELIVERY" },
        { ...retained, payments: [{ amount: "10000", status: "SUCCESS" }] }, { ...retained, payments: null }];
      let reads = 0;
      await context.route("**/api/v1/**", (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/^\/api\/v1/, "");
        let data = [];
        if (path === "/orders" && url.searchParams.get("limit") === "20") {
          reads++;
          assert.equal(url.searchParams.get("paymentStatus"), "PENDING");
          assert.equal(url.searchParams.get("excludeType"), "DELIVERY");
          assert.equal(url.searchParams.get("excludeStatus"), "CANCELLED");
          const offset = Number(url.searchParams.get("offset"));
          data = orders.slice(offset, offset + 20);
        } else if (path === "/cash-register/shift") data = shift;
        else if (path === "/cash-register/shifts") data = [shift];
        else if (path === "/pos/catalog") data = { branchId: branch.id, categories: [], products: [], paymentMethods: [] };
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/pos", base).href);
      const header = page.locator("header[data-cashier-header]");
      const nav = header.getByRole("navigation", { name: "Kassa bo‘limlari" });
      const history = nav.getByRole("link", { name: "Tarix", exact: true });
      const shiftLink = nav.getByRole("link", { name: "Smena", exact: true });
      await history.waitFor();
      const navSize = await history.evaluate((node) => ({
        height: Math.round(node.getBoundingClientRect().height),
        radius: parseFloat(getComputedStyle(node).borderTopLeftRadius),
      }));
      assert.deepEqual(navSize, { height: 44, radius: 22 });
      assert.equal(await page.locator("#staff-sidebar").count(), 0);
      assert.equal(await shiftLink.count(), 1);

      if (canPay) {
        const payment = nav.getByRole("link", { name: /Qolgan to‘lovlar/ });
        const badge = payment.locator("[data-unpaid-payment-badge]");
        if (!reads) await page.waitForResponse((response) => response.url().includes("/orders?") && response.url().includes("limit=20"));
        assert.equal(await badge.count(), 0);
        orders = [...Array.from({ length: 20 }, () => ({ ...retained, total: "0" })), retained];
        await page.evaluate(() => window.dispatchEvent(new Event("mazetto:cashier-queue-change")));
        await badge.waitFor();
        assert.match(await payment.getAttribute("aria-label"), /to‘lanmagan/);
        orders = [];
        await page.evaluate(() => window.dispatchEvent(new Event("mazetto:cashier-queue-change")));
        await badge.waitFor({ state: "hidden" });
      } else {
        assert.equal(await nav.getByRole("link", { name: /Qolgan to‘lovlar/ }).count(), 0);
        assert.equal(reads, 0);
      }

      const workspaces = header.getByRole("navigation", { name: "Ruxsat berilgan panellar" }).first();
      const [left, right] = await Promise.all([workspaces.boundingBox(), nav.boundingBox()]);
      assert.ok(left && right && left.x + left.width <= right.x + 1, JSON.stringify({ width, left, right }));
      assert.ok(right.x + right.width <= width + 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
      await history.click();
      await page.waitForURL((url) => url.pathname === "/pos/history");
      assert.equal(await history.getAttribute("aria-current"), "page");
      if (!desktop && width <= 900) {
        const profile = header.getByRole("button", { name: "Profil menyusi" });
        const [trigger, headerBox] = await Promise.all([profile.boundingBox(), header.boundingBox()]);
        assert.ok(trigger && headerBox && trigger.x + trigger.width >= width - 16, JSON.stringify({ width, trigger }));
        assert.ok(trigger.y + trigger.height <= right.y, JSON.stringify({ width, trigger, nav: right }));
        await profile.click();
        const menuId = await profile.getAttribute("aria-controls");
        assert.ok(menuId);
        const menu = page.locator(`[id="${menuId}"]`);
        const box = await menu.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, JSON.stringify({ width, box }));
        assert.equal(await menu.getByRole("button", { name: "Chiqish" }).isVisible(), true);
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
      }
      const returnToPos = header.getByRole("navigation", { name: "Ruxsat berilgan panellar" }).first().getByRole("link", { name: "Kassa", exact: true });
      await returnToPos.click();
      await page.waitForURL((url) => url.pathname === "/pos");
      console.log(`Cashier header, badge, permission and history passed at ${width}px (${desktop ? "Desktop UA" : "web"})`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
