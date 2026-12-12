import assert from "node:assert/strict";
import test from "node:test";
import { resolveInstalledPrintQueue } from "../src/windows-print-queue";

test("Windows printing passes the driver queue name, not the display label", () => {
  const printers = [
    { name: "G500_1", displayName: "Godex G500" },
    { name: "XPrinter", displayName: "Oshxona" },
  ];
  assert.equal(resolveInstalledPrintQueue("Godex G500", printers), "G500_1");
  assert.equal(resolveInstalledPrintQueue("g500_1", printers), "G500_1");
  assert.equal(resolveInstalledPrintQueue("Oshxona", printers), "XPrinter");
  assert.throws(() => resolveInstalledPrintQueue("Missing", printers), /qayta tanlang/);
  assert.throws(() => resolveInstalledPrintQueue("Oshxona", [
    ...printers, { name: "Kitchen_Another", displayName: "Oshxona" },
  ]), /bir nechta/);
});
