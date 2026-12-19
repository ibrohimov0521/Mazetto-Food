import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";

const base = new URL(process.env.QA_WEB ?? "http://127.0.0.1:39893");
assert.equal(base.hostname, "127.0.0.1", "Use an isolated loopback preview.");
const apiPort = Number(process.env.QA_HOME_API_PORT ?? "39892");
const category = { id: "fixture-category", code: "LAVASH", name: "QA category" };
const products = [
  ["public-pick", "QA public menu", "19000"],
  ["favorite", "QA live favourite", "21000"],
  ["previous-b", "QA previous B", "22000"],
  ["previous-a", "QA previous A", "24000"],
  ["previous-c", "QA previous C", "27000"],
  ["beyond-cap", "QA beyond cap", "88000"],
  ["browser-only", "QA browser-only favourite", "99000"],
].map(([id, name, sellingPrice], index) => ({
  id, name, sellingPrice, category, categoryId: category.id, variants: [], modifiers: [], isRecommended: index === 0,
}));
const ids = ["unavailable-from-menu", "favorite", "favorite", "previous-b", "previous-a", "previous-c", "beyond-cap"];
const fixture = createServer((req, res) => {
  if (req.method !== "GET") { res.writeHead(405); res.end(); return; }
  const url = new URL(req.url, base);
  const data = url.pathname.endsWith("/customer/home") ? { heroSlides: [], promotions: [] }
    : url.pathname.endsWith("/menu/categories") ? [category]
      : url.pathname.endsWith("/menu/products") ? products : [];
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ success: true, data }));
});
await new Promise((resolve) => fixture.listen(apiPort, "127.0.0.1", resolve));
const browser = await chromium.launch();

try {
  for (const width of [320, 390, 430, 768, 1440]) {
    for (const locale of ["uz", "ru"]) {
      for (const signedIn of [false, true]) {
        const context = await browser.newContext({ viewport: { width, height: 850 }, colorScheme: locale === "ru" ? "dark" : "light", reducedMotion: "reduce", serviceWorkers: "block" });
        let repeat = 0;
        let dashboard = 0;
        const unexpectedWrites = [];
        const expectedToken = "fixture-" + width + "-" + locale;
        await context.addInitScript(() => {
          localStorage.setItem("mazetto.customer.splash.seen", "1");
          localStorage.setItem("mazetto.customer.favorites", JSON.stringify(["browser-only"]));
        });
        await context.route("**/*", (route) => {
          const req = route.request();
          const url = new URL(req.url());
          if (url.origin !== base.origin) return route.abort();
          if (!url.pathname.startsWith("/api/")) return route.continue();
          if (url.pathname.endsWith("/customer/auth/refresh")) {
            return signedIn ? route.fulfill({ json: { success: true, data: {
              customer: { id: "fixture-account", name: "QA", phone: "+998901000001" },
              tokens: { accessToken: expectedToken, tokenType: "Bearer" },
            } } }) : route.fulfill({ status: 401, json: { success: false } });
          }
          if (req.method() !== "GET") { unexpectedWrites.push(url.pathname); return route.abort(); }
          if (url.pathname.endsWith("/customer/me/repeat-picks")) {
            repeat++;
            assert.equal(signedIn, true);
            assert.equal(req.headers().authorization, "Bearer " + expectedToken);
            return route.fulfill({ json: { success: true, data: { productIds: ids } } });
          }
          if (url.pathname.endsWith("/customer/me/dashboard")) dashboard++;
          return route.continue();
        });
        const page = await context.newPage();
        const prefix = locale === "ru" ? "/ru" : process.env.QA_UZ_PREFIX ?? "";
        try {
          const auth = page.waitForResponse((res) => res.url().endsWith("/customer/auth/refresh"));
          await page.goto(new URL(prefix + "/", base).href);
          await auth;
          await page.getByText("QA public menu", { exact: true }).first().waitFor();
          const area = page.locator("[data-home-account-picks]");
          if (signedIn) await area.waitFor();
          else assert.equal(await area.count(), 0);
          assert.equal(repeat, 0);
          assert.equal(dashboard, 0);
          if (signedIn) {
            const show = area.getByRole("button", { name: locale === "ru" ? "Показать" : "Ko‘rsatish" });
            assert.equal(await show.getAttribute("aria-expanded"), "false");
            assert.equal(await area.locator("[data-account-pick-list]").count(), 0);
            await show.focus();
            await page.keyboard.press("Enter");
            const picks = area.locator("[data-account-pick-list] li");
            await picks.last().waitFor();
            assert.equal(await picks.count(), 4);
            assert.equal(repeat, 1);
            assert.equal(dashboard, 0);
            assert.deepEqual(await picks.locator("strong").allTextContents(), ["QA live favourite", "QA previous B", "QA previous A", "QA previous C"]);
            assert.match(await picks.first().textContent(), locale === "ru" ? /21\s000\sсум/ : /21\s000\sso‘m/);
            assert.match(await picks.first().getByRole("link").getAttribute("href"), /\/product\/favorite$/);
            const hide = area.getByRole("button", { name: locale === "ru" ? "Скрыть" : "Yashirish" });
            assert.equal(await hide.getAttribute("aria-expanded"), "true");
            assert.ok((await hide.boundingBox()).height >= 44);
            await hide.press("Enter");
            await picks.first().waitFor({ state: "hidden" });
          }
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
          assert.deepEqual(unexpectedWrites, []);
          console.log(width + " " + locale + " " + (signedIn ? "signed-in" : "guest") + ": disclosure and network scope passed");
        } finally { await context.close(); }
      }
    }
  }
} finally {
  await browser.close();
  await new Promise((resolve) => fixture.close(resolve));
}
