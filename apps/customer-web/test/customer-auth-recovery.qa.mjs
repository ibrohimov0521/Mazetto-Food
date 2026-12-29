/* global localStorage, document, getComputedStyle */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.CUSTOMER_WEB_QA_URL ?? "http://127.0.0.1:3946").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const [width, locale, route] of [[320, "uz", "/checkout"], [390, "ru", "/ru/profile"]]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 750 }, hasTouch: true, isMobile: true, serviceWorkers: "block",
    });
    await ctx.addInitScript(() => localStorage.setItem("mazetto.customer.splash.seen", "1"));
    await ctx.routeWebSocket("**/*", (socket) => socket.close());
    let sends = 0, verifies = 0, refreshes = 0;
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
    const errors = [];
    await ctx.route("**/*", async (r) => {
      const req = r.request();
      const url = new URL(req.url());
      if (url.pathname === "/api/v1/customer/auth/request-code") {
        assert.equal(url.origin, origin);
        assert.equal(req.method(), "POST");
        sends++;
        if (sends === 1) return r.abort("connectionfailed");
        const status = ["", "", "SENT", "TELEGRAM_LINK_REQUIRED", "PENDING_INTEGRATION"][sends];
        return r.fulfill({ json: { success: true, data: {
          challenge: { expiresAt: new Date(Date.now() + 180000).toISOString() },
          delivery: { status, botUrl: status === "TELEGRAM_LINK_REQUIRED" ? "https://t.me/fixture" : undefined },
        } } });
      }
      if (url.pathname === "/api/v1/customer/auth/verify-code") {
        verifies++;
        assert.equal(req.postDataJSON().code.length, 6);
        return r.fulfill({ status: 401, json: { success: false, error: { message: "Invalid or expired verification code" } } });
      }
      if (url.pathname === "/api/v1/customer/auth/refresh") {
        refreshes++;
        if (locale === "ru") await refreshGate;
        return r.fulfill({ status: 401, json: { success: false } });
      }
      if (url.origin !== origin || req.method() !== "GET") return r.abort();
      if (url.pathname.startsWith("/api/v1/")) return r.fulfill({ json: { success: true, data: [] } });
      return r.continue();
    });
    const page = await ctx.newPage();
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(8000);
    await page.goto(origin + route + "?auth=1#form");
    const phone = page.locator('input[type="tel"]');
    const form = page.locator("form").filter({ has: phone });
    const submit = form.locator('[type="submit"]');
    const input = form.locator('[autocomplete="one-time-code"]');
    const switcher = page.locator(".mf-locale-switch:visible").first();
    assert.equal(await switcher.getAttribute("data-locale"), locale);
    for (const button of await switcher.getByRole("button").all()) {
      const box = await button.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44);
    }
    await phone.fill("990000001");
    if (locale === "ru") {
      // Typing is available before session refresh, but neither a click nor
      // a synthetic form submission may dispatch a Telegram OTP early.
      assert.equal(await submit.isDisabled(), true);
      await form.evaluate((el) => el.requestSubmit());
      assert.equal(sends, 0);
      releaseRefresh();
      await form.getByRole("button", { name: "Получить код", exact: true }).waitFor();
      assert.equal(await phone.inputValue(), "(99) 000-00-01");
      assert.equal(refreshes, 1);
    }
    await submit.click();
    const recover = form.getByRole("button", { name: locale === "uz" ? /Kod keldimi/ : /Код уже пришёл/ });
    await recover.click();
    await input.waitFor();
    assert.equal(sends, 1);
    assert.equal(await input.evaluate((el) => document.activeElement === el), true);
    await input.fill("123");
    assert.equal(await submit.isDisabled(), true);
    await input.fill("123456");
    await submit.click();
    await form.locator('[role="status"]').waitFor();
    assert.equal(verifies, 1);
    assert.equal(sends, 1);
    await phone.fill("990000002");
    assert.equal(await input.count(), 0);
    assert.equal(await recover.count(), 0);
    await form.evaluate((el) => { el.requestSubmit(); el.requestSubmit(); });
    await input.waitFor();
    assert.equal(sends, 2);
    const resend = form.getByRole("button", { name: locale === "uz" ? /Qayta yuborish \(/ : /Отправить код повторно \(/ });
    assert.equal(await resend.isDisabled(), true);
    assert.equal(await input.inputValue(), "");
    await phone.fill("990000003");
    await submit.click();
    await form.locator("a[href^='https://t.me/']").waitFor();
    await phone.fill("990000004");
    await submit.click();
    await form.locator('[role="status"]').waitFor();
    assert.equal(await input.count(), 0);
    assert.equal(sends, 4);
    const next = locale === "uz" ? "ru" : "uz";
    const nextPath = next === "ru" ? "/ru/checkout" : "/profile";
    await switcher.locator('[lang="' + next + '"]').click();
    await page.waitForURL(origin + nextPath + "?auth=1#form");
    const selected = switcher.locator('[lang="' + next + '"][aria-pressed="true"]');
    await selected.waitFor();
    await page.locator("[data-eclipse-theme]:visible").first().click();
    await page.locator('html[data-maze-theme="dark"]').waitFor();
    assert.equal(await switcher.evaluate((node) => {
      const size = node.getBoundingClientRect();
      return Number.parseFloat(getComputedStyle(node).borderTopLeftRadius) >= Math.min(size.width, size.height) / 2 - 0.5;
    }), true);
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    console.log("Auth recovery, double submit, delivery states, language controls OK", route, width);
    await ctx.close();
  }
} finally {
  await browser.close();
}
