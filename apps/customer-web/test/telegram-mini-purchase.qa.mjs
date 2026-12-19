/* global document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3931").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("This synthetic fixture must use a loopback customer build.");
const product = {
  id: "lavash", revision: "fixture", name: "Sinov Lavash", description: "Sinov taom tavsifi",
  price: 25000, imageUrl: null, category: { id: "food", name: "Lavashlar" },
  variants: [{ id: "small", name: "Kichik", price: 25000 }, { id: "large", name: "Katta", price: 30000 }],
  modifiers: [{ id: "without", name: "Bodiringsiz", price: 0, min: 0, max: 1 }],
};
const line = {
  id: "cart-line", name: product.name, variant: "Katta", quantity: 1, unitPrice: "30000", lineTotal: "30000",
  modifiers: [{ name: "Bodiringsiz", quantity: 1, price: "0" }],
};
const summary = { id: "order-fixture", number: "TG-45", status: "Yangi buyurtma", statusCode: "NEW",
  type: "DELIVERY", total: "42000", createdAt: "2026-12-14T05:23:00Z" };
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const width of [320, 390, 430]) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const current = { lines: [], confirm: 0, detail: 0 };
    try {
      await page.route("**/*", async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.hostname === "telegram.org" && /telegram-web-app\.js$/.test(u.pathname))
          return route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"fixture-only",ready(){},expand(){}}};' });
        if (u.origin !== origin) return route.abort();
        const action = u.pathname.split("/api/v1/telegram/mini-app/")[1];
        if (!action) return u.pathname.startsWith("/api/") ? route.abort() : route.continue();
        const payload = req.postDataJSON();
        const reply = (data) => route.fulfill({ json: { success: true, data } });
        const cart = () => ({ total: current.lines.length ? "30000" : "0", items: current.lines });
        assert.equal(payload.initData, "fixture-only");
        if (action === "menu") return reply({ products: [product], linked: true, cart: cart() });
        if (action === "cart") {
          assert.equal(payload.variantId, "large");
          assert.deepEqual(payload.modifiers, [{ modifierId: "without", quantity: 1 }]);
          current.lines = [line];
          return reply(cart());
        }
        if (action === "cart/view") return reply(cart());
        if (action === "checkout/options") return reply({
          delivery: true, addresses: [{ id: "saved", label: "Sinov manzil" }],
          branches: [{ id: "both", name: "Sinov A", pickup: true, delivery: true }, { id: "pickup", name: "Sinov B", pickup: true, delivery: false }],
        });
        if (action === "checkout/quote") {
          assert.equal(payload.branchId, "both");
          assert.equal(payload.addressId, "saved");
          return reply({ ref: "quote-local", total: "42000", subtotal: "30000", deliveryFee: "12000", address: "Sinov manzil", items: [line] });
        }
        if (action === "checkout/confirm") {
          assert.equal(payload.ref, "quote-local");
          current.confirm++;
          return reply(summary);
        }
        if (action === "checkout/orders") return reply(current.confirm ? [summary] : []);
        if (action === "checkout/order") {
          current.detail++;
          assert.equal(payload.orderId, summary.id);
          return reply({ ...summary, subtotal: "30000", deliveryFee: "12000", address: "Sinov manzil", branchName: "Sinov A", supportPhone: null, paymentMethod: "CASH", items: [line] });
        }
        throw new Error("Unmocked endpoint: " + action);
      });
      const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
      const visible = (locator) => locator.waitFor({ state: "visible", timeout: 12000 });
      await page.goto(origin + "/telegram");
      await visible(page.getByRole("searchbox", { name: "Taom qidirish" }));
      await page.getByRole("searchbox", { name: "Taom qidirish" }).fill("sInOv");
      await page.getByText(product.name, { exact: true }).click();
      await button(/Katta/).click();
      await page.getByRole("checkbox", { name: /Bodiringsiz/ }).check();
      await button(/Savatga qo‘shish/).click();
      await visible(page.getByRole("searchbox", { name: "Taom qidirish" }));
      assert.equal(await page.getByRole("searchbox", { name: "Taom qidirish" }).inputValue(), "sInOv");
      await button(/Savatni ochish/).click();
      await visible(page.getByText(/Bodiringsiz/).first());
      await button("Davom etish").click();
      const branch = page.getByLabel("Filial", { exact: true });
      await visible(branch);
      await branch.selectOption("pickup");
      await button("Yetkazib berish").click();
      assert.equal(await branch.count(), 0);
      await visible(page.getByText("Sinov A", { exact: true }));
      await button("Olib ketish").click();
      assert.equal(await branch.inputValue(), "both");
      await button("Yetkazib berish").click();
      assert.equal(await branch.count(), 0);
      await visible(page.getByText("Sinov A", { exact: true }));
      await page.getByLabel("Yetkazish manzili", { exact: true }).selectOption("saved");
      await visible(page.getByText(/Naqd/i).first());
      await button("Hisobni ko‘rish").click();
      const confirm = button(/^Buyurtma berish · 42[\s.,]000\sso‘m$/);
      await visible(confirm);
      await visible(page.getByText(/Bodiringsiz/).first());
      for (const amount of [/30\D?000/, /12\D?000/, /42\D?000/]) await visible(page.getByText(amount).first());
      await confirm.click();
      await visible(page.getByText(/TG-45/).first());
      assert.equal(current.confirm, 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
      if (current.detail === 0) await button(/Tafsilotlar/).first().click();
      await visible(page.getByText(/Bodiringsiz/).first());
      assert.ok(current.detail >= 1);
      console.log(`${width}px: search, product, add without leaving menu, cart, compatible branch retention, quote and own order details passed.`);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
