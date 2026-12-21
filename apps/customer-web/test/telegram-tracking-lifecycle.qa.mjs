/* global document, window, navigator */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3931").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch();
const pilot = process.env.MAZETTO_QA_PILOT_TRACKING === "1";
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block", permissions: [] });
  const page = await context.newPage();
  const counts = { list: 0, tracking: 0, mapTiles: 0, geolocation: 0 };
  await page.addInitScript(() => {
    window.qaVisibility = "visible";
    window.qaOnline = true;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.qaVisibility });
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => window.qaOnline });
    const denied = function (_success, error) {
      window.qaGeo = (window.qaGeo ?? 0) + 1;
      error?.({ code: 1, message: "fixture denied" });
    };
    Object.defineProperty(navigator.geolocation, "getCurrentPosition", { value: denied });
    Object.defineProperty(navigator.geolocation, "watchPosition", { value: denied });
  });
  const fixedNow = Date.parse("2026-12-19T10:00:00.000Z");
  await page.clock.install({ time: new Date(fixedNow) });
  let phase = "waiting", orderStatus = "SERVED", freshAt = new Date(fixedNow).toISOString();
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === "telegram.org") return route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"local-fixture-only",ready(){},expand(){}}}' });
    if (url.hostname === "tile.openstreetmap.org") {
      counts.mapTiles++;
      return route.abort();
    }
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/v1/")) return route.continue();
    assert.equal(request.method(), "POST");
    const payload = request.postDataJSON();
    assert.equal(payload.initData, "local-fixture-only");
    let data;
    if (url.pathname.endsWith("/mini-app/menu")) {
      data = { linked: true, products: [], categories: [], cart: null, botLink: null };
    } else if (url.pathname.endsWith("/checkout/orders")) {
      counts.list++;
      data = [{ id: "own-order", number: "QA-620", type: "DELIVERY", status: orderStatus, statusCode: orderStatus, createdAt: new Date(fixedNow).toISOString() }];
    } else if (url.pathname.endsWith("/checkout/tracking")) {
      assert.equal(payload.orderId, "own-order");
      counts.tracking++;
      if (phase === "denied") return route.fulfill({ status: 403, json: { success: false, error: { message: "Fixture access revoked" } } });
      const destination = { latitude: 41.30, longitude: 69.24 };
      const location = { latitude: 41.31, longitude: 69.25, updatedAt: freshAt };
      data = phase === "active" ? { status: "active", location, destination, ...(pilot ? { navigationPilot: true, etaSeconds: 185 } : {}) }
        : phase === "corrupt" ? { status: "active", location: { ...location, longitude: null }, destination }
        : phase === "stale" ? { status: "stale", location: null, lastFixAt: freshAt, destination }
        : phase === "waiting" ? { status: "waiting", location: null, destination }
        : { status: "ended", location: null };
    } else throw new Error("Unexpected fixture action: " + url.pathname);
    return route.fulfill({ json: { success: true, data } });
  });
  const orders = page.getByRole("button", { name: "Buyurtmalar", exact: true });
  const refresh = page.getByRole("button", { name: "Holatini yangilash", exact: true });
  const map = page.getByRole("region", { name: "Yetkazish xaritasi" });
  await page.goto(origin + "/telegram");
  await orders.click();
  await page.getByText("QA-620", { exact: true }).waitFor();
  assert.equal(counts.tracking, 0);
  await page.getByRole("button", { name: "Kuryerni kuzatish", exact: true }).click();
  await page.getByText("Kuryer joylashuvi kutilmoqda", { exact: true }).waitFor();
  assert.equal(await map.count(), 0);
  assert.equal(counts.mapTiles, 0);
  assert.equal(await page.getByRole("button", { name: /Qayta tekshirish/ }).count(), 0);
  phase = "corrupt";
  await refresh.click();
  await page.getByText("Joylashuvni hozir tekshirib bo‘lmadi.", { exact: true }).waitFor();
  assert.equal(await map.count(), 0);
  phase = "active";
  freshAt = new Date(await page.evaluate(() => Date.now())).toISOString();
  await refresh.click();
  await map.waitFor();
  if (pilot) {
    await page.getByRole("dialog",{name:"Kuryerni kuzatish"}).waitFor();
    await page.getByText("Taxminan 4 daqiqa", { exact: true }).waitFor();
    assert.equal(await page.locator('time[datetime="' + freshAt + '"]').count(), 0);
  } else {
    assert.ok((await map.boundingBox()).height <= 240);
    await page.locator('time[datetime="' + freshAt + '"]').waitFor();
  }
  await page.evaluate(() => {
    window.qaVisibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await map.waitFor({ state: "detached" });
  const hidden = { list: counts.list, tracking: counts.tracking };
  await page.clock.fastForward(60_000);
  assert.deepEqual({ list: counts.list, tracking: counts.tracking }, hidden, "No background polling");
  phase = "stale";
  await page.evaluate(() => {
    window.qaVisibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.getByText("Kuryer joylashuvi yangilanmoqda", { exact: true }).waitFor();
  await page.locator('time[datetime="' + freshAt + '"]').waitFor();
  if (pilot) {
    await map.waitFor();
    await map.locator(".mz-tracking-destination").waitFor();
    assert.equal(await map.locator(".mz-tracking-courier, .mz-tracking-road").count(), 0);
    assert.equal(await page.getByText("Taxminan 4 daqiqa", { exact: true }).count(), 0);
  } else assert.equal(await map.count(), 0);
  phase = "denied";
  await (pilot ? page.getByRole("dialog",{name:"Kuryerni kuzatish"}).getByRole("button",{name:"Qayta tekshirish"}) : refresh).click();
  await page.getByText(/Joylashuvni hozir tekshirib/).waitFor();
  assert.equal(await page.locator('time[datetime="' + freshAt + '"]').count(), 0);
  assert.equal(await map.count(), 0);
  await page.evaluate(() => {
    window.qaOnline = false;
    window.dispatchEvent(new Event("offline"));
  });
  await page.getByText("Joylashuvni hozir tekshirib bo‘lmadi.", { exact: true }).waitFor();
  const offline = { list: counts.list, tracking: counts.tracking };
  await page.clock.fastForward(60_000);
  assert.deepEqual({ list: counts.list, tracking: counts.tracking }, offline, "No offline polling");
  orderStatus = "COMPLETED";
  phase = "ended";
  await page.evaluate(() => {
    window.qaOnline = true;
    window.dispatchEvent(new Event("online"));
  });
  await page.getByText("Faol buyurtma yo‘q", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Tarix", exact: true }).click();
  await page.getByText("Yetkazildi", { exact: true }).waitFor();
  assert.equal(await map.count(), 0);
  counts.geolocation = await page.evaluate(() => window.qaGeo ?? 0);
  assert.equal(counts.geolocation, 0, "Tracking an order never requests the customer's GPS");
  await context.close();
  console.log("Scoped tracking lifecycle: waiting/invalid/fresh/stale, hidden/offline, no geolocation grant, and handoff passed.", counts);
} finally {
  await browser.close();
}
