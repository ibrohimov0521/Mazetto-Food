/* global window, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3946").origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const campaigns = "/api/v1/homepage/telegram-campaigns";

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: "block" });
    const campaignRequests = [];
    let statusReads = 0;
    await context.addInitScript(() => {
      window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
        tokens: { accessToken: "owner-fixture", tokenType: "Bearer" },
      }));
    });
    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/v1/")) return route.continue();
      const send = data => route.fulfill({ json: { success: true, data } });
      const done = statusReads > 1;
      if (url.pathname.startsWith(campaigns)) campaignRequests.push([req.method(), url.pathname]);
      if (url.pathname === campaigns + "/queue") {
        statusReads++;
        return send({ paused: false, cooldownUntil: null, pending: done ? 0 : 1, processing: 0, sent: done ? 3 : 2, failed: 0, skipped: 1, cancelled: 0, uncertain: 1 });
      }
      if (url.pathname === campaigns) {
        return send([{
          id: "qa", createdAt: "2026-12-15T08:30:00Z", summary: "Test aksiya", fileName: "aksiya.mp4",
          cancelledAt: null, total: 5, sent: done ? 3 : 2, pending: done ? 0 : 1, processing: 0, failed: 0, skipped: 1, cancelled: 0, uncertain: 1,
        }]);
      }
      if (url.pathname === "/api/v1/homepage/sections") return send({ products: [], categories: [] });
      return send([]);
    });
    try {
      const page = await context.newPage();
      await page.goto(origin + "/admin/homepage");
      await page.getByRole("tab", { name: "Aksiyalar" }).click();
      await page.getByRole("heading", { name: "Telegram reklama statistikasi" }).waitFor();
      const queue = page.getByRole("region", { name: "Yuborish statistikasi" });
      const history = page.getByRole("region", { name: "Kampaniyalar tarixi" });
      await queue.getByText("Navbat faol").waitFor();
      await history.getByText("Test aksiya").waitFor();
      await history.getByText("Tasdiq kelmadi: 1").waitFor();
      assert.equal(await page.getByLabel("Xabar matni").count(), 0);
      assert.equal(await page.getByRole("button", { name: /Fayl biriktirish|Qabul qiluvchilar|Navbatni pauza qilish|Kampaniyani bekor qilish/ }).count(), 0);
      await history.getByText("3/5 yuborildi").waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      assert.ok(campaignRequests.every(([method, path]) => method === "GET" && [campaigns, campaigns + "/queue"].includes(path)));
      console.log(width + "px: campaign statistics and history refresh without sending controls.");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
