/* global window */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";

const require = createRequire(import.meta.url);
const packagedExecutable = process.env.MAZETTO_DESKTOP_QA_EXECUTABLE;
const appFolder = fileURLToPath(new URL("..", import.meta.url));
const userData = await mkdtemp(join(tmpdir(), "mazetto-display-qa-"));
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<!doctype html><title>Display QA</title><main>Loopback display test</main>");
  } else {
    res.writeHead(503).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function launch() {
  return _electron.launch({
    executablePath: packagedExecutable || require("electron"),
    cwd: appFolder,
    args: [`--user-data-dir=${userData}`, ...(packagedExecutable ? [] : ["."])],
    timeout: 15_000,
    env: {
      ...process.env,
      MAZETTO_DESKTOP_UI_URL: packagedExecutable ? "" : base,
      MAZETTO_API_URL: `${base}/api/v1`,
      MAZETTO_DESKTOP_UPDATE_URL: `${base}/updates/`,
    },
  });
}
const getWindowZoom = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
async function assertZoom(app, expected) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (Math.abs(await getWindowZoom(app) - expected) < 0.001) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`Expected zoom ${expected}, got ${await getWindowZoom(app)}`);
}
async function choose(app, name) {
  await app.evaluate(({ BrowserWindow, Menu }, label) => {
    const window = BrowserWindow.getAllWindows()[0];
    const item = Menu.getApplicationMenu().items[0].submenu.items.find((entry) => entry.label === label);
    if (!item) throw new Error(`Missing scale option: ${label}`);
    item.click(item, window, {});
  }, name);
}
async function closeDesktop(desktop) {
  const child = desktop.process();
  if (child.exitCode !== null || child.signalCode !== null) return;
  const pid = await desktop.evaluate(() => process.pid);
  const ended = once(child, "exit");
  await desktop.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL() === url);
    if (!window) throw new Error("Test main window not found");
    // Same native close path as the X button, without automating Windows chrome.
    setTimeout(() => window.close(), 40);
  }, packagedExecutable ? "http://127.0.0.1:7360/login" : base + "/");
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
      await ended;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  process.kill(pid);
  await ended;
  throw new Error("Normal window shutdown did not release the process");
}
async function waitForUi(page) {
  if (packagedExecutable) {
    await page.waitForURL("http://127.0.0.1:7360/login", { waitUntil: "load", timeout: 25_000 });
    await page.locator('input[type="password"]').waitFor({ timeout: 25_000 });
  } else {
    await page.getByText("Loopback display test").waitFor({ timeout: 15_000 });
  }
}
let desktop;
try {
  desktop = await launch();
  let page = await desktop.firstWindow();
  await waitForUi(page);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 540));
  await assertZoom(desktop, 0.75);
  const scales = await page.evaluate(() => window.mazettoDesktop.display.getStatus());
  assert.equal(scales.value, "auto");
  assert.ok(scales.options.includes(125));
  await assert.rejects(page.evaluate(() => window.mazettoDesktop.display.setScale(99)), /Invalid desktop scale/);
  assert.equal((await page.evaluate(() => window.mazettoDesktop.display.setScale(125))).value, 125);
  await assertZoom(desktop, 1.25);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForUi(page);
  await assertZoom(desktop, 1.25);
  const firstDesktop = desktop;
  desktop = undefined;
  await closeDesktop(firstDesktop);
  desktop = await launch();
  page = await desktop.firstWindow();
  await waitForUi(page);
  await assertZoom(desktop, 1.25);
  assert.equal((await page.evaluate(() => window.mazettoDesktop.display.getStatus())).value, 125);
  assert.ok(await desktop.evaluate(({ Menu }) => {
    const entry = Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === "125%");
    return entry?.checked;
  }));
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640));
  await choose(desktop, "Masshtab: ekranga moslash");
  await assertZoom(desktop, 0.85);
  await choose(desktop, "100% (asl o‘lcham)");
  await assertZoom(desktop, 1);
  await desktop.evaluate(async ({ BrowserWindow }) => {
    const hidden = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    await hidden.loadURL("data:text/html,Print preview for shutdown test");
  });
  const secondDesktop = desktop;
  desktop = undefined;
  await closeDesktop(secondDesktop);
  desktop = await launch();
  await waitForUi(await desktop.firstWindow());
  await assertZoom(desktop, 1);
  console.log("Windows Electron: scale, normal close/reopen, and exit with a hidden window passed");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (desktop) await closeDesktop(desktop);
  server.closeAllConnections();
  server.close();
}
