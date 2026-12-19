import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.QA_WEB || "http://127.0.0.1:39781");
assert.equal(base.hostname, "127.0.0.1", "Loopback checkout fixture only");
const uzPrefix = process.env.QA_UX_UZ_PREFIX ?? "";
const session = { id: "checkout-fixture", name: "Sinov mijoz", phone: "+998900000001", accessToken: "fixture", refreshToken: "fixture", tokenType: "Bearer" };
const branch = { id: "qa-branch", name: "Sinov filiali", address: "Sergeli 7/3", acceptsOrders: true, deliveryEnabled: true, pickupEnabled: true };
const location = { latitude: 41.3123, longitude: 69.28, source: "map", address: "Sinov ko‘chasi, 42", house: "42", apartment: "8", entrance: "", floor: "", landmark: "" };
const selection = { type: "DELIVERY", branchId: branch.id, branchName: branch.name, branchAddress: branch.address, location };
const item = { key: "qa-lavash", productId: "qa-product", productName: "Sinov lavashi", unitPrice: "117000", quantity: 2, modifiers: [], notes: "Sinov izohi" };
const quote = { subtotal: "234000", deliveryFee: "10000", total: "244000", paymentMethods: [{ code: "CASH", label: "Naqd", status: "AVAILABLE" }] };
const browser = await chromium.launch();
const compact = (value) => value.replace(/[\s\u00a0\u202f,']/g, "");
try {
  for (const width of process.env.QA_WIDTH ? [Number(process.env.QA_WIDTH)] : [320, 390, 768, 1440]) {
    for (const locale of process.env.QA_LOCALE ? [process.env.QA_LOCALE] : ["uz", "ru"]) {
      for (const theme of ["light", "dark"]) {
        const context = await browser.newContext({ viewport: { width, height: 780 }, colorScheme: theme, reducedMotion: "reduce", hasTouch: width < 768, isMobile: width < 768, serviceWorkers: "block" });
        let orderAttempts = 0;
        try {
          await context.addInitScript(({ session, item, selection, theme }) => {
            if (sessionStorage.getItem("phase4-checkout-fixture")) return;
            sessionStorage.setItem("phase4-checkout-fixture", "1");
            localStorage.setItem("mazetto.customer.session", JSON.stringify(session));
            localStorage.setItem("mazetto.customer.cart", JSON.stringify([item]));
            localStorage.setItem("mazetto.customer.fulfillment." + session.id, JSON.stringify({ selection, confirmed: true }));
            localStorage.setItem("mazetto.customer.theme", theme);
            localStorage.setItem("mazetto.customer.splash.seen", "1");
          }, { session, item, selection, theme });
          await context.route("**/*", async (route) => {
            const req = route.request();
            const url = new URL(req.url());
            if (url.origin !== base.origin) return route.abort();
            if (!url.pathname.startsWith("/api/")) return route.continue();
            const json = (data) => route.fulfill({ json: { success: true, data } });
            if (url.pathname.endsWith("/customer/auth/refresh")) return json({ customer: session, tokens: session });
            if (url.pathname.endsWith("/customer/checkout/quote") && req.method() === "POST") {
              const body = req.postDataJSON();
              assert.equal(body.deliveryLocation.house, "42");
              assert.equal(body.items[0].quantity, 2);
              return json(quote);
            }
            if (url.pathname.endsWith("/customer/orders") && req.method() === "POST") {
              orderAttempts += 1;
              const body = req.postDataJSON();
              assert.equal(body.deliveryLocation.house, "42");
              assert.equal(body.items[0].quantity, 2);
              await new Promise((resolve) => setTimeout(resolve, 250));
              return route.fulfill({ status: 400, json: { success: false, error: { message: "QA order blocked" } } });
            }
            if (req.method() !== "GET") return route.abort();
            if (url.pathname.endsWith("/customer/branches")) return json([branch]);
            return json([]);
          });
          const page = await context.newPage();
          page.setDefaultTimeout(12000);
          const prefix = locale === "ru" ? "/ru" : uzPrefix;
          await page.goto(new URL(prefix + "/cart", base).href, { waitUntil: "domcontentloaded" });
          const dock = page.locator('.mf-order-action[data-placement="cart"]');
          const checkoutLink = dock.getByRole("link");
          await checkoutLink.waitFor();
          assert.equal(await page.locator(".mf-bottom-nav").count(), 0);
          const returnToMenu = page.locator(".mf-cart-menu-link");
          assert.match(await returnToMenu.getAttribute("href"), /\/menu$/);
          assert.ok((await returnToMenu.boundingBox()).height >= 44);
          assert.equal(await dock.evaluate((node) => getComputedStyle(node).position), "fixed");
          await dock.getByText(/10(?:[,\s\u00a0\u202f]*)000/).waitFor();
          assert.match(compact(await dock.innerText()), /244000/);
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await checkoutLink.waitFor();
          assert.ok((await checkoutLink.boundingBox()).height >= 44);
          await checkoutLink.focus();
          await page.keyboard.press("Enter");
          await page.waitForURL("**/checkout");
          const checkoutDock = page.locator('.mf-order-action[data-placement="checkout"]');
          const submit = checkoutDock.getByRole("button", { name: locale === "ru" ? /^Оформить заказ · /i : /^Buyurtma berish · /i });
          await submit.waitFor();
          assert.equal(await submit.isEnabled(), true);
          assert.match(compact(await submit.innerText()), /244000/);
          assert.equal(await checkoutDock.locator(".mf-order-action-total").count(), 0);
          assert.equal(await page.getByText("Sinov ko‘chasi, 42", { exact: true }).count(), 1);
          assert.equal(await page.locator(".mf-summary-destination").count(), 0);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
          assert.equal(orderAttempts, 0);
          if (width === 390 && locale === "uz" && theme === "dark") {
            await submit.evaluate((button) => { button.click(); button.click(); });
            await page.getByText("QA order blocked", { exact: true }).first().waitFor();
            assert.equal(orderAttempts, 1);
          }
          console.log(width + "px " + locale + " " + theme + " cart/checkout PASS");
        } finally { await context.close(); }
      }
    }
  }
} finally { await browser.close(); }
