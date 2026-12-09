import assert from "node:assert/strict";
import { test } from "node:test";
import { desktopWindowSize, desktopZoomFactor, parseDesktopScale } from "../src/display-scale.js";

test("automatic fit uses both work area dimensions and preserves a readable lower bound", () => {
  assert.equal(desktopZoomFactor("auto", 1440, 900), 1);
  assert.equal(desktopZoomFactor("auto", 1024, 700), 0.9);
  assert.equal(desktopZoomFactor("auto", 1366, 610), 0.8);
  assert.equal(desktopZoomFactor("auto", 800, 560), 0.75);
  assert.equal(desktopZoomFactor("auto", 604, 412), 0.75);
});

test("manual scale is exact and invalid stored preferences default to auto", () => {
  assert.equal(desktopZoomFactor(parseDesktopScale("50"), 800, 600), 0.5);
  assert.equal(desktopZoomFactor(parseDesktopScale("125"), 800, 600), 1.25);
  assert.equal(desktopZoomFactor(parseDesktopScale("100"), 800, 600), 1);
  for (const value of [null, undefined, "auto", "0", "Infinity", "49", "90.0", "120"]) {
    assert.equal(parseDesktopScale(value), "auto");
  }
});

test("initial and minimum window sizes never exceed the Windows work area", () => {
  assert.deepEqual(desktopWindowSize({ width: 1024, height: 728 }), {
    width: 1024, height: 728, minWidth: 640, minHeight: 480,
  });
  assert.deepEqual(desktopWindowSize({ width: 580, height: 440 }), {
    width: 580, height: 440, minWidth: 580, minHeight: 440,
  });
});