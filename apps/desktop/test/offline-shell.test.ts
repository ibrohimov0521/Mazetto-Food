import assert from "node:assert/strict";
import test from "node:test";
import { offlineShellUrl } from "../src/offline-shell.js";

const read = (url: string) => decodeURIComponent(url.slice(url.indexOf(",") + 1));

test("offline recovery keeps a single accessible retry and hides diagnostics behind a disclosure", () => {
  const html = read(offlineShellUrl("http://127.0.0.1:4321/pos?q=1&v=2", "http://127.0.0.1:7359/desktop/status"));
  assert.match(html, /<a class="primary" href="http:\/\/127\.0\.0\.1:4321\/pos\?q=1&amp;v=2">Qayta urinish<\/a>/);
  assert.match(html, /<details><summary>Diagnostika<\/summary>/);
  assert.doesNotMatch(html, /<script|onclick|file:\/\//i);
});

test("offline recovery neither renders a non-web retry nor interprets diagnostic URL as HTML", () => {
  const html = read(offlineShellUrl("javascript:alert(1)", '<img src=x onerror="bad">'));
  assert.doesNotMatch(html, /href="javascript:|<img/);
  assert.match(html, /&lt;img src=x onerror=&quot;bad&quot;&gt;/);
});
