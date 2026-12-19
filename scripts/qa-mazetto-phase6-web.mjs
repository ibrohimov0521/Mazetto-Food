import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.QA_WEB ?? "http://127.0.0.1:39886");
assert.equal(origin.hostname, "127.0.0.1", "Use an isolated loopback preview.");
const customer = { id: "fixture", name: "Fixture", phone: "+998901000001", loyaltyBalance: "0" };
const event = (id, toStatus, minute) => ({ id, toStatus, createdAt: "2026-12-22T09:0" + minute + ":00.000Z" });
const submitted = [event("new", "NEW", 0), event("legacy", "CONFIRMED", 1)];
const pickup = {
  id: "example-ready", status: "READY", type: "PICKUP", createdAt: submitted[0].createdAt,
  order: {
    id: "internal-one", orderNumber: "QA-PICKUP", status: "READY", total: "25000", items: [],
    statusHistory: [...submitted, event("prep", "PREPARING", 2), event("ready", "READY", 3)],
  },
};
const enRoute = {
  id: "example-route", status: "SERVED", type: "DELIVERY", createdAt: submitted[0].createdAt,
  order: { id: "internal-two", orderNumber: "QA-DELIVERY", status: "SERVED", total: "41000", items: [], statusHistory: [] },
};
const done = {
  ...pickup, id: "example-complete", status: "COMPLETED",
  order: { ...pickup.order, orderNumber: "QA-COMPLETE", status: "COMPLETED", statusHistory: [...pickup.order.statusHistory, event("completed", "SERVED", 4)] },
};
const last = pickup.order.statusHistory.at(-1).createdAt;
const browser = await chromium.launch();
async function fixture(width, locale) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: locale === "ru" ? "dark" : "light", reducedMotion: "reduce" });
  let orders = [pickup, enRoute];
  let trackRequests = 0;
  let refreshRequests = 0;
  let reads = 0;
  const unexpected = [];
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin.origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const path = url.pathname;
    if (path.endsWith("/customer/auth/refresh")) {
      refreshRequests++;
      return route.fulfill({ json: { success: true, data: { customer, tokens: { accessToken: "fixture-token", tokenType: "Bearer" } } } });
    }
    if (req.method() !== "GET") { unexpected.push(path); return route.abort(); }
    if (path.endsWith("/tracking")) trackRequests++;
    if (path.endsWith("/customer/me/orders")) reads++;
    const data = path.endsWith("/customer/me/dashboard")
      ? { ...customer, bonusBalance: "0", favorites: [], customerOrders: orders }
      : path.endsWith("/customer/me/orders") ? orders
        : path.endsWith("/" + pickup.id) ? pickup
          : path.endsWith("/" + enRoute.id) ? enRoute
            : path.endsWith("/" + done.id) ? done
              : path.endsWith("/tracking") ? { status: "waiting" } : [];
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await context.newPage();
  const prefix = locale === "ru" ? "/ru" : process.env.QA_UZ_PREFIX ?? "";
  return { context, page, prefix, counts: () => ({ trackRequests, reads, refreshRequests, unexpected }), setOrders: (next) => { orders = next; } };
}
const loc = {
  uz: { labels: ["Yangi buyurtma", "Tayyorlanmoqda", "Tayyor", "Topshirildi"], empty: "Yakunlangan buyurtmalar hozircha yo‘q." },
  ru: { labels: ["Новый заказ", "Готовится", "Готов", "Выдан"], empty: "Завершённых заказов пока нет." },
};

try {
  for (const width of [320, 390, 430, 768, 1440]) {
    for (const locale of ["uz", "ru"]) {
      const { context, page, prefix, counts, setOrders } = await fixture(width, locale);
      try {
        await page.goto(new URL(prefix + "/orders", origin).href);
        const cards = page.locator("[data-active-order-card]");
        await cards.last().waitFor();
        assert.equal(await cards.count(), 2);
        assert.equal(await page.locator("html").getAttribute("lang"), locale);
        assert.equal(await cards.first().locator("[data-order-last-update] time").getAttribute("datetime"), last);
        assert.equal(await cards.nth(1).locator("[data-order-last-update]").count(), 0);
        assert.equal(await page.getByText(loc[locale].empty, { exact: true }).isVisible(), true);
        assert.equal(counts().trackRequests, 0);
        assert.equal(counts().reads, 1);
        await cards.first().focus();
        await page.keyboard.press("Enter");
        await page.waitForURL("**/" + pickup.id);
        const summary = page.locator("[data-order-status]");
        const timeline = page.locator("[data-order-timeline]");
        await summary.waitFor();
        assert.equal(await summary.locator("[data-order-last-update] time").getAttribute("datetime"), last);
        assert.equal(await timeline.count(), 1);
        assert.equal(await timeline.locator("[aria-current=step]").count(), 1);
        assert.deepEqual(await timeline.locator("[data-order-step-label]").allTextContents(), loc[locale].labels);
        assert.equal(await timeline.locator("[data-state=upcoming] time").count(), 0);
        assert.equal(await timeline.locator("time time").count(), 0);
        assert.equal(await page.getByText(loc[locale].labels[0], { exact: true }).count(), 1);
        const help = page.getByRole("link", { name: locale === "ru" ? "Помощь" : "Yordam" }).first();
        await help.waitFor();
        assert.equal(await help.evaluate((link) => link.classList.contains("mf-button-primary")), true);
        const steps = await timeline.locator("ol > li").evaluateAll(items => items.map(item => item.getBoundingClientRect().left));
        assert.ok(Math.max(...steps) - Math.min(...steps) < 1, "A single visual axis");
        assert.ok((await summary.boundingBox()).y < (await timeline.boundingBox()).y);
        assert.equal(counts().trackRequests, 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

        if (width === 390) {
          await page.goto(new URL(prefix + "/orders/" + enRoute.id, origin).href);
          const tracking = page.locator('a[href="#courier-tracking"]');
          await tracking.waitFor();
          await tracking.focus();
          await page.keyboard.press("Enter");
          await page.waitForURL(/#courier-tracking$/);
          assert.equal(await page.locator("[data-order-last-update]").count(), 0);
          await page.goto(new URL(prefix + "/profile", origin).href);
          await page.locator("[data-active-order-card]").waitFor();
          assert.equal(await page.locator("[data-active-order-card]").count(), 1);
          setOrders([done]);
          await page.goto(new URL(prefix + "/orders", origin).href);
          await page.getByText("QA-COMPLETE", { exact: true }).waitFor();
          assert.equal(await page.locator("[data-active-order-card]").count(), 0);
          assert.equal(await page.getByText(loc[locale].empty, { exact: true }).count(), 0);
        }
        assert.deepEqual(counts().unexpected, []);
        console.log(width + " " + locale + " status/axis/history/links passed");
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
