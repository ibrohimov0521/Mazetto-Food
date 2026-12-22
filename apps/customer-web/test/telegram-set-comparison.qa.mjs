/* global document, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:41977").origin;
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const items = [
  { id: "line-a", productId: "lavash", name: "Lavash", quantity: 1, lineTotal: "25000" },
  { id: "line-b", productId: "drink", name: "Cola", quantity: 1, lineTotal: "7000" },
];
const cart = { total: "32000", items };
const browser = await chromium.launch();
try {
  for (const width of [320, 330, 390, 430]) {
    for (const locale of ["uz", "ru"]) {
      const page = await browser.newPage({ viewport: { width, height: 744 }, hasTouch: true, isMobile: true });
      try {
        const ru = locale === "ru";
        await page.addInitScript((lang) => localStorage.setItem("mazetto.telegram.locale", lang), locale);
        let quotes = 0;
        await page.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.hostname === "telegram.org" && url.pathname.endsWith("/telegram-web-app.js")) {
            return route.fulfill({ contentType: "text/javascript", body: 'window.Telegram={WebApp:{initData:"fixture",ready(){},expand(){}}};' });
          }
          if (url.origin !== origin) return route.abort();
          const action = url.pathname.split("/mini-app/")[1];
          if (!action) return url.pathname.startsWith("/api/") ? route.abort() : route.continue();
          const reply = (data) => route.fulfill({ json: { success: true, data } });
          const payload = route.request().postDataJSON();
          assert.equal(payload.initData, "fixture");
          if (action === "menu") return reply({ linked: true, cart, products: [], categories: [] });
          if (action === "cart/view") return reply(cart);
          if (action === "checkout/active") return reply([]);
          if (action === "checkout/options") return reply({ branches: [{ id: "b", name: "Sinov", pickup: true, delivery: false }], addresses: [], delivery: false });
          if (action === "checkout/quote") {
            quotes++;
            assert.equal(payload.branchId, "b");
            if (!payload.compareSet) return reply({ref:"initial",subtotal:"32000",deliveryFee:"0",total:"32000",items});
            return reply({ ref: "fixture-only", subtotal: "32000", deliveryFee: "0", total: "32000",
              items, ...(width === 330 ? { setComparison:null, setComparisonStatus:"VARIANT_SELECTION_REQUIRED" } :
                { setComparison: { productId: "set", name: "Fixture Set", subtotal: "27000", savings: "5000" } }) });
          }
          throw new Error("Unexpected request: " + action);
        });
        await page.goto(origin + "/telegram");
        await page.waitForFunction((lang) => document.documentElement.lang === lang, locale);
        await page.locator("header nav").getByRole("button", { name: ru ? /^Корзина · 2$/ : /^Savat · 2$/ }).click();
        await page.getByRole("button", { name: ru ? "К оплате" : "To‘lovga", exact: true }).click();
        const compare = page.getByRole("checkbox", { name: ru ? "Проверить наборы" : "Mos setni tekshirish" });
        assert.equal(await compare.isChecked(), false);

        await compare.check();
        await page.getByRole("button", { name: ru ? /Оформить заказ.*32\s000/ : /Buyurtma berish.*32\s000/ }).waitFor();
        await page.getByText(ru?"Состав и стоимость":"Tarkib va narx",{exact:true}).click();
        const comparison = page.getByRole("complementary", { name: ru ? "Сравнение цены с набором" : "Set narxini solishtirish" });
        const offer = comparison.getByText(/Fixture Set.*5\s000/);
        if (width === 330) {
          await comparison.getByText(ru ? /заново выберите объём или вариант/ : /hajmi yoki variantini qayta tanlang/).waitFor();
          assert.equal(await offer.count(),0);
        } else await offer.waitFor();
        await page.getByRole("button", { name: ru ? /Оформить заказ.*32\s000/ : /Buyurtma berish.*32\s000/ }).waitFor();
        assert.ok(quotes >= 1 && quotes <= 2);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
        console.log("PASS", width, locale, "one quote, separate set savings, original checkout untouched");
      } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
