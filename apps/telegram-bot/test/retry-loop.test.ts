import assert from "node:assert/strict";
import test from "node:test";
import { startRetryLoop } from "../src/retry-loop.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("retry loop recovers after an initial transient failure", async () => {
  let attempts = 0;
  let recovered = false;
  const errors: unknown[] = [];
  const stop = startRetryLoop(
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary network failure");
      recovered = true;
    },
    10,
    (error) => errors.push(error),
  );

  try {
    for (let i = 0; i < 20 && !recovered; i += 1) await delay(5);
    assert.equal(recovered, true);
    assert.equal(attempts, 2);
    assert.equal(errors.length, 1);
  } finally {
    stop();
  }
});

test("retry loop never overlaps a slow check", async () => {
  let active = 0;
  let maxActive = 0;
  let runs = 0;
  const errors: unknown[] = [];
  let finishSecond!: () => void;
  const second = new Promise<void>((resolve) => { finishSecond = resolve; });
  const stop = startRetryLoop(
    async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await delay(25);
      active -= 1;
      if (++runs === 2) finishSecond();
    },
    5,
    (error) => errors.push(error),
  );

  // Wait for the checks, not a wall-clock guess: Windows can coalesce timers.
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      second,
      new Promise<never>((_, reject) => {
        watchdog = setTimeout(() => reject(new Error("The second check did not finish")), 3000);
      }),
    ]);
    assert.equal(maxActive, 1);
    assert.deepEqual(errors, []);
  } finally {
    clearTimeout(watchdog);
    stop();
  }
});
