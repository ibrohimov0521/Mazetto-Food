import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const posPort = 3096;
const apiPort = 3987;
const base = `http://127.0.0.1:${posPort}`;
const email = "staff@example.invalid";
const password = "synthetic-password";
const session = {
  user: { id: "fixture", branchId: "test-branch", employeeId: "test-employee", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW"] },
  tokens: { accessToken: "fixture-access", tokenType: "Bearer" },
};
let logins = 0;
let refreshes = 0;
let seenCookie = false;
let allowRefresh = false;
const api = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/v1/auth/login" && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    logins++;
    if (body.identifier !== email || body.password !== password) {
      res.writeHead(401).end(JSON.stringify({ success: false }));
      return;
    }
    res.setHeader("Set-Cookie", "mazetto_staff_refresh=fixture-cookie; HttpOnly; SameSite=Lax; Path=/api/v1/auth");
    res.end(JSON.stringify({ success: true, data: session }));
    return;
  }
  if (req.url === "/api/v1/auth/refresh") {
    refreshes++;
    seenCookie = String(req.headers.cookie || "").includes("mazetto_staff_refresh=fixture-cookie");
    if (!allowRefresh) {
      res.writeHead(503).end(JSON.stringify({ success: false }));
      return;
    }
    res.end(JSON.stringify({ success: true, data: { ...session, tokens: { accessToken: "fixture-refreshed", tokenType: "Bearer" } } }));
    return;
  }
  if (!String(req.headers.authorization || "").endsWith("fixture-refreshed")) {
    res.writeHead(401).end(JSON.stringify({ success: false }));
  } else {
    res.end(JSON.stringify({ success: true, data: [] }));
  }
});
await new Promise((resolve, reject) => {
  api.once("error", reject);
  api.listen(apiPort, "127.0.0.1", resolve);
});
const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--port", String(posPort), "--hostname", "127.0.0.1"], {
  cwd: new URL("../", import.meta.url),
  env: { ...process.env, API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`, NEXT_PUBLIC_API_BASE_URL: "/api/v1", NEXT_TELEMETRY_DISABLED: "1" },
  stdio: "ignore",
  windowsHide: true,
});
let browser;
try {
  for (let attempt = 0; attempt < 70; attempt++) {
    if (await fetch(base + "/api/health", { signal: AbortSignal.timeout(3500) }).then(r => r.ok).catch(() => false)) break;
    if (attempt === 69) throw new Error("Local POS fixture did not start");
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  browser = await chromium.launch({ headless: true, ...(process.env.MAZETTO_QA_CHROMIUM_PATH ? { executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH } : {}) });
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    allowRefresh = false;
    let simulateOffline = true;
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/api/v1/auth/login" && simulateOffline) return route.abort("internetdisconnected");
      return route.continue();
    });
    const refreshBefore = refreshes;
    const loginBefore = logins;
    await page.goto(base + "/login");
    assert.equal(await page.getByRole("tab", { name: "Telefon" }).count(), 0);
    assert.equal(await page.locator('input[type="tel"]').count(), 0);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Parol").fill(password);
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Serverga ulanib" }).waitFor();
    assert.equal(logins, loginBefore);
    simulateOffline = false;
    await page.getByLabel("Parol").fill("not-the-test-password");
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Email yoki parol" }).waitFor();
    await page.getByLabel("Parol").fill(password);
    const interruptedRefresh = page.waitForResponse(r =>
      r.url().endsWith("/api/v1/auth/refresh") && r.status() === 503);
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    await page.waitForURL("**/courier");
    await interruptedRefresh;
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem("mazetto.auth.session") || "null")?.tokens?.accessToken), "fixture-access");
    allowRefresh = true;
    await page.reload();
    await page.waitForFunction(() => {
      const state = JSON.parse(globalThis.localStorage.getItem("mazetto.auth.session") || "null");
      return state?.staffAuthSameOrigin === true && state?.tokens?.accessToken === "fixture-refreshed";
    });
    assert.equal(logins, loginBefore + 2);
    assert.ok(refreshes > refreshBefore && seenCookie);
    assert.equal((await page.context().cookies()).find(c => c.name === "mazetto_staff_refresh")?.httpOnly, true);
    console.log(`${width}px: email-only, offline error, invalid credentials, successful login, refresh outage recovery, and refresh cookie`);
    await page.close();
  }
} finally {
  await browser?.close();
  server.kill();
  api.closeAllConnections();
  await new Promise(resolve => api.close(resolve));
}
