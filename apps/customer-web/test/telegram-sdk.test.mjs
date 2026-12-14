import assert from "node:assert/strict";
import test from "node:test";
import { loadTelegramBridge } from "../lib/telegram-sdk.mjs";

function fixture() {
  const browser = {};
  const scripts = [];
  const document = {
    head: { appendChild: (script) => scripts.push(script) },
    createElement() {
      return { remove() { this.removed = true; } };
    },
  };
  return { browser, document, scripts };
}

test("a stalled Telegram CDN leaves the mounted UI retryable; late completion is ignored", async () => {
  const { browser, document, scripts } = fixture();
  const first = loadTelegramBridge(browser, document, 12);
  assert.equal(first, loadTelegramBridge(browser, document, 12));
  assert.equal(scripts[0].async, true);
  const staleOnload = scripts[0].onload;
  await assert.rejects(first, /Qayta urinib/);
  assert.equal(scripts[0].removed, true);
  assert.equal(scripts[0].onload, null);
  staleOnload();

  const retry = loadTelegramBridge(browser, document);
  assert.equal(scripts.length, 2);
  assert.notEqual(scripts[1].src, scripts[0].src);
  assert.match(scripts[1].src, /^https:\/\/telegram\.org\/js\/telegram-web-app\.js\?/);
  browser.Telegram = { WebApp: { initData: "fixture" } };
  scripts[1].onload();
  await retry;
  await loadTelegramBridge(browser, document);
  assert.equal(scripts.length, 2);
});

test("SDK error and loaded script without a bridge fail safely; normal browser fallback remains possible", async () => {
  const { browser, document, scripts } = fixture();
  const first = loadTelegramBridge(browser, document);
  scripts[0].onerror();
  await assert.rejects(first, /Qayta urinib/);
  const second = loadTelegramBridge(browser, document);
  scripts[1].onload();
  await assert.rejects(second, /Qayta urinib/);
  const third = loadTelegramBridge(browser, document);
  browser.Telegram = { WebApp: { initData: "" } };
  scripts[2].onload();
  await third;
  assert.equal(browser.Telegram.WebApp.initData, "");
});
