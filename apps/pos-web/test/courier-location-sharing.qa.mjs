/* global document, innerWidth, navigator, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.POS_WEB_URL ?? "http://127.0.0.1:3001";
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname), "Use a local fixture server");
const chromiumPath = process.env.MAZETTO_QA_CHROMIUM_PATH;
const browser = await chromium.launch({
  headless: true,
  ...(chromiumPath ? { executablePath: chromiumPath, args: ["--no-sandbox", "--no-zygote", "--single-process"] } : {}),
});
const reply = (route, data) => route.fulfill({
  status: 200, contentType: "application/json",
  body: JSON.stringify({ success: true, data }),
});
const visibleOrder = (id, servedById, status) => ({
  id,
  status,
  createdAt: "2026-12-06T14:30:00Z",
  deliveryAddress: "Sinov manzili 1",
  order: { orderNumber: id, servedById, status, total: "10000", outstandingAmount: "0", items: [] },
});
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, userAgent: "Mozilla/5.0 MazettoStaffAndroid/0.1.0" });
  const operations = [];
  let departures = 0;
  await page.addInitScript(() => {
    window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: { id: "courier-test", employeeId: "employee-test", branchId: "qa-branch", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW", "COURIER_DELIVERY_UPDATE"] },
      tokens: { accessToken: "test", refreshToken: "test", tokenType: "Bearer" },
    }));
    const permission = new EventTarget();
    permission.state = "granted";
    Object.defineProperty(navigator, "permissions", { value: { query: async () => permission } });
    window.qaGps = {
      watches: 0,
      clears: 0,
      accurate: false,
      revoke() {
        permission.state = "denied";
        permission.dispatchEvent(new Event("change"));
      },
    };
    const geolocation = {
      watchPosition(ok) {
        window.qaGps.watches++;
        setTimeout(() => {
          ok({ timestamp: Date.now(), coords: { latitude: 41.31, longitude: 69.25, accuracy: 12 } });
        }, 0);
        return window.qaGps.watches;
      },
      clearWatch() { window.qaGps.clears++; },
      getCurrentPosition(ok, error) {
        if (permission.state === "denied") return error({ code: 1 });
        ok({ timestamp: Date.now(), coords: { latitude: 41.31, longitude: 69.25, accuracy: window.qaGps.accurate ? 12 : 500 } });
      },
    };
    Object.defineProperty(navigator, "geolocation", { value: geolocation });
  });
  await page.route("**/api/v1/courier/orders?*", (route) => reply(route, [
    visibleOrder("ours", "employee-test", "SERVED"),
    visibleOrder("other", "employee-other", "SERVED"),
    visibleOrder("ready", "employee-test", "READY"),
  ]));
  await page.route("**/api/v1/courier/orders/ready/status", (route) => {
    assert.equal(route.request().method(), "PATCH");
    assert.equal(route.request().postDataJSON().status, "SERVED");
    departures++;
    return reply(route, {});
  });
  await page.route("**/api/v1/courier/tracking/eligible", (route) => reply(route, { orderIds: ["ours"] }));
  await page.route("**/api/v1/cash-register/courier-shift", (route) => reply(route, null));
  await page.route("**/api/v1/courier/orders/ours/location", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return reply(route, {
      status: "active", location: { latitude: 41.31, longitude: 69.25, updatedAt: new Date().toISOString() },
      destination: { latitude: 41.30, longitude: 69.24 },
      route: { geometry: [[41.31,69.25],[41.306,69.244],[41.30,69.24]], durationSeconds: 540, distanceMeters: 1500 },
    });
    operations.push({ method: request.method(), body: request.postDataJSON(), tracking: request.headers()["x-tracking-session"] });
    if (request.method() === "POST") return reply(route, { sessionId: "qa-tracking" });
    if (request.method() === "PATCH") return reply(route, { updatedAt: new Date().toISOString() });
    return reply(route, { stopped: true });
  });

  await page.goto(`${base}/courier`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "#ours" }).waitFor();
  await page.getByText("GPS faol", { exact: true }).waitFor();
  await page.getByText("Taxminan 9 daqiqa", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.deepEqual(operations.slice(0, 2), [
    { method: "POST", body: null, tracking: undefined },
    { method: "PATCH", body: { sessionId: "qa-tracking", latitude: 41.31, longitude: 69.25, accuracyMeters: 12 }, tracking: undefined },
  ]);
  await page.getByRole("button", { name: "Xaritani to‘liq ekranda ochish" }).click();
  const mapStage = page.getByRole("dialog", { name: "Yetkazish marshruti" });
  await mapStage.locator(".mz-tracking-road").waitFor();
  const detailIcon = mapStage.getByRole("button", { name: "Buyurtma tafsilotiga o‘tish" });
  assert.equal(await detailIcon.innerText(), "");
  assert.ok((await detailIcon.boundingBox()).width >= 44);
  await mapStage.getByRole("button", { name: "Topshirish", exact: true }).click();
  await mapStage.waitFor({ state: "detached" });
  const deliveryDialog = page.getByRole("dialog");
  await deliveryDialog.waitFor();
  await page.keyboard.press("Escape");
  await deliveryDialog.waitFor({ state: "detached" });
  const ready = page.locator("#delivery-ready");
  const depart = ready.getByRole("button", { name: "Yo'lga chiqish" });
  await depart.click();
  await page.getByRole("button", { name: "Tasdiqlash", exact: true }).click();
  await page.getByRole("dialog").getByText(/Aniq GPS signali olinmadi/).waitFor();
  assert.equal(departures, 0, "An Android courier cannot depart with a coarse location");
  await page.evaluate(() => { window.qaGps.accurate = true; });
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/ready/status") && response.ok()),
    page.getByRole("button", { name: "Tasdiqlash", exact: true }).click(),
  ]);
  assert.equal(departures, 1);
  const summary = page.getByText("GPS tafsilotlari", { exact: true });
  const explanation = page.getByText(/faqat sizga biriktirilgan yo‘ldagi buyurtmalar/);
  assert.equal(await explanation.isVisible(), false);
  await summary.click();
  await explanation.waitFor();
  await page.getByText(/Oxirgi yangilanish:/).waitFor();
  await summary.click();
  const cleanup = page.waitForRequest((request) =>
    request.method() === "DELETE" && request.url().endsWith("/courier/orders/ours/location"),
  );
  await page.evaluate(() => window.qaGps.revoke());
  await cleanup;
  await page.getByText("GPS ruxsati yo‘q", { exact: true }).waitFor();
  assert.deepEqual(operations[2], { method: "DELETE", body: null, tracking: "qa-tracking" });
  assert.equal(await page.evaluate(() => window.qaGps.clears), 1);
  await summary.click();
  await page.getByText(/Telefon yoki brauzer sozlamasida joylashuvga ruxsat bering/).waitFor();
  assert.equal(operations.length, 3, "permission revocation must stop network tracking");
  console.log("Courier GPS browser interaction passed at 320 CSS px with fake locations.");
} finally {
  await browser.close();
}
