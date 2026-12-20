/* global document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3931").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("Run this fixture only against the local customer app.");
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let status = "CONFIRMED";
  let trackingStatus = "active";
  let trackingRequests = 0;
  const staleFix = new Date(Date.now() - 90_000).toISOString();
  await page.route("https://telegram.org/**", (route) =>
    route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"fixture-only",ready(){},expand(){}}};' }),
  );
  await page.route("**/api/v1/telegram/mini-app/**", (route) => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    if (route.request().url().endsWith("/checkout/tracking")) {
      trackingRequests++;
      assert.equal(route.request().method(), "POST");
      assert.deepEqual(route.request().postDataJSON(), { initData: "fixture-only", orderId: "fixture-1" });
      const destination = { latitude: 41.313, longitude: 69.253 };
      const location = { latitude: 41.31, longitude: 69.25, updatedAt: new Date().toISOString() };
      return route.fulfill({ json: { success: true, data: trackingStatus === "active"
        ? { status: "active", destination, location, route: { geometry: [[41.31, 69.25], [41.313, 69.253]], distanceMeters: 540, durationSeconds: 160 } }
        : { status: "stale", location: null, lastFixAt: staleFix, destination } } });
    }
    const orders = route.request().url().endsWith("/checkout/orders");
    const data = orders ? [{ id: "fixture-1", type: "DELIVERY", number: "TG-1", statusCode: status, status: "stale label" }]
      : { linked: true, cart: null, botLink: null, products: [] };
    return route.fulfill({ json: { success: true, data } });
  });
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABh6FO1AAAAABJRU5ErkJggg==", "base64"),
  }));
  await page.goto(origin + "/telegram");
  await page.getByRole("button", { name: "Buyurtmalar", exact: true }).click();
  await page.getByText("Yangi buyurtma", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Kuryerni kuzatish" }).count(), 0);
  status = "PREPARING";
  await page.getByText("Tayyorlanmoqda", { exact: true }).waitFor({ timeout: 10000 });
  status = "READY";
  await page.getByText("Tayyor", { exact: true }).waitFor({ timeout: 10000 });
  status = "SERVED";
  await page.getByText("Kuryer yo\u2018lda", { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(trackingRequests, 0, "No tracking poll before explicit map open");
  await page.getByRole("button", { name: "Kuryerni kuzatish", exact: true }).click();
  const map = page.getByRole("region", { name: "Yetkazish xaritasi" });
  await map.waitFor();
  assert.ok(trackingRequests >= 1);
  assert.equal(await page.getByText(/Taxminiy vaqt/).count(), 0, "No unconfirmed ETA");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  trackingStatus = "stale";
  await page.getByRole("button", { name: "Holatini yangilash", exact: true }).click();
  await page.getByText("Kuryer joylashuvi yangilanmoqda", { exact: true }).waitFor({ timeout: 12000 });
  assert.equal(await map.count(), 0, "No stale courier or destination-only map");
  await page.locator('time[datetime="' + staleFix + '"]').waitFor();
  status = "COMPLETED";
  await page.getByText("Faol buyurtma yo‘q", { exact: true }).waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "Tarix", exact: true }).click();
  await page.getByText("Yetkazildi", { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await page.getByRole("button", { name: "Kuryerni kuzatish" }).count(), 0);
  assert.equal(await map.count(), 0);
  assert.equal(await page.locator("li").filter({ hasText: "TG-1" }).locator("svg").count(), 1);
  console.log("Telegram Mini App: all 5 delivery stages refreshed with icons, map only while en route.");
  await page.close();
  const web = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ru-RU" });
  const now = "2026-12-12T06:00:00Z";
  const pickup = {
    id: "fixture-web", status: "READY", type: "PICKUP", createdAt: now,
    branch: { name: "Sinov filial" },
    order: {
      id: "fixture-internal", orderNumber: "WEB-1", status: "READY", total: "1000", items: [],
      statusHistory: ["NEW", "CONFIRMED", "PREPARING", "READY"].map((toStatus, i) => ({ id: String(i), toStatus, createdAt: now })),
    },
  };
  await web.route("**/api/v1/**", (route) => {
    const headers = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith("/auth/refresh") ? { customer: { id: "fixture-customer", name: "Sinov" }, tokens: { accessToken: "fixture-only" } }
      : path.endsWith("/orders/fixture-web") ? pickup : [];
    return route.fulfill({ headers, json: { success: true, data } });
  });
  await web.goto(origin + "/ru/orders/fixture-web");
  const timeline = web.locator("section[data-order-timeline]");
  await timeline.locator("[aria-current=step]").getByText("Готов", { exact: true }).waitFor({ timeout: 15000 });
  assert.deepEqual(await timeline.locator("[data-order-step-label]").allTextContents(), ["Новый заказ", "Готовится", "Готов", "Выдан"]);
  assert.equal(await timeline.locator("ol li svg").count(), 4);
  assert.equal(await web.getByText("Новый заказ", { exact: true }).count(), 1); // The single axis suppresses legacy duplicate confirmation.
  const viewport = await web.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  assert.equal(viewport, true);
  console.log("Customer pickup webpage: 4 stages/icons, legacy duplicate suppressed, no mobile overflow.");
} finally {
  await browser.close();
}
