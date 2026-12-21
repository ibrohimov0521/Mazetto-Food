import test from "node:test";
import assert from "node:assert/strict";
import { wrapEscPosPair, wrapEscPosText } from "../src/esc-pos-layout.js";

test("ESC/POS layout keeps prices aligned and wraps long names without losing content", () => {
  assert.deepEqual(wrapEscPosPair("2 --- Lavash", "12 000", 22), ["2 --- Lavash    12 000"]);
  assert.deepEqual(wrapEscPosPair("Burger katta", "12000", 14), ["Burger katta", "         12000"]);
  assert.deepEqual(wrapEscPosText("abcdefghij", 6, "  "), ["abcd", "  efgh", "  ij"]);
  assert.deepEqual(wrapEscPosText("   ", 5), [""]);
});
