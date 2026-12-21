import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.QA_BASE ?? "http://127.0.0.1:4054");
assert(["127.0.0.1", "localhost", "::1"].includes(base.hostname), "Isolated preview only");
const browser = await chromium.launch();
try {
  for (const [width, locale, colorScheme, reducedMotion] of [
    [320, "ru", "dark", "reduce"],
    [390, "uz", "light", "no-preference"],
    [430, "ru", "light", "no-preference"],
    [390, "uz", "dark", "no-preference"],
    [1440, "uz", "light", "no-preference"],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, reducedMotion });
    await context.route("**/*", (route) => {
      const request = route.request();
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/customer/auth/refresh")) {
        return route.fulfill({ status: 401, json: { success: false }, headers: { "access-control-allow-origin": base.origin, "access-control-allow-credentials": "true" } });
      }
      return ["GET", "HEAD", "OPTIONS"].includes(request.method()) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const path = process.env.QA_PREFIX_ALL_LOCALES || locale === "ru" ? "/" + locale : "";
    const nav = page.locator(".mf-sliding-nav");
    await page.goto(new URL(path + "/menu", base).href);
    if (width >= 768) {
      assert.equal(await nav.isVisible(), false);
      assert.equal(await page.locator(".mf-topbar nav").isVisible(), true);
      await context.close();
      continue;
    }
    await nav.waitFor();
    const sizes = await nav.locator("a").evaluateAll((links) => links.map((a) => {
      const r = a.getBoundingClientRect();
      return { h: r.height, w: r.width, fits: a.scrollWidth <= a.clientWidth + 1 };
    }));
    assert.equal(sizes.length, 5);
    assert(sizes.every(({ h, w, fits }) => h >= 44 && Math.abs(w - sizes[0].w) <= 1 && fits));
    const indicator = nav.locator(".mf-nav-indicator");
    await indicator.evaluate((node) => {
      globalThis.navTestIndicator = node;
      globalThis.navTestMoves = 0;
      node.addEventListener("transitionrun", (e) => {
        if (e.propertyName === "transform") globalThis.navTestMoves++;
      });
    });
    assert.equal(await nav.locator('[aria-current="page"]').getAttribute("href"), path + "/menu");
    await nav.locator('a[href$="/orders"]').click();
    await page.waitForURL("**/orders");
    await nav.locator('[aria-current="page"][href$="/orders"]').waitFor();
    assert(await indicator.evaluate((node) => node === globalThis.navTestIndicator), "One indicator persists across actual routes");
    await page.waitForFunction(() => {
      const active = globalThis.document.querySelector('.mf-sliding-nav [aria-current="page"]')?.getBoundingClientRect();
      const marker = globalThis.document.querySelector(".mf-nav-indicator")?.getBoundingClientRect();
      return !!active && !!marker && Math.abs(active.left - marker.left) < 1 && Math.abs(active.width - marker.width) < 1;
    });
    const recordedMoves = await indicator.evaluate(() => globalThis.navTestMoves);
    assert.equal(recordedMoves > 0, reducedMotion !== "reduce");
    await page.goBack();
    await nav.locator('[aria-current="page"][href$="/menu"]').waitFor();
    assert(await indicator.evaluate((node) => node === globalThis.navTestIndicator));
    assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
    if (process.env.QA_OUTPUT) await page.screenshot({ path: process.env.QA_OUTPUT + "/menu-" + width + "-" + colorScheme + ".png", animations: "disabled" });
    await page.goto(new URL(path + "/checkout", base).href);
    assert.equal(await nav.count(), 0);
    assert.deepEqual(errors, []);
    console.log([width, locale, colorScheme, reducedMotion].join(" ") + ": pass");
    await context.close();
  }
} finally {
  await browser.close();
}
