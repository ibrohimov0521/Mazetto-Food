/* global document, localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:39843").origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const pages = {
  "/admin/telegram": ["Auditoriya", "CUSTOMER_VIEW"],
  "/admin/telegram/campaigns": ["Reklama natijalari", "HOMEPAGE_MANAGE"],
  "/admin/notifications": ["Yetkazish xatolari", "NOTIFICATION_MANAGE"],
};
const stats = {
  linkedCustomers: 2,
  totalBotUsers: 2,
  botUsers: 2,
  activeBotUsers30Days: 1,
  blockedBotUsers: 0,
  unknownBotUserStatus: 0,
  telegramOrders: 3,
  recentOrders: 2,
  recentPaidAmount: "10000",
  recentStatuses: [],
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

async function fixture(width, grants = null) {
  const context = await browser.newContext({
    viewport: { width, height: 850 },
    serviceWorkers: "block",
  });
  await context.addInitScript((permissions) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: {
        id: "qa",
        roles: permissions ? ["QA_CUSTOM"] : ["SUPER_ADMIN"],
        permissions: permissions ?? ["*"],
        isGlobalScope: true,
      },
      tokens: { accessToken: "qa-fixture", tokenType: "Bearer" },
    }));
  }, grants);
  const mutations = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/v1/")) return route.continue();
    const json = (data) => route.fulfill({ json: { success: true, data } });

    if (request.method() !== "GET") {
      if (/^\/api\/v1\/(settings|customers\/telegram-statistics|homepage\/telegram-campaigns|notifications\/dead-letters)(?:\/|$)/.test(url.pathname)) {
        mutations.push([request.method(), url.pathname]);
      }
      return route.abort();
    }

    if (url.pathname === "/api/v1/customers/telegram-statistics") return json(stats);
    if (url.pathname === "/api/v1/homepage/telegram-campaigns") return json([]);
    if (url.pathname === "/api/v1/homepage/telegram-campaigns/queue")
      return json({ paused: false, pending: 0, processing: 0, sent: 0, failed: 0, skipped: 0, cancelled: 0, uncertain: 0 });
    if (url.pathname === "/api/v1/notifications/dead-letters")
      return json([]);
    if (url.pathname === "/api/v1/settings") {
      return json([
        { key: "customer_delivery_enabled", value: "false", fallback: "false", isStored: false, isPublic: true, affectsCustomer: true, rule: { kind: "bool", fallback: false } },
        { key: "customer_code_request_window_seconds", value: "60", fallback: "60", isStored: false, isPublic: false, affectsCustomer: false, rule: { kind: "int", min: 10, max: 3600, fallback: 60 } },
      ]);
    }
    return json([]);
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(120_000);
  return { context, mutations, page };
}

try {
  for (const width of [320, 390, 768, 1440]) {
    const { context, page, mutations } = await fixture(width);
    try {
      await page.goto(origin + "/admin/telegram");
      const nav = page.getByRole("navigation", { name: "Telegram bo‘limlari" });
      for (const [path, [label]] of Object.entries(pages)) {
        if (path !== "/admin/telegram") await nav.getByRole("link", { name: label }).click();
        await page.waitForURL(origin + path);
        await page.getByRole("heading", { name: label, exact: true }).waitFor();
        assert.equal(await nav.getByRole("link", { name: label }).getAttribute("aria-current"), "page");
        assert.equal(await nav.getByRole("link").count(), 3);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      }
      await page.goto(origin + "/admin/settings");
      const setting = page.getByLabel("Kod so‘rovlari hisoblanadigan vaqt (soniya)");
      await setting.waitFor();
      assert.equal(await page.getByText("Ruxsat etilgan son: 10–3600.", { exact: true }).isVisible(), false);
      await page.getByText("Batafsil", { exact: true }).click();
      await page.getByText("Ruxsat etilgan son: 10–3600.", { exact: true }).waitFor();
      await page.getByRole("switch", { name: "Yetkazib berish", exact: true }).click();
      const confirm = page.getByRole("dialog");
      await confirm.getByText(/mijozlarga faqat olib ketish qoladi/i).waitFor();
      await confirm.getByRole("button", { name: "Bekor qilish", exact: true }).click();
      assert.equal(mutations.length, 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      console.log(width + "px: Telegram routes and settings disclosure/confirmation.");
    } finally {
      await context.close();
    }
  }

  for (const [path, [label, permission]] of Object.entries(pages)) {
    const { context, page, mutations } = await fixture(390, ["ADMIN_ACCESS", permission]);
    try {
      await page.goto(origin + path);
      await page.getByRole("heading", { name: label, exact: true }).waitFor();
      assert.equal(await page.getByRole("navigation", { name: "Telegram bo‘limlari" }).count(), 0);
      assert.equal(mutations.length, 0);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
