import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.QA_WEB ?? "http://127.0.0.1:39790");
assert.equal(base.hostname, "127.0.0.1", "Isolated browser preview only");
const fixtureSession = { id: "qa-customer", name: "QA", phone: "+998900000001", accessToken: "qa-reorder-local", refreshToken: "qa-local", tokenType: "Bearer" };
const existing = { key: "qa-existing-base--", productId: "qa-existing", productName: "Existing item QA", unitPrice: "12000", quantity: 2, modifiers: [] };
const historical = { id: "qa-row", productId: "qa-repeat", productName: "Repeat item QA", quantity: "1", unitPrice: "10000", totalPrice: "10000", notes: "QA note", modifierSnapshot: [] };
const product = { id: "qa-repeat", categoryId: "qa", name: "Repeat item QA", sellingPrice: "25000", variants: [{ id: "qa-current-default", name: "Standart", sellingPrice: "26000", isDefault: true }], modifiers: [] };
const snapshot = (status, type) => ({
  id: "qa-order", status, type, createdAt: "2026-12-18T00:00:00Z",
  order: { id: "qa-inner", orderNumber: "QA-1", total: "10000", status, items: [historical], payments: [], statusHistory: [] },
});
const href = (locale) => new URL((locale === "ru" ? "/ru" : process.env.QA_UZ_PREFIX ?? "") + "/orders/qa-order", base).href;
const browser = await chromium.launch();

try {
  for (const width of [320, 390, 768, 1440]) {
    for (const locale of (process.env.QA_REORDER_LOCALES ?? "uz,ru").split(",")) {
      const ru = locale === "ru";
      const buttonName = ru ? "Повторить заказ" : "Qayta buyurtma";
      const ctx = await browser.newContext({ viewport: { width, height: 820 }, serviceWorkers: "block", reducedMotion: "reduce" });
      let type = "DELIVERY", status = "SERVED", response = "ok", catalogReads = 0, writes = 0;
      await ctx.addInitScript(({ fixtureSession, existing }) => {
        localStorage.setItem("mazetto.customer.splash.seen", "1");
        localStorage.setItem("mazetto.customer.session", JSON.stringify(fixtureSession));
        localStorage.setItem("mazetto.customer.cart", JSON.stringify([existing]));
        localStorage.setItem("mazetto.customer.fulfillment.qa-customer", JSON.stringify({
          selection: { type: "PICKUP", branchId: "qa-br", branchName: "QA Branch", branchAddress: "QA", location: null }, confirmed: true,
        }));
      }, { fixtureSession, existing });
      await ctx.routeWebSocket("**/socket.io/**", (socket) => socket.close());
      await ctx.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== base.origin) return route.abort();
        if (url.pathname === "/api/v1/customer/auth/refresh" && req.method() === "POST") {
          const { accessToken, tokenType, ...customer } = fixtureSession;
          return route.fulfill({ json: { success: true, data: { customer, tokens: { accessToken, tokenType } } } });
        }
        if (!["GET", "HEAD"].includes(req.method())) { writes++; return route.abort(); }
        if (url.pathname === "/api/v1/customer/me/orders/qa-order") return route.fulfill({ json: { success: true, data: snapshot(status, type) } });
        if (url.pathname === "/api/v1/customer/menu/products") {
          catalogReads++;
          assert.equal(url.searchParams.get("branchId"), "qa-br");
          if (response === "fail") return route.fulfill({ status: 503, json: { success: false } });
          if (response === "ok") await new Promise((resolve) => setTimeout(resolve, 250));
          return route.fulfill({ json: { success: true, data: response === "stale" ? [] : [product] } });
        }
        if (url.pathname.startsWith("/api/v1/")) return route.fulfill({ json: { success: true, data: [] } });
        return route.continue();
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const cart = () => page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]"));
      const action = page.getByRole("button", { name: buttonName, exact: true });
      try {
        await page.goto(href(locale));
        await page.getByText("QA-1", {exact:false}).first().waitFor();
        assert.equal(await action.count(), 0, "SERVED coexists with active delivery; no reorder");
        assert.equal(catalogReads, 0);
        type = "PICKUP";
        await page.reload();
        await action.waitFor();
        assert.match(await action.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby"))?.textContent ?? ""), ru ? /Товары в корзине останутся/ : /Savatdagi mahsulotlar qoladi/);
        await action.evaluate((el) => { el.click(); el.click(); });
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]").length === 2);
        assert.equal(catalogReads, 1, "Immediate double activation reads and adds once");
        const merged = await cart();
        assert.deepEqual(merged[0], existing);
        assert.equal(merged[1].unitPrice, "26000", "A historical base line shows current default variant price");
        assert.equal(merged[1].quantity, 1);
        assert.equal(merged[1].notes, "QA note");

        for (const failed of ["stale", "fail"]) {
          response = failed;
          status = "COMPLETED";
          type = "DELIVERY";
          await page.reload();
          await action.waitFor();
          await action.click();
          await page.getByRole("status").filter({ hasText: ru ? /Корзина не изменилась/ : /Savat o‘zgarmadi/ }).waitFor();
          assert.deepEqual(await cart(), [existing], "Stale or missing catalog leaves current cart untouched");
        }

        assert.equal(catalogReads, 3);
        assert.equal(writes, 0);
        assert.deepEqual(errors, []);
        console.log(width + " " + locale + ": active hidden, history additive once, stale/failed catalog preserved, no writes");
      } catch (error) {
        console.error({ width, locale, errors, body: (await page.locator("body").innerText()).slice(0, 600) });
        throw error;
      } finally { await ctx.close(); }
    }
  }
} finally { await browser.close(); }
