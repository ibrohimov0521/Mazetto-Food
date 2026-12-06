/* global document, innerWidth, navigator, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.POS_WEB_URL ?? "http://127.0.0.1:3001";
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
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  const operations = [];
  await page.addInitScript(() => {
    window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: { id: "courier-test", employeeId: "employee-test", branchId: "qa-branch", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW", "COURIER_DELIVERY_UPDATE"] },
      tokens: { accessToken: "test", refreshToken: "test", tokenType: "Bearer" },
    }));
    window.qaGps = { deny: false, watches: 0, clears: 0 };
    const geolocation = {
      watchPosition(ok, fail) {
        window.qaGps.watches++;
        setTimeout(() => {
          if (window.qaGps.deny) fail({ code: 1 });
          else ok({ timestamp: Date.now(), coords: { latitude: 41.31, longitude: 69.25, accuracy: 12 } });
        }, 0);
        return window.qaGps.watches;
      },
      clearWatch() { window.qaGps.clears++; },
      getCurrentPosition() {},
    };
    Object.defineProperty(navigator, "geolocation", { value: geolocation });
  });
  await page.route("**/api/v1/courier/orders?*", (route) => reply(route, [
    visibleOrder("ours", "employee-test", "SERVED"),
    visibleOrder("other", "employee-other", "SERVED"),
    visibleOrder("ready", "employee-test", "READY"),
  ]));
  await page.route("**/api/v1/cash-register/courier-shift", (route) => reply(route, null));
  await page.route("**/api/v1/courier/orders/ours/location", async (route) => {
    const request = route.request();
    operations.push({ method: request.method(), body: request.postDataJSON(), tracking: request.headers()["x-tracking-session"] });
    if (request.method() === "POST") return reply(route, { sessionId: "qa-tracking" });
    if (request.method() === "PATCH") return reply(route, { updatedAt: new Date().toISOString() });
    return reply(route, { stopped: true });
  });

  await page.goto(`${base}/courier`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "#ours" }).waitFor();
  const start = page.getByRole("button", { name: "GPS ulashish" });
  assert.equal(await start.count(), 1, "GPS must appear only for the assigned, in-transit delivery");
  assert.equal(operations.length, 0, "GPS must not start before explicit opt-in");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await start.click();
  await page.getByText("Joylashuv ulashilmoqda", { exact: true }).waitFor();
  assert.deepEqual(operations.slice(0, 2), [
    { method: "POST", body: null, tracking: undefined },
    { method: "PATCH", body: { sessionId: "qa-tracking", latitude: 41.31, longitude: 69.25, accuracyMeters: 12 }, tracking: undefined },
  ]);
  await page.getByRole("button", { name: "To‘xtatish" }).click();
  await page.getByText("Joylashuv ulashilmayapti", { exact: true }).waitFor();
  assert.deepEqual(operations[2], { method: "DELETE", body: null, tracking: "qa-tracking" });
  assert.equal(await page.evaluate(() => window.qaGps.clears), 1);

  await page.reload({ waitUntil: "domcontentloaded" });
  await start.waitFor();
  assert.equal(await page.evaluate(() => window.qaGps.watches), 0);
  await page.evaluate(() => { window.qaGps.deny = true; });
  await start.click();
  await page.getByText("GPS ruxsati berilmadi. Brauzer sozlamalarini tekshiring.").waitFor();
  assert.equal(operations.length, 3, "permission denial must not initiate network tracking");
  console.log("Courier GPS browser interaction passed at 320 CSS px with fake locations.");
} finally {
  await browser.close();
}
