import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.MAZETTO_QA_WEB_URL || "http://127.0.0.1:4056");
assert.match(base.hostname, /^(?:localhost|127\.0\.0\.1)$/);
const browser = await chromium.launch();
try {
  for (const [width, colorScheme, reducedMotion, locale] of [
    [320, "dark", "reduce", "ru"],
    [390, "light", "no-preference", "ru"],
    [430, "dark", "no-preference", "ru"],
    [1440, "light", "no-preference", "ru"],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, colorScheme, reducedMotion, hasTouch: width < 768, serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { success: true, data: [] } });
      if (route.request().method() !== "GET") return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(new URL("/ru/menu", base).href, { waitUntil: "domcontentloaded" });
    const frame = page.locator('.mz-motion-search[data-search-style="slide"]').first();
    const input = frame.getByRole("searchbox");
    const cancel = frame.locator(".mz-motion-search__cancel");
    const field = frame.locator(".mz-motion-search__field");
    await frame.waitFor();
    assert.equal(await cancel.isVisible(), false);
    const before = await field.boundingBox();
    await input.fill("Лаваш");
    assert.equal(await input.inputValue(), "Лаваш");
    await cancel.waitFor();
    await page.waitForFunction(() => globalThis.document.querySelector(".mz-motion-search__cancel-slot")?.getBoundingClientRect().width >= 44);
    const after = await field.boundingBox();
    assert(before && after && after.width < before.width - 35);
    assert.equal(before?.height, after?.height);
    assert.equal(await field.evaluate((el) => globalThis.getComputedStyle(el).outlineStyle), "solid");
    assert.equal(await field.evaluate((el) => globalThis.getComputedStyle(el).transitionDuration.split(",").every((duration) => Number.parseFloat(duration) <= .001)), reducedMotion === "reduce");
    const controls = await frame.evaluate((el) => [...el.querySelectorAll("svg,input,button")].map((node) => node.getBoundingClientRect().toJSON()));
    assert(controls[0].right <= controls[1].left && controls[1].right <= controls[2].left);
    assert.equal(await cancel.textContent(), locale === "ru" ? "Отмена" : "Bekor");
    if (process.env.SEARCH_SCREEN_OUT) await page.screenshot({ path: process.env.SEARCH_SCREEN_OUT + "/client-" + width + "-" + colorScheme + ".png" });
    await input.press("Tab");
    assert(await cancel.evaluate((el) => el === globalThis.document.activeElement));
    await cancel.press("Enter");
    await page.waitForFunction(() => globalThis.document.querySelector(".mz-motion-search input")?.value === "");
    assert.equal(await input.inputValue(), "");
    await cancel.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
    if (width === 390) {
      await page.goto(new URL("/ru", base).href, { waitUntil: "domcontentloaded" });
      const home = page.getByRole("searchbox");
      await home.fill("лавaш");
      await home.press("Enter");
      await page.waitForURL((url) => url.pathname.endsWith("/menu") && url.searchParams.get("q") === "лавaш");
    }
    console.log("SEARCH_SLIDE_PASS", width, colorScheme, reducedMotion);
    await context.close();
  }
} finally {
  await browser.close();
}
