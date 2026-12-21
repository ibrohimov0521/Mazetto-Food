import test from "node:test";
import assert from "node:assert/strict";
import { catalogRefreshDelay, scheduleCatalogRefresh } from "../lib/catalog-refresh.mjs";

const now = 1_800_000_000_000;

test("fresh origin timestamp defers the redundant catalog request without extending stale data", () => {
  assert.equal(catalogRefreshDelay(now, now), 45_000);
  assert.equal(catalogRefreshDelay(now - 25_000, now), 20_000);
  assert.equal(catalogRefreshDelay(now - 50_000, now), 2_500);
  assert.equal(catalogRefreshDelay(null, now), 2_500);
  assert.equal(catalogRefreshDelay(NaN, now), 2_500);
  assert.equal(catalogRefreshDelay(now + 60_000, now), 2_500);
});

function fixture() {
  let stamp = now, sequence = 0;
  const timers = new Map();
  const listeners = new Set();
  const env = {
    Date: { now: () => stamp },
    document: {
      visibilityState: "visible",
      addEventListener: (name, fn) => { assert.equal(name, "visibilitychange"); listeners.add(fn); },
      removeEventListener: (name, fn) => { assert.equal(name, "visibilitychange"); listeners.delete(fn); },
    },
    setTimeout(fn, delay) { timers.set(++sequence, { fn, due: stamp + delay }); return sequence; },
    clearTimeout(id) { timers.delete(id); },
  };
  return {
    env, listeners, timers,
    advance(ms) {
      stamp += ms;
      for (const [id, task] of [...timers]) if (task.due <= stamp) { timers.delete(id); task.fn(); }
    },
    visibility(state) {
      env.document.visibilityState = state;
      for (const listener of [...listeners]) listener();
    },
  };
}

test("hidden tabs don't download again; first visible return after the deadline fetches once", () => {
  const f = fixture();
  let calls = 0;
  const dispose = scheduleCatalogRefresh(now, () => { calls++; }, f.env);
  f.advance(44_999);
  f.visibility("visible");
  assert.equal(calls, 0);
  f.visibility("hidden");
  f.advance(10_000);
  assert.equal(calls, 0);
  f.visibility("visible");
  f.visibility("visible");
  assert.equal(calls, 1);
  assert.equal(f.listeners.size, 0);
  dispose();
});

test("navigation cancels timer and prevents a later refresh", () => {
  const f = fixture();
  const dispose = scheduleCatalogRefresh(undefined, () => assert.fail("refresh after navigation"), f.env);
  dispose();
  f.advance(60_000);
  f.visibility("visible");
  assert.equal(f.timers.size, 0);
});
