import assert from "node:assert/strict";
import test from "node:test";
import { PrintDiagnostics } from "../src/print-diagnostics.js";

test("print measurements retain success/failure timing without payloads or errors", async () => {
  let clock = 10;
  const metrics = new PrintDiagnostics(() => clock);
  const result = { privateReceiptData: "not retained" };
  assert.equal(await metrics.measure("windowsDocumentLayout", async () => {
    clock += 19.5;
    return result;
  }), result);
  await assert.rejects(metrics.measure("windowsDocumentLayout", async () => {
    clock += 50;
    throw new Error("private printer error");
  }), /private printer error/);
  assert.deepEqual(metrics.snapshot(), {
    windowsDocumentLayout: { samples: 2, failures: 1, successP50Ms: 20, successP90Ms: 20, maxMs: 50 },
  });
});

test("only the latest 48 timings per phase are retained and all-failure metrics are explicit", async () => {
  let clock = 0;
  const metrics = new PrintDiagnostics(() => clock);
  for (let ms = 1; ms <= 60; ms++) {
    await metrics.measure("claimRequest", async () => { clock += ms; });
  }
  await assert.rejects(metrics.measure("windowsDriverCallback", async () => {
    clock += 30_000;
    throw new Error("timed out");
  }), /timed out/);
  assert.deepEqual(metrics.snapshot(), {
    claimRequest: { samples: 48, failures: 0, successP50Ms: 36, successP90Ms: 56, maxMs: 60 },
    windowsDriverCallback: { samples: 1, failures: 1, successP50Ms: null, successP90Ms: null, maxMs: 30_000 },
  });
});
