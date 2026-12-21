import assert from "node:assert/strict";
import test from "node:test";
import { offlineShellUrl, shouldRecoverDesktopNavigation } from "../src/offline-shell.js";

const read = (url: string) => decodeURIComponent(url.slice(url.indexOf(",") + 1));

test("offline recovery keeps a single accessible retry and hides diagnostics behind a disclosure", () => {
  const html = read(offlineShellUrl("http://127.0.0.1:4321/pos?q=1&v=2", "http://127.0.0.1:7359/desktop/status"));
  assert.match(html, /<a class="primary" href="http:\/\/127\.0\.0\.1:4321\/pos\?q=1&amp;v=2">Qayta urinish<\/a>/);
  assert.match(html, /<details><summary>Diagnostika<\/summary>/);
  assert.ok(html.indexOf("Pulni qayta qabul qilmang") < html.indexOf("Qayta urinish"));
  assert.match(html, /buyurtma tarixini va to‘lov holatini tekshiring/);
  assert.doesNotMatch(html, /<script|onclick|file:\/\//i);
});

test("offline recovery neither renders a non-web retry nor interprets diagnostic URL as HTML", () => {
  const html = read(offlineShellUrl("javascript:alert(1)", '<img src=x onerror="bad">'));
  assert.doesNotMatch(html, /href="javascript:|<img/);
  assert.match(html, /&lt;img src=x onerror=&quot;bad&quot;&gt;/);
});

test("recovery reacts only to failed main-frame navigation on the app origin", () => {
  const origin = "http://127.0.0.1:7360";
  assert.equal(shouldRecoverDesktopNavigation(true, -102, origin + "/shift", origin), true);
  assert.equal(shouldRecoverDesktopNavigation(true, -3, origin + "/shift", origin), false);
  assert.equal(shouldRecoverDesktopNavigation(false, -102, origin + "/shift", origin), false);
  assert.equal(shouldRecoverDesktopNavigation(true, -102, "https://example.com/shift", origin), false);
  assert.equal(shouldRecoverDesktopNavigation(true, -102, "data:text/html,recovery", origin), false);
});

test("navigation and renderer failures have distinct recovery references", () => {
  const ui = "http://127.0.0.1:7360";
  const diagnostics = "http://127.0.0.1:7359/desktop/status";
  assert.match(read(offlineShellUrl(ui, diagnostics, "navigation")), /MZ-SHELL-NAV/);
  assert.match(read(offlineShellUrl(ui, diagnostics, "renderer")), /MZ-SHELL-RENDER/);
  assert.doesNotMatch(read(offlineShellUrl(ui, diagnostics, "renderer")), /<script|onclick/i);
});
