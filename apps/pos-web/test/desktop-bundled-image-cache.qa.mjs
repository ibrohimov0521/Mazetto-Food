/* global document, localStorage */
// Build the bundled UI with media=http://127.0.0.1:3490 and optimizer=http://127.0.0.1:3491,
// serve its standalone server on :3492, and point MAZETTO_QA_ELECTRON_EXE to Electron.
// Optional MAZETTO_QA_CACHE_MODULE points at the compiled desktop helper; without it this is the stock benchmark.
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright";

const electronPath = process.env.MAZETTO_QA_ELECTRON_EXE;
assert.ok(electronPath, "Set MAZETTO_QA_ELECTRON_EXE to the isolated Electron executable");
const profile = await mkdtemp(join(tmpdir(), "mazetto-synthetic-img-"));
const main = join(profile, "main.cjs");
await writeFile(main, `
const { app, BrowserWindow, protocol, session } = require("electron");
const { pathToFileURL } = require("node:url");
app.setPath("userData", process.env.MAZETTO_QA_PROFILE);
app.setPath("sessionData", process.env.MAZETTO_QA_PROFILE);
if (process.env.MAZETTO_QA_CACHE_MODULE) {
  protocol.registerSchemesAsPrivileged([{
    scheme: "mazetto-catalog-image",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  }]);
}
app.whenReady().then(async () => {
  const cache = process.env.MAZETTO_QA_CACHE_MODULE
    ? await import(pathToFileURL(process.env.MAZETTO_QA_CACHE_MODULE).href)
    : null;
  cache?.ensureImmutableProductImageProtocol(session.defaultSession, "http://127.0.0.1:3491", "http://127.0.0.1:3490");
  session.defaultSession.webRequest.onBeforeRequest({ urls: [
    "http://127.0.0.1:7359/*", "http://127.0.0.1:3491/*", "https://*/*", "ws://*/*", "wss://*/*",
  ] }, (details, callback) => {
    const url = new URL(details.url);
    if (url.host === "127.0.0.1:7359" && url.protocol === "http:") {
      return callback({ redirectURL: "http://127.0.0.1:3493" + url.pathname + url.search });
    }
    if (url.origin === "http://127.0.0.1:3491") {
      const redirectURL = details.frame?.url.startsWith("http://127.0.0.1:3492/")
        ? cache?.immutableProductImageRedirect(details, "http://127.0.0.1:3491", "http://127.0.0.1:3490")
        : undefined;
      return callback(redirectURL ? { redirectURL } : {});
    }
    return callback({ cancel: true });
  });
  const window = new BrowserWindow({
    show: false, width: 1440, height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.webContents.setUserAgent(window.webContents.getUserAgent() + " MAZETTO-Desktop/0.2.15");
  await window.loadURL("http://127.0.0.1:3492/kitchen");
});
`);
const images = await Promise.all([
  readFile(new URL("../public/brand/mazetto-m-icon-192-v2.png", import.meta.url)),
  readFile(new URL("../public/brand/mazetto-icon-512.png", import.meta.url)),
]);
const paths = [
  "/tenants/fixture/products/11111111-1111-4111-8111-111111111111.png",
  "/tenants/fixture/products/22222222-2222-4222-8222-222222222222.png",
];
const hits = [];
let remoteDown = false;
let revision = 0;
const branch = { id: "branch-test", name: "Test filial", code: "QA" };
const servers = [];

async function listen(port, handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  servers.push(server);
}
async function boot() {
  const electron = await _electron.launch({
    executablePath: electronPath,
    args: [main],
    env: { ...process.env, MAZETTO_QA_PROFILE: profile },
  });
  try {
    const page = await electron.firstWindow();
    await page.context().addCookies([{ name: "fixture-cookie", value: "must-not-forward", url: "http://127.0.0.1:3491" }]);
    await page.goto("http://127.0.0.1:3492/kitchen");
    await page.evaluate(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: {
        id: "fixture", branchId: "branch-test", employeeId: "fixture",
        roles: ["CASHIER", "KITCHEN"], permissions: ["POS_USE", "SHIFT_VIEW_OWN", "KITCHEN_VIEW"],
      },
      tokens: { accessToken: "fake", tokenType: "Bearer" },
    })));
    await page.goto("http://127.0.0.1:3492/kitchen");
    return { electron, page };
  } catch (error) {
    await electron.close();
    throw error;
  }
}

async function showImage(page, expected) {
  const panels = page.getByRole("navigation", { name: "Ruxsat berilgan panellar" });
  await panels.getByRole("link", { name: "Kassa", exact: true }).click();
  const tile = page.getByRole("button", { name: /Sinov lavashi,/ });
  try { await tile.waitFor({ timeout: 8_000 }); } catch (error) { console.log(await page.locator("body").innerText()); throw error; }
  await page.waitForFunction((needle) => {
    const img = document.querySelector('button[aria-label^="Sinov lavashi,"] img');
    return img?.complete === true && img.naturalWidth > 0 && img.currentSrc.includes(needle);
  }, expected, { timeout: 6_000 });
}

async function kitchen(page) {
  await page.getByRole("navigation", { name: "Ruxsat berilgan panellar" })
    .getByRole("link", { name: "Oshxona", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/kitchen");
}

try {
  for (const [port, role] of [[3490, "origin"], [3491, "optimizer"]]) {
    await listen(port, (req, res) => {
      const uri = new URL(req.url, `http://127.0.0.1:${port}`);
      const path = role === "optimizer" ? new URL(uri.searchParams.get("url") ?? "http://invalid").pathname : uri.pathname;
      if (!paths.includes(path)) { res.writeHead(404).end(); return; }
      hits.push({ role, path, remoteDown, cookieSent: Boolean(req.headers.cookie), authSent: Boolean(req.headers.authorization) });
      if (remoteDown) { req.socket.destroy(); return; }
      const seconds = path === paths[0] ? 14400 : 1;
      const imageBytes = images[paths.indexOf(path)];
      res.writeHead(200, {
        "Content-Type": "image/png", "Cache-Control": `public, max-age=${seconds}`,
        "Content-Length": imageBytes.length,
      }).end(imageBytes);
    });
  }
  await listen(3493, (req, res) => {
    const path = new URL(req.url, "http://127.0.0.1:3493").pathname;
    const headers = {
      "Access-Control-Allow-Origin": req.headers.origin ?? "http://127.0.0.1:3492",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "GET, OPTIONS, POST",
      "Content-Type": "application/json",
    };
    if (req.method === "OPTIONS") { res.writeHead(204, headers).end(); return; }
    const data = path.endsWith("/cash-register/shift")
      ? { id: "shift-test", status: "OPEN", shiftNumber: 1, branchId: branch.id, branch }
      : path.endsWith("/pos/catalog")
        ? { branchId: branch.id, categories: [{ id: "kitchen", name: "Taomlar" }],
            products: [{ id: "product-1", categoryId: "kitchen", name: "Sinov lavashi", sellingPrice: "10000",
              variants: [], modifiers: [], imageUrl: paths[revision] }],
            paymentMethods: [{ code: "CASH", name: "Naqd" }] }
        : path.endsWith("/kitchen/orders") ? { items: [], hasMore: false } : [];
    res.writeHead(200, headers).end(JSON.stringify({ success: true, data }));
  });

  const expected = (path) => encodeURIComponent(path).replace(/^%2F/, "");
  let run = await boot();
  try {
    await showImage(run.page, expected(paths[0]));
    assert.equal(hits.length, 1, JSON.stringify(hits));
    await kitchen(run.page);
    await showImage(run.page, expected(paths[0]));
    assert.equal(hits.length, 1, "unchanged route reentry should not contact optimizer");
  } finally { await run.electron.close(); }

  const warmInitialHits = hits.length;
  remoteDown = true;
  run = await boot();
  try {
    await showImage(run.page, expected(paths[0]));
    assert.equal(hits.length, warmInitialHits, "warm image should load from disk after restart and remote disconnect");
    remoteDown = false;
    revision = 1;
    await kitchen(run.page);
    await showImage(run.page, expected(paths[1]));
    assert.equal(hits.length, warmInitialHits + 1, "version change must fetch new bytes");
  } finally { await run.electron.close(); }

  await new Promise((resolve) => setTimeout(resolve, 1600));
  remoteDown = true;
  run = await boot();
  let expiredServed = false;
  try {
    try { await showImage(run.page, expected(paths[1])); expiredServed = true; }
    catch (error) {
      if (error.name !== "TimeoutError") throw error;
    }
    if (process.env.MAZETTO_QA_CACHE_MODULE) {
      assert.equal(expiredServed, true, JSON.stringify(hits));
      assert.equal(hits.some((hit) => hit.cookieSent || hit.authSent || hit.remoteDown), false, JSON.stringify(hits));
    }
    console.log(JSON.stringify({ unchangedWarm: true, offlineWarmDiskAfterRestart: true, changedVersion: true, expiredServed, hits }));
  } finally { await run.electron.close(); }
} finally {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await rm(profile, { recursive: true, force: true });
}
