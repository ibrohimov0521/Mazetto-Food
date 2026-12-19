/* global localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.QA_TELEGRAM || "http://127.0.0.1:39997").origin;
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/, "Use an isolated preview");
const createdAt = "2026-12-31T19:02:00Z";
const orders = [
  { id: "pickup-1", number: "QA-51", status: "old label", statusCode: "READY", type: "PICKUP", createdAt, total: "90000" },
  { id: "delivery-2", number: "QA-52", status: "old label", statusCode: "COMPLETED", type: "DELIVERY", createdAt, total: "96000" },
];
const copy = {
  uz: { region: "Buyurtmalar bo‘limi", current: "Faol", history: "Tarix", ready: "Tayyor", done: "Yetkazildi", open: "Tafsilotlar", close: "Tafsilotlarni yopish", date: "1-yan, 2027, 00:02", total: "90\u00a0000\u00a0so‘m", payment: "Naqd", fee: "Yetkazish", counts: ["1 ta mahsulot:", "2 ta mahsulot:", "5 ta mahsulot:"] },
  ru: { region: "Раздел заказов", current: "Активные", history: "История", ready: "Готов", done: "Доставлен", open: "Детали", close: "Скрыть детали", date: "1 янв. 2027 г., 00:02", total: "90\u00a0000\u00a0сум", payment: "Наличные", fee: "Доставка", counts: ["1 товар:", "2 товара:", "5 товаров:"] },
};
const widths = process.env.QA_WIDTH ? [Number(process.env.QA_WIDTH)] : [320, 390, 430, 768, 1440];
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const width of widths) {
    for (const locale of ["uz", "ru"]) {
      const fixture = copy[locale];
      const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: "block" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript((lang) => localStorage.setItem("mazetto.telegram.locale", lang), locale);
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === "telegram.org" && url.pathname.endsWith("/telegram-web-app.js")) {
          return route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"fixture-only",ready(){},expand(){}}};' });
        }
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const action = url.pathname.split("/mini-app/")[1];
        const payload = route.request().postDataJSON();
        assert.equal(payload.initData, "fixture-only");
        if (action === "menu") return route.fulfill({ json: { success: true, data: { linked: true, cart: null, products: [], categories: [] } } });
        if (action === "checkout/orders") return route.fulfill({ json: { success: true, data: orders } });
        if (action === "checkout/order") {
          const order = orders.find(({ id }) => payload.orderId === id);
          assert.ok(order, "Receipt request stays with the selected mocked order");
          return route.fulfill({ json: { success: true, data: { ...order, address: "QA", paymentMethod: "CASH", subtotal: "90000", deliveryFee: "6000",
            items: [1, 2, 5].map((quantity) => ({ quantity, name: "QA fixture " + quantity, lineTotal: "90000" })),
          } } });
        }
        throw new Error("Unexpected QA API request: " + action);
      });
      await page.goto(origin + "/telegram");
      await page.getByRole("button", { name: /^(Buyurtmalar|Заказы)$/ }).click();
      const region = page.getByRole("group", { name: fixture.region });
      await region.getByRole("button", { name: fixture.current }).waitFor();
      const active = page.getByRole("listitem").filter({ hasText: "QA-51" });
      await active.getByText(fixture.ready, { exact: true }).waitFor();
      assert.equal(await active.locator("time").textContent(), fixture.date);
      assert.ok((await active.textContent()).includes(fixture.total));
      await active.getByRole("button", { name: fixture.open, exact: true }).press("Enter");
      await active.getByRole("button", { name: fixture.close, exact: true }).waitFor();
      assert.equal(await active.getByRole("button", { name: fixture.close }).getAttribute("aria-expanded"), "true");
      await active.getByText(fixture.payment, { exact: true }).waitFor();
      for (const count of fixture.counts) await active.getByText(count, { exact: true }).waitFor();
      await active.getByRole("button", { name: fixture.close, exact: true }).press("Enter");
      assert.equal(await active.getByRole("button", { name: fixture.open }).getAttribute("aria-expanded"), "false");
      await region.getByRole("button", { name: fixture.history }).press("Enter");
      const completed = page.getByRole("listitem").filter({ hasText: "QA-52" });
      await completed.getByText(fixture.done, { exact: true }).waitFor();
      await completed.getByRole("button", { name: fixture.open, exact: true }).click();
      await completed.locator("dt").filter({ hasText: fixture.fee }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      assert.deepEqual(errors, []);
      await page.close();
      console.log(width + " " + locale + ": active/history, keyboard details, year rollover and receipt quantities");
    }
  }
} finally { await browser.close(); }
