/* global document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3482");
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const tv = { id: "test-tv", email: "tv@example.test", roles: ["KITCHEN_TV"], permissions: [], branchId: "qa", employeeId: "qa-tv" };
try {
  for (const viewport of [{ width: 1200, height: 750 }, { width: 1920, height: 1080 }]) {
    const context = await browser.newContext({ viewport });
    try {
      let next = { queued: ["Z101", "S102"], ready: ["Z103"] };
      const calls = [];
      await context.route("**/api/v1/**", (route) => {
        const request = route.request();
        const name = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
        calls.push(name);
        if (name === "/auth/login") {
          return route.fulfill({ json: { success: true, data: { user: tv, tokens: { accessToken: "tv-fixture", tokenType: "Bearer" } } } });
        }
        if (name === "/kitchen/tv-board") return route.fulfill({ json: { success: true, data: next } });
        return route.fulfill({ status: 403, json: { success: false } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/login", base).href);
      await page.locator('input[type="email"]').fill(tv.email);
      await page.locator('input[type="password"]').fill("Local-only-password");
      await page.locator('button[type="submit"]').click();
      await page.waitForURL("**/kitchen/tv");
      const queue = page.getByRole("region", { name: "Navbatda" });
      const ready = page.getByRole("region", { name: "Tayyor" });
      await queue.getByText("Z101").waitFor();
      await ready.getByText("Z103").waitFor();
      assert.ok((await queue.boundingBox()).x < (await ready.boundingBox()).x);
      const chrome = page.locator("header, nav, aside, button, a, [role=alert], [role=dialog], audio");
      assert.deepEqual(await chrome.evaluateAll((elements) => elements
        .filter((element) => !(element.getRootNode() instanceof window.ShadowRoot && element.getRootNode().host.tagName === "NEXTJS-PORTAL"))
        .filter((element) => element.id !== "__next-route-announcer__" && element.tagName !== "NEXT-ROUTE-ANNOUNCER" && !element.closest("next-route-announcer"))
        .map((element) => element.outerHTML.slice(0, 160))), []);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      next = { queued: ["S102"], ready: ["Z101"] };
      await ready.getByText("Z101").waitFor({ timeout: 9000 });
      assert.equal(await queue.getByText("Z101").count(), 0);
      await page.goto(new URL("/admin/orders", base).href);
      await page.waitForURL("**/kitchen/tv");
      await ready.getByText("Z101").waitFor();
      assert.deepEqual(new Set(calls), new Set(["/auth/login", "/kitchen/tv-board"]));
      console.log(viewport.width + "px: sign-in, silent queues, live refresh, and admin redirect passed");
    } finally {
      await context.close();
    }
  }
  const admin = await browser.newContext();
  try {
    await admin.addInitScript(() => window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: { id: "owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
      tokens: { accessToken: "owner-fixture", tokenType: "Bearer" },
    })));
    const keys = ["kitchen_tv_dine_in", "kitchen_tv_takeaway", "kitchen_tv_telegram"];
    const updates = [];
    await admin.route("**/api/v1/**", (route) => {
      const { pathname } = new URL(route.request().url());
      const key = keys.find((value) => pathname.endsWith("/settings/" + value));
      if (key && route.request().method() === "PATCH") {
        updates.push({ key, ...route.request().postDataJSON() });
      }
      const data = pathname.endsWith("/settings") ? keys.map((value, index) => ({
        key: value, value: String(index !== 2 || updates.length > 0), fallback: String(index !== 2),
        isStored: updates.length > 0, isPublic: false, affectsCustomer: false, rule: { kind: "bool" },
      })) : [];
      return route.fulfill({ json: { success: true, data } });
    });
    const page = await admin.newPage();
    await page.goto(new URL("/admin/settings", base).href);
    await page.getByRole("heading", { name: "Oshxona TV", exact: true }).waitFor();
    await page.getByRole("switch", { name: /Zaldagi buyurtmalar/ }).waitFor();
    await page.getByRole("switch", { name: /Olib ketish \(soboy\)/ }).waitFor();
    const telegram = page.getByRole("switch", { name: /Telegram orqali olib ketish/ });
    await telegram.click();
    await page.getByRole("switch", { name: /Telegram orqali olib ketish/, checked: true }).waitFor();
    assert.deepEqual(updates, [{ key: "kitchen_tv_telegram", value: "true" }]);
    console.log("Admin TV filters can be changed independently.");
  } finally {
    await admin.close();
  }
} finally {
  await browser.close();
}
