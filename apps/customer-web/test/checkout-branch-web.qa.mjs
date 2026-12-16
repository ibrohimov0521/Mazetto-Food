/* global document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

// Use the same PORT for Next's development locale proxy and this loopback URL.
const origin = new URL(process.argv[2] ?? "http://localhost:3307").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("Run this fixture only against the local customer app.");
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  const web = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await web.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await web.goto(origin + "/checkout/preview");
  await web.getByRole("button", { name: /savatga qo.shi/i }).click();
  const dialog = web.getByRole("dialog");
  await dialog.getByRole("button", { name: "Olib ketish" }).click();
  const acceptBranch = dialog.getByRole("button", { name: "Shu filialdan olaman" });
  await acceptBranch.waitFor();
  await dialog.getByText("Mazetto Food", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("radio").count(), 0);
  assert.equal(await acceptBranch.isEnabled(), true);
  await acceptBranch.click();
  await dialog.waitFor({ state: "detached" });
  const dock = web.getByRole("region").filter({ has: web.getByRole("button", { name: "Tasdiqlash" }) });
  assert.equal(await dock.evaluate((element) => window.getComputedStyle(element).position), "fixed");
  assert.equal(await dock.getByRole("button", { name: "Tasdiqlash" }).evaluate((button) => button.getBoundingClientRect().height >= 44), true);
  console.log("Web fulfillment preview: one branch, no picker, floating confirmation");
  await web.getByRole("button", { name: /savatga qo.shi/i }).click();
  await dialog.getByRole("button", { name: "Yetkazib berish" }).click();
  const confirmAddress = dialog.getByRole("button", { name: "Manzilni tasdiqlash" });
  await confirmAddress.click();
  const pointError = dialog.locator("#delivery-point-error");
  await pointError.waitFor();
  await web.waitForFunction(() => {
    const error = document.querySelector("#delivery-point-error");
    if (!error) return false;
    const rect = error.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight;
  });
  assert.equal(await dialog.getByText(/Eng uzoq masofa|1 km gacha: bepul/).count(), 0);
  const surface = dialog.locator(".mf-map-canvas");
  await surface.locator(".leaflet-overlay-pane svg path").first().waitFor();
  await surface.click({ position: { x: 115, y: 110 } });
  await dialog.getByRole("textbox", { name: /ko.cha yoki mahalla/i }).fill("Sinov ko‘chasi");
  await dialog.getByRole("textbox", { name: /uy.*bino/i }).fill("12");
  await confirmAddress.click();
  await dialog.waitFor({ state: "detached" });
  await web.getByText("Bepul", { exact: true }).waitFor();
  console.log("Web delivery: invalid address scroll, hidden tariff legend, free zone quote");
  await web.close();
} finally {
  await browser.close();
}
