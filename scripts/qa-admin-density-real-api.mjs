/* global document, window, innerWidth */
// Read-only pages + login against the disposable local, seeded backend.
import assert from "node:assert/strict";
import { request } from "node:http";
import { chromium } from "playwright";

const web = new URL(process.env.POS_WEB_URL ?? "");
const api = new URL(process.env.DENSITY_LOCAL_API_URL ?? "");
const localHosts = ["localhost", "127.0.0.1"];
assert.ok(localHosts.includes(web.hostname), "Require loopback web");
assert.ok(localHosts.includes(api.hostname), "Require loopback API");
const email = process.env.MAZETTO_BOOTSTRAP_ADMIN_EMAIL;
const password = process.env.MAZETTO_BOOTSTRAP_ADMIN_PASSWORD;
assert.ok(email?.endsWith("@qa.local") && password, "Require disposable staff account");
const paths = [
  "dashboard", "products", "categories", "modifiers", "recipes", "staff",
  "customers", "roles", "branches", "orders", "online-orders", "inventory",
  "suppliers", "shifts", "payments", "receipts", "expenses", "reports",
  "couriers", "kitchen-monitor", "printers", "print-settings", "devices",
  "settings", "audit", "system-health", "telegram", "notifications", "homepage",
];
const browser = await chromium.launch({
  headless: true,
  args: ["--no-proxy-server"],
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
const failures = [];

// The tenant is selected by the verified Host, not by a user-supplied tenant ID.
// Forward real responses from the local Nest server using the isolated test
// domain. No payload or auth result is mocked.
function localBackend(route) {
  const requestInfo = route.request();
  const url = new URL(requestInfo.url());
  const headers = { ...requestInfo.headers(), host: "api.qa.test" };
  return new Promise((resolve, reject) => {
    const req = request({ hostname: api.hostname, port: api.port, method: requestInfo.method(),
      path: url.pathname + url.search, headers }, (resp) => {
      const chunks = [];
      resp.on("data", (chunk) => chunks.push(chunk));
      resp.on("error", reject);
      resp.on("end", () => {
        const responseHeaders = Object.fromEntries(Object.entries(resp.headers)
          .flatMap(([name, value]) => value === undefined ? [] : [[name, Array.isArray(value) ? value.join(", ") : value]]));
        route.fulfill({ status: resp.statusCode ?? 500, headers: responseHeaders,
          body: Buffer.concat(chunks),
        }).then(resolve, reject);
      });
    });
    req.on("error", reject);
    req.end(requestInfo.postDataBuffer() ?? undefined);
  });
}
try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, acceptDownloads: true });
    await context.route("**/*", (route) => {
      const address = new URL(route.request().url());
      if (!localHosts.includes(address.hostname) ||
          address.pathname.startsWith("/_next/image")) return route.abort("blockedbyclient");
      if (address.origin === api.origin && address.pathname.startsWith("/api/v1/")) {
        const method = route.request().method();
        if (method !== "GET" && method !== "OPTIONS" &&
            !(method === "POST" && address.pathname === "/api/v1/auth/login")) {
          return route.abort("blockedbyclient");
        }
        return localBackend(route);
      }
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(new URL("/login", web).href);
    if (!(await page.getByLabel("Email", { exact: true }).count())) {
      await page.getByRole("tab", { name: /email/i }).click();
    }
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Parol", { exact: true }).fill(password);
    const authResult = page.waitForResponse((response) => response.url().endsWith("/auth/login"));
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    const login = await authResult;
    if (!login.ok()) assert.fail("Real local login HTTP " + login.status() + ": " + (await login.text()).slice(0, 200));
    console.log("PASS " + width + " real staff login");
    await page.waitForURL("**/admin/dashboard");
    if (process.env.DENSITY_VERIFY_DOWNLOAD === "1") {
      const menu = page.getByRole("button", { name: "Menyuni ochish" });
      if (await menu.isVisible()) await menu.click();
      const downloaded = page.waitForEvent("download");
      await page.getByRole("button", { name: /Android.*APK/i }).click();
      const file = await downloaded;
      assert.match(file.suggestedFilename(), /\.apk$/i);
      assert.equal(await file.failure(), null);
    }
    for (const path of paths) {
      const observedErrors = [];
      const onError = (error) => observedErrors.push(error.message);
      page.on("pageerror", onError);
      try {
        const response = await page.goto(new URL("/admin/" + path, web).href);
        assert.ok(response?.ok(), `Route HTTP ${response?.status()}`);
        await page.locator(".mz-admin").waitFor({ timeout: 8000 });
        await page.locator("main").first().waitFor({ timeout: 8000 });
        // Wait for the first paint and document font metrics, not for an open websocket.
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
        });
        assert.ok(!/access-denied|\/login/.test(new URL(page.url()).pathname), "Unexpected denial");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, `Horizontal overflow ${overflow}px`);
        assert.deepEqual(observedErrors, [], "Browser errors");
        console.log(`PASS ${width} /admin/${path}`);
      } catch (error) {
        failures.push({ width, path, error: String(error).split("\n")[0] });
      } finally {
        page.off("pageerror", onError);
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, [], JSON.stringify(failures, null, 2));
