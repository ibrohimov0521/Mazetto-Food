import assert from "node:assert/strict";
import test from "node:test";
import { requestSignal } from "../lib/request-signal.mjs";

test("deadlines and caller cancellation work without static AbortSignal helpers", async (t) => {
  const { timeout: originalTimeout, any } = AbortSignal;
  t.after(() => { AbortSignal.timeout = originalTimeout; AbortSignal.any = any; });
  AbortSignal.timeout = undefined;
  AbortSignal.any = undefined;
  const upstream = new AbortController();
  const signal = requestSignal(1000, upstream.signal);
  assert.equal(signal.aborted, false);
  upstream.abort();
  assert.equal(signal.aborted, true);
  assert.equal(requestSignal(1000, upstream.signal).aborted, true);
  const timeout = requestSignal(5);
  await new Promise(resolve => timeout.addEventListener("abort", resolve, { once: true }));
  assert.equal(timeout.reason.name, "TimeoutError");
});
