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
const photo = new URL("/qa-product.svg", base).href;
const extra = (id, name, price, maxSelect, minSelect = 0) => ({
  isRequired: minSelect > 0, minSelect, maxSelect,
  modifier: { id, name, price },
});
const modifiers = [
  extra("sauce", "Sarimsoqli sous", "2000", 3, 1),
  { ...extra("pickles", "Bodring va maxsus yangi sabzavotlar", "125000", 4), modifier: { id: "pickles", name: "Bodring va maxsus yangi sabzavotlar", price: "125000", imageUrl: "/addons/cheese-sauce.webp" } },
  extra("spice", "Achchiq", "0", 1),
  extra("cheese", "Pishloq", "3000", 1),
];
const fixtures = [simple, long, modified, "Sandwich"].map((name, n) => ({
  id: `p${n}`, categoryId: "qa-category", name, imageUrl: photo, sellingPrice: "24000", variants: [], modifiers: name === modified ? modifiers : [],
}));

try {
  for (const [width, height] of [[320, 780], [390, 844], [960, 650], [1200, 750], [1440, 900]]) {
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
      if (url.pathname === "/qa-product.svg") return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 450 450"><path fill="#161d20" d="M0 0h450v450H0z"/><circle cx="225" cy="225" r="120" fill="#dd9524"/><path fill="#358847" d="M80 215h290v35H80z"/></svg>' });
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
      const titleText = title.firstElementChild ?? title;
      range.selectNodeContents(titleText);
      const titleBox = titleText.getBoundingClientRect();
      const textRows = new Set([...range.getClientRects()].filter((rect) => rect.top + rect.height / 2 < titleBox.bottom).map((rect) => Math.round(rect.y))).size;
      const bounds = (node) => {
        const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
        return { x, y, width, height, right, bottom, centerY: y + height / 2 };
      };
      const imageEl = el.querySelector("img");
      const price = bounds(el.querySelector("p"));
      const titleBounds = bounds(title);
      const stepper = bounds(el.parentElement.querySelector("[data-pos-increase]").parentElement);
      return {
        cardHeight: box.height, cardWidth: box.width, fontSize: font.fontSize, fontWeight: font.fontWeight,
        textRows, plusY: plus.y, plusHeight: plus.height, plusWidth: plus.width, plusX: plus.x, image: bounds(imageEl),
        fit: getComputedStyle(imageEl).objectFit, card: bounds(el), price, title: titleBounds, stepper,
        titleColor: font.color, titleBackground: font.backgroundColor, blur: font.backdropFilter,
      };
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
      assert.equal(shortMetrics.plusY - shortMetrics.card.y, longMetrics.plusY - longMetrics.card.y);
      assert.equal(shortMetrics.fontSize, "13px");
      assert.equal(shortMetrics.fontWeight, "800");
      assert.ok(shortMetrics.plusHeight >= 44 && shortMetrics.plusWidth >= 44);
      assert.equal(longMetrics.textRows, 2, "long title uses two visible lines");
      for (const entry of [shortMetrics, longMetrics]) {
        assert.equal(entry.fit, "cover");
        assert.ok(Math.abs(entry.cardHeight - entry.image.height) <= 2.1, "image covers card vertically");
        assert.ok(Math.abs(entry.cardWidth - entry.image.width) <= 2.1, "image covers card horizontally");
        assert.ok(Math.abs(entry.title.centerY - entry.stepper.centerY) <= 1.1, "title beside stepper");
        assert.ok(entry.title.right < entry.stepper.x, "title and stepper do not overlap");
        assert.ok(entry.price.bottom < entry.title.y, "price is independently legible");
        assert.equal(entry.titleColor, "rgb(19, 42, 34)");
        assert.equal(entry.titleBackground, "rgba(255, 255, 255, 0.92)");
        assert.ok(["none", "blur(2px)"].includes(entry.blur));
      }
      assert.equal(shortMetrics.cardHeight, width >= 1300 && height >= 800 ? 124 : 108,
        "product photos use the compact card height without reducing type or touch targets");
      assert.ok(modalWidth >= (width < 700 ? width - 40 : 750));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

      const counted = modal.getByRole("group", { name: "Miqdori belgilanadi" });
      const switches = modal.getByRole("group", { name: "Bir martalik tanlov" });
      const [left, right] = await Promise.all([
        counted.getByRole("button", { name: /Sarimsoqli sousni kamaytirish/ }).boundingBox(),
        counted.getByRole("button", { name: /Bodring va maxsus yangi sabzavotlarni kamaytirish/ }).boundingBox(),
      ]);
      if (width < 700) assert.ok(right.y > left.y, "narrow options should stack");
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
      await page.getByText(/29.000/).first().waitFor({ state: width < 768 ? "attached" : "visible" });
      const active = await metrics(simple);
      assert.equal(active.cardHeight, shortMetrics.cardHeight, "adding keeps card height stable");
      assert.equal(active.plusX, shortMetrics.plusX, "adding keeps + horizontal position stable");
      assert.equal(active.plusY - active.card.y, shortMetrics.plusY - shortMetrics.card.y, "adding keeps + vertical position stable");
      assert.ok(active.title.right < active.stepper.x, "title does not collide with added minus");
      await page.getByRole("button", { name: /Burger: savatdan bittani ayirish/ }).click();
      await page.getByRole("button", { name: /Burger: savatdan bittani ayirish/ }).waitFor({ state: "hidden" });
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
