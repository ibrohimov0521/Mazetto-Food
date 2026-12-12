import assert from "node:assert/strict";
import test from "node:test";
import { canQueueServerPrintJobs, PrintPoller } from "../src/print-poller.js";

test("a burst during an active poll wakes the queue once without overlapping", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const followUp = Promise.withResolvers<void>();
  let polls = 0;
  let concurrent = 0;
  let overlap = false;
  const poller = new PrintPoller(async () => {
    concurrent += 1;
    overlap ||= concurrent > 1;
    polls += 1;
    if (polls === 1) {
      started.resolve();
      await release.promise;
    } else {
      followUp.resolve();
    }
    concurrent -= 1;
  }, assert.fail, 10_000);
  // Keep the process alive for the same unref'ed timer Desktop uses in production.
  const deadline = setTimeout(() => {
    const error = new Error("Expected both polls before fallback timeout");
    started.reject(error);
    followUp.reject(error);
  }, 2_000);
  try {
    poller.wake();
    poller.wake();
    await started.promise;
    poller.wake();
    poller.wake();
    assert.equal(polls, 1);
    release.resolve();
    await followUp.promise;
    assert.equal(polls, 2);
    assert.equal(overlap, false);
  } finally {
    release.resolve();
    poller.stop();
    clearTimeout(deadline);
  }
});

test("stopping drops a queued wake and does not start another poll", async () => {
  let polls = 0;
  const poller = new PrintPoller(async () => { polls += 1; }, assert.fail, 5);
  poller.wake();
  poller.stop();
  poller.wake();

  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  assert.equal(polls, 0);
});

test("business writes can wake printing; claims and ordinary reads cannot", () => {
  for (const [method, path] of [
    ["POST", "/pos/orders"],
    ["POST", "/payments/process"],
    ["POST", "/tables/table-1/orders"],
    ["POST", "/orders/order-1/actions/accept"],
    ["POST", "/receipts/receipt-1/reprint"],
    ["POST", "/receipts/print-jobs/job-1/retry"],
  ] as const) {
    assert.equal(canQueueServerPrintJobs(method, "/api/v1" + path), true, path);
  }

  for (const [method, path] of [
    ["GET", "/pos/orders"],
    ["POST", "/receipts/print-jobs/claim"],
    ["POST", "/receipts/print-jobs/job-1/complete"],
    ["POST", "/settings"],
  ] as const) {
    assert.equal(canQueueServerPrintJobs(method, "/api/v1" + path), false, path);
  }
});
