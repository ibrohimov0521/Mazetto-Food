import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3194");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const baseline = process.env.QA_GRID_BASELINE === "1";
const capture = process.env.QA_GRID_SCREENSHOTS;
if (capture) await mkdir(capture, { recursive: true });
const browser = await chromium.launch(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {});
const simple = "Burger";
const long = "Mazetto oilaviy maxsus katta tovuqli lavash";
const modified = "Lavash";
const extra = (id, name, price, maxSelect, minSelect = 0) => ({
  isRequired: minSelect > 0, minSelect, maxSelect,
  modifier: { id, name, price },
});
const modifiers = [
  extra("sauce", "Sarimsoqli sous", "2000", 3, 1),
  extra("pickles", "Bodring", "1000", 4),
  extra("spice", "Achchiq", "0", 1),
  extra("cheese", "Pishloq", "3000", 1),
];
const fixtures = [simple, long, modified, "Sandwich"].map((name, n) => ({
  id: `p${n}`, categoryId: "qa-category", name, sellingPrice: "24000", variants: [], modifiers: name === modified ? modifiers : [],
}));

try {
  for (const [width, height] of [[390, 844], [1200, 750], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      globalThis.localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa", branchId: "qa-branch", employeeId: "qa-employee", roles: ["CASHIER"], permissions: ["*"] },
        tokens: { accessToken: "qa", tokenType: "Bearer" },
      }));
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/v1/")) return route.continue();
      let data = [];
      if (url.pathname.endsWith("/cash-register/shift")) data = { id: "qa-shift", status: "OPEN", shiftNumber: 1 };
      if (url.pathname.endsWith("/pos/catalog")) data = {
        branchId: "qa-branch", categories: [{ id: "qa-category", name: "Lavashlar" }], products: fixtures,
        paymentMethods: [{ code: "CASH", name: "Cash", active: true }], tables: [],
      };
      if (url.pathname.endsWith("/devices/heartbeat")) data = { accepted: true };
      assert.ok(request.method() === "GET" || url.pathname.endsWith("/devices/heartbeat"), `No production writes: ${request.method()} ${url.pathname}`);
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto(new URL("/pos", base).href, { waitUntil: "domcontentloaded" });
    const card = (name) => page.getByRole("button", { name: new RegExp(`^${name},`) });
    const metrics = (name) => card(name).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const title = el.querySelector("h3");
      const font = getComputedStyle(title);
      const plus = el.parentElement.querySelector("[data-pos-increase]").getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(title);
      const titleBox = title.getBoundingClientRect();
      const textRows = new Set([...range.getClientRects()].filter((rect) => rect.top + rect.height / 2 < titleBox.bottom).map((rect) => Math.round(rect.y))).size;
      return { cardHeight: box.height, cardWidth: box.width, fontSize: font.fontSize, fontWeight: font.fontWeight, textRows, plusY: plus.y, plusHeight: plus.height };
    });
    await card(simple).waitFor({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const shortMetrics = await metrics(simple);
    const longMetrics = await metrics(long);
    const phase = baseline ? "before" : "after";
    if (capture) await page.screenshot({ path: join(capture, `pos-grid-${phase}-${width}.png`) });
    await card(modified).click();
    const modal = page.getByRole("dialog", { name: modified });
    await modal.waitFor();
    const modalWidth = (await modal.boundingBox()).width;
    if (capture) await page.screenshot({ path: join(capture, `pos-addons-${phase}-${width}.png`) });
    console.log(JSON.stringify({ width, height, baseline, shortMetrics, longMetrics, modalWidth }));
    if (!baseline) {
      assert.equal(shortMetrics.cardHeight, longMetrics.cardHeight);
      assert.equal(shortMetrics.plusY, longMetrics.plusY);
      assert.equal(shortMetrics.fontSize, "13px");
      assert.equal(shortMetrics.fontWeight, "800");
      assert.ok(shortMetrics.plusHeight >= 44);
      assert.equal(longMetrics.textRows, 2, "long title uses two visible lines");
      if (width === 1200) {
        const baselineMean = (203.09375 + 219.34375) / 2;
        const reduction = 1 - shortMetrics.cardHeight / baselineMean;
        assert.ok(reduction >= 0.32 && reduction <= 0.38, `expected about 35% reduction, got ${reduction * 100}%`);
      }
      assert.ok(modalWidth >= (width === 390 ? 350 : 750));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

      const counted = modal.getByRole("group", { name: "Miqdori belgilanadi" });
      const switches = modal.getByRole("group", { name: "Bir martalik tanlov" });
      const [left, right] = await Promise.all([
        counted.getByRole("button", { name: /Sarimsoqli sousni kamaytirish/ }).boundingBox(),
        counted.getByRole("button", { name: /Bodringni kamaytirish/ }).boundingBox(),
      ]);
      if (width === 390) assert.ok(right.y > left.y, "narrow options should stack");
      else {
        assert.equal(right.y, left.y);
        assert.ok(right.x > left.x, "wide options use two columns");
      }
      const down = counted.getByRole("button", { name: /Sarimsoqli sousni kamaytirish/ });
      const up = counted.getByRole("button", { name: /Sarimsoqli sousni ko.paytirish/ });
      assert.equal(await down.isDisabled(), true, "required minimum selected");
      await up.click();
      await up.click();
      assert.equal(await up.isDisabled(), true, "maximum blocks further increments");
      await down.click();
      await down.click();
      assert.equal(await down.isDisabled(), true);
      await switches.getByRole("checkbox", { name: /Pishloq/ }).check();
      await modal.getByRole("button", { name: /Qo.shish/ }).click();
      await modal.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: /Lavash: savatdan bittani ayirish/ }).waitFor();
      await card(simple).click();
      await page.getByText(/29.000/).first().waitFor({ state: width === 390 ? "attached" : "visible" });
      await page.getByRole("button", { name: /Burger: savatdan bittani ayirish/ }).click();
      await page.getByRole("button", { name: /Burger: savatdan bittani ayirish/ }).waitFor({ state: "hidden" });
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
