import assert from "node:assert/strict";
import test from "node:test";
import { preparePrintDocument, printWindowOptions } from "../src/print-document.js";

test("the hidden receipt window keeps Chromium paint frames active", () => {
  const options = printWindowOptions({ paperFormat: "LABEL", paperWidthMm: 90, paperHeightMm: 80 });
  assert.equal(options.show, false);
  assert.equal(options.webPreferences?.backgroundThrottling, false);
  assert.equal(options.webPreferences?.sandbox, true);
  assert.equal(options.height, 420);
});

test("receipt markup is loaded before readiness is checked", async () => {
  const calls: string[] = [];
  await preparePrintDocument({
    loadURL: async (url) => {
      assert.equal(decodeURIComponent(url), "data:text/html;charset=utf-8,<body>Test</body>");
      calls.push("load");
    },
    webContents: {
      executeJavaScript: async (script) => {
        assert.equal(script.split("requestAnimationFrame").length - 1, 2);
        calls.push("paint");
      },
    },
  }, "<body>Test</body>");
  assert.deepEqual(calls, ["load", "paint"]);
});
