import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3307").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("Run this synthetic test only against the local customer build.");
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const requests = [];
  const restarts = [];
  await page.route("https://telegram.org/js/telegram-web-app.js?65", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: 'window.Telegram={WebApp:{initData:"fixture-only",ready(){},expand(){}}};',
    }),
  );
  await page.route("**/api/v1/telegram/mini-app/**", (route) => {
    const req = route.request();
    requests.push({ url: req.url(), method: req.method(), body: req.postDataJSON() });
    if (new URL(req.url()).origin !== origin) return route.abort();
    if (requests.length === 1) {
      restarts.push(req.url());
      return route.abort();
    }
    return route.fulfill({
      json: { success: true, data: {
        linked: false, cart: null, botLink: null, products: [{
          id: "test-lavash", revision: "fixture", name: "Sinov Lavash", price: 15000,
          imageUrl: null, category: { id: "food", name: "Taomlar" }, variants: [],
          modifiers: [
            { id: "without-cucumber", name: "Bodiringsiz", price: 0, min: 0, max: 1 },
            { id: "meat", name: "Go‘sht", price: 25000, min: 0, max: 3 },
          ],
        }],
      } },
    });
  });
  await page.goto(origin + "/telegram");
  await page.getByRole("button", { name: "Qayta urinish" }).click();
  await page.getByText("Sinov Lavash", { exact: true }).waitFor();
  assert.equal(restarts.length, 1);
  assert.deepEqual(requests, Array.from({ length: 2 }, () => ({
    url: origin + "/api/v1/telegram/mini-app/menu",
    method: "POST",
    body: { initData: "fixture-only" },
  })));
  await page.getByText("Sinov Lavash", { exact: true }).click();
  const checkbox = page.getByRole("checkbox", { name: /Bodiringsiz/ });
  assert.equal(await checkbox.isChecked(), false);
  await checkbox.check();
  await checkbox.uncheck();
  assert.equal(await page.getByRole("button", { name: /Bodiringsiz/ }).count(), 0);
  const increment = page.getByRole("button", { name: "Go‘sht oshirish" });
  await increment.click();
  await increment.click();
  await page.getByRole("button", { name: /Savatga.*65.000/ }).waitFor();
  console.log("Telegram mobile menu recovered; single-choice and multi-quantity add-ons use distinct controls.");
} finally {
  await browser.close();
}
