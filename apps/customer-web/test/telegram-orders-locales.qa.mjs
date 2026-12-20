/* global localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.QA_TELEGRAM || "http://127.0.0.1:39997").origin;
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/, "Use an isolated preview");
const createdAt = "2026-12-31T19:02:00Z";
const statusUpdatedAt = "2026-12-31T19:12:00Z";
const orders = [
  { id: "delivery-active", number: "QA-53", status: "old label", statusCode: "SERVED", type: "DELIVERY", createdAt, total: "96000" },
  { id: "pickup-1", number: "QA-51", status: "old label", statusCode: "READY", type: "PICKUP", createdAt, total: "90000" },
  { id: "cancelled", number: "QA-54", status: "old label", statusCode: "CANCELLED", type: "PICKUP", createdAt },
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
      let trackingRequests = 0;
      let gpsStatus = "waiting";
      const staleTime = new Date(Date.now() - 90_000).toISOString();
      let releaseReceipt;
      const receiptGate = new Promise((resolve) => { releaseReceipt = resolve; });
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
        if (action === "checkout/tracking") {
          trackingRequests++;
          assert.equal(payload.orderId, "delivery-active");
          return route.fulfill({ json: { success: true, data: {
            status: gpsStatus, destination: { latitude: 41.2, longitude: 69.2 },
            location: gpsStatus === "active" ? { latitude: 41.201, longitude: 69.201, updatedAt: new Date().toISOString() } : null,
            ...(gpsStatus === "stale" ? { lastFixAt: staleTime } : {}),
          } } });
        }
        if (action === "checkout/order") {
          const order = orders.find(({ id }) => payload.orderId === id);
          if (order?.id === "pickup-1") await receiptGate;
          assert.ok(order, "Receipt request stays with the selected mocked order");
          return route.fulfill({ json: { success: true, data: { ...order, statusUpdatedAt, address: "QA", paymentMethod: "CASH", subtotal: "90000", deliveryFee: "6000",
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
      assert.ok(await active.evaluate((card) => card === card.parentElement.firstElementChild), "Ready order takes priority");
      assert.ok((await active.textContent()).includes(fixture.total));
      await active.getByRole("button", { name: fixture.open, exact: true }).press("Enter");
      await active.getByRole("button", { name: fixture.close, exact: true }).waitFor();
      assert.equal(await active.getByRole("button", { name: fixture.close }).getAttribute("aria-expanded"), "true");
      const details = active.getByRole("region", { name: /QA-51/ });
      const heading = details.getByRole("heading");
      await heading.waitFor();
      await page.waitForFunction(() => document.activeElement?.id === "telegram-order-details-title");
      const positioned = await heading.evaluate((element) => {
        const { top, bottom, left, width } = element.getBoundingClientRect();
        const target = document.elementFromPoint(left + width / 2, (top + bottom) / 2);
        return { top, bottom, visible: element.contains(target) };
      });
      assert.ok(positioned.top >= 0 && positioned.bottom <= 844 && positioned.visible,
        "Details scroll into view before receipt returns: " + JSON.stringify(positioned));
      const timeline = details.getByRole("list", { name: /Buyurtma bosqichlari|Этапы заказа/ });
      const timelinePositions = await timeline.getByRole("listitem").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
      assert.equal(timelinePositions.length, 4);
      assert.ok(timelinePositions.every((position, index) => index === 0 || position > timelinePositions[index - 1]));
      assert.equal(await timeline.locator('[aria-current="step"]').textContent(), "3" + fixture.ready);
      assert.equal(trackingRequests, 0, "No GPS request before customer expands the selected order");
      releaseReceipt();
      await active.getByText(fixture.payment, { exact: true }).waitFor();
      const recorded = active.locator('time[datetime="' + statusUpdatedAt + '"]');
      await recorded.waitFor();
      assert.match(await recorded.textContent(), /00:12$/);
      for (const count of fixture.counts) await active.getByText(count, { exact: true }).waitFor();
      await heading.press("Escape");
      const reopen = active.getByRole("button", { name: fixture.open, exact: true });
      assert.equal(await reopen.getAttribute("aria-expanded"), "false");
      assert.ok(await reopen.evaluate((button) => button === document.activeElement));
      assert.equal(await page.getByRole("button", { name: /^(Holatini yangilash|Обновить статус)$/ }).count(), 1);
      const inDelivery = page.getByRole("listitem").filter({ hasText: "QA-53" });
      await inDelivery.getByRole("button", { name: /^(Kuryerni kuzatish|Отследить курьера)$/ }).click();
      await page.waitForFunction(() => document.activeElement?.id === "telegram-order-map-title");
      await inDelivery.getByRole("status").filter({ hasText: /Kuryer joylashuvi kutilmoqda|местоположение курьера/i }).waitFor();
      assert.equal(await inDelivery.locator(".leaflet-container").count(), 0, "A destination alone cannot display a stale GPS map");
      assert.equal(await page.getByRole("button", { name: /^(Holatini yangilash|Обновить статус)$/ }).count(), 1);
      const refresh = page.getByRole("button", { name: /^(Holatini yangilash|Обновить статус)$/ });
      const freshMap = inDelivery.locator(".leaflet-container");
      gpsStatus = "active";
      await refresh.click();
      await freshMap.waitFor();
      const mapBounds = await freshMap.boundingBox();
      assert.ok(mapBounds && mapBounds.height <= 260, "Telegram gets compact fresh map");
      gpsStatus = "stale";
      await refresh.click();
      await freshMap.waitFor({ state: "detached" });
      await inDelivery.locator('time[datetime="' + staleTime + '"]').waitFor();
      await region.getByRole("button", { name: fixture.history }).press("Enter");
      const cancelled = page.getByRole("listitem").filter({ hasText: "QA-54" });
      await cancelled.getByRole("button", { name: fixture.open, exact: true }).click();
      const endedStages = cancelled.getByRole("list", { name: /Buyurtma bosqichlari|Этапы заказа/ });
      assert.equal(await endedStages.getByRole("listitem").count(), 1, "Cancellation must not imply earlier milestones");
      assert.match(await endedStages.getByRole("listitem").textContent(), /Bekor qilindi|Отменён/);
      const completed = page.getByRole("listitem").filter({ hasText: "QA-52" });
      await completed.getByText(fixture.done, { exact: true }).waitFor();
      await completed.getByRole("button", { name: fixture.open, exact: true }).click();
      await completed.locator("dt").filter({ hasText: fixture.fee }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      assert.deepEqual(errors, []);
      await page.close();
      console.log(width + " " + locale + ": priority, delayed details focus, vertical timeline, inactive GPS, cancellation, receipt and locale");
    }
  }
} finally { await browser.close(); }
