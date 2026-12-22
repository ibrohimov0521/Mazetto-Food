/* global window */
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
  await dialog.getByRole("button", { name: "Yetkazib berish" }).click();
  const mapTrigger=dialog.getByRole("button",{name:"Xaritada manzilni belgilash"});
  await mapTrigger.waitFor();
  assert.equal((await mapTrigger.innerText()).trim(),"Xaritada belgilash");
  assert.equal(await web.locator(".leaflet-container").count(),0);
  assert.ok((await mapTrigger.boundingBox()).height<=52);
  await mapTrigger.click();
  const full=web.locator("dialog[data-address-map][open]");
  await full.waitFor();
  assert.equal(await full.evaluate((node)=>node.getBoundingClientRect().width),390);
  assert.equal(await full.locator("[data-address-sheet] input").count()>0,true);
  await full.getByRole("button",{name:"Orqaga",exact:true}).click();
  await full.waitFor({state:"detached"});
  assert.equal(await web.locator(".leaflet-container").count(),0);
  await dialog.getByRole("button", { name: "Olib ketish" }).click();
  const acceptBranch = dialog.getByRole("button", { name: "Shu filialdan olaman" });
  await acceptBranch.waitFor();
  await dialog.getByText("Mazetto Food", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("radio").count(), 0);
  assert.equal(await acceptBranch.isEnabled(), true);
  await acceptBranch.click();
  await dialog.waitFor({ state: "detached" });
  const dock = web.getByRole("region").filter({ has: web.getByRole("button", { name: /^Buyurtma berish · / }) });
  assert.equal(await dock.evaluate((element) => window.getComputedStyle(element).position), "fixed");
  assert.equal(await dock.getByRole("button", { name: /^Buyurtma berish · / }).evaluate((button) => button.getBoundingClientRect().height >= 48), true);
  console.log("Web fulfillment preview: one branch, no picker, floating confirmation");
  await web.close();
} finally {
  await browser.close();
}
