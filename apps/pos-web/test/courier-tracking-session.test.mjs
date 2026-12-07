import assert from "node:assert/strict";
import test from "node:test";
import { courierTrackingFix, createCourierTrackingSession } from "../lib/courier-tracking-session.mjs";

function fix(timestamp, latitude = 41.31, longitude = 69.25, accuracy = 12) {
  return { timestamp, coords: { latitude, longitude, accuracy } };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("courier GPS validates coordinates/freshness before requesting a session", async () => {
  const now = 40_000;
  let starts = 0;
  const client = createCourierTrackingSession({
    start: async () => { starts++; return { sessionId: "a" }; },
    send: async () => ({ updatedAt: "today" }),
    clear: async () => {},
    visible: () => true,
    now: () => now,
    delivered: () => {},
    failed: () => {},
  });
  assert.equal(courierTrackingFix(fix(now - 21_000), now), null);
  assert.equal(courierTrackingFix(fix(now + 3001), now), null);
  assert.equal(courierTrackingFix(fix(now, -91), now), null);
  assert.equal(courierTrackingFix(fix(now, 41, Infinity), now), null);
  assert.deepEqual(courierTrackingFix(fix(now, 41, 69, Infinity), now), { latitude: 41, longitude: 69 });
  await client.publish(fix(now - 30_000));
  assert.equal(starts, 0);
});

test("courier GPS serializes sends, avoids duplicates/old fixes and pauses in the background", async () => {
  let now = 40_000;
  let visible = true;
  const firstSend = deferred();
  const transmissions = [];
  const calls = [];
  const client = createCourierTrackingSession({
    start: async () => { calls.push("start"); return { sessionId: "a" }; },
    send: (payload) => {
      transmissions.push(payload);
      return transmissions.length === 1 ? firstSend.promise : Promise.resolve({ updatedAt: "two" });
    },
    clear: async (id) => { calls.push("clear:" + id); },
    visible: () => visible,
    now: () => now,
    delivered: (update) => { calls.push(update); },
    failed: () => assert.fail("unexpected failure"),
  });
  const initial = client.publish(fix(now));
  await client.publish(fix(++now));
  assert.equal(transmissions.length, 1);
  firstSend.resolve({ updatedAt: "one" });
  await initial;
  await client.publish(fix(++now));
  assert.equal(transmissions.length, 1);
  now = 50_000;
  visible = false;
  await client.publish(fix(now));
  assert.equal(transmissions.length, 1);
  visible = true;
  await client.publish(fix(40_000));
  assert.equal(transmissions.length, 1);
  await client.publish(fix(now));
  assert.deepEqual(transmissions[1], { sessionId: "a", latitude: 41.31, longitude: 69.25, accuracyMeters: 12 });
  await client.stop();
  await client.stop();
  now = 61_000;
  await client.publish(fix(now));
  assert.equal(transmissions.length, 2);
  assert.deepEqual(calls, ["start", "one", "two", "clear:a"]);
});

test("stopping while the session is opening closes it without publishing GPS", async () => {
  const opening = deferred();
  const calls = [];
  const now = 40_000;
  const client = createCourierTrackingSession({
    start: () => opening.promise,
    send: async () => assert.fail("late payload unexpectedly sent"),
    clear: async (id) => { calls.push(id); },
    visible: () => true,
    now: () => now,
    delivered: () => assert.fail("late success unexpectedly reported"),
    failed: () => assert.fail("unexpected failure"),
  });
  const send = client.publish(fix(now));
  const stop = client.stop();
  opening.resolve({ sessionId: "ending" });
  await Promise.all([send, stop]);
  assert.deepEqual(calls, ["ending"]);
});

test("stop clears the old session while a previously authorized request is in flight", async () => {
  const sending = deferred();
  const calls = [];
  const now = 40_000;
  const client = createCourierTrackingSession({
    start: async () => ({ sessionId: "ending" }),
    send: () => { calls.push("sent"); return sending.promise; },
    clear: async (id) => { calls.push("clear:" + id); },
    visible: () => true,
    now: () => now,
    delivered: () => assert.fail("late success unexpectedly reported"),
    failed: () => assert.fail("unexpected failure"),
  });
  const send = client.publish(fix(now));
  await Promise.resolve();
  await client.stop();
  assert.deepEqual(calls, ["sent", "clear:ending"]);
  sending.resolve({ updatedAt: "ignored" });
  await send;
});

test("automatic GPS only opens sessions for eligible orders and revokes removed ones", async () => {
  const { createCourierTrackingGroup } = await import("../lib/courier-tracking-session.mjs");
  const events = [];
  const group = createCourierTrackingGroup((id) => {
    events.push(`open:${id}`);
    return {
      publish: async () => { events.push(`publish:${id}`); },
      stop: async () => { events.push(`revoke:${id}`); },
    };
  });
  group.publish(fix(30_000));
  assert.deepEqual(events, []);
  group.setEligible(["one", "two"]);
  group.publish(fix(30_000));
  group.setEligible(["two"]);
  group.publish(fix(40_000));
  group.stop();
  assert.deepEqual(events, [
    "open:one", "publish:one", "open:two", "publish:two",
    "revoke:one", "publish:two", "revoke:two",
  ]);
});

test("automatic GPS does not reopen a denied session and waits for cleanup before resuming", async () => {
  const { createCourierTrackingGroup } = await import("../lib/courier-tracking-session.mjs");
  const events = [];
  const clearing = deferred();
  const group = createCourierTrackingGroup((id) => {
    events.push(`open:${id}`);
    return { publish: async () => {}, stop: () => clearing.promise };
  });
  group.setEligible(["one", "two"]);
  group.publish(fix(30_000));
  group.reject("one");
  group.stop();
  group.publish(fix(40_000));
  assert.deepEqual(events, ["open:one", "open:two"]);
  clearing.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  group.publish(fix(50_000));
  assert.deepEqual(events, ["open:one", "open:two", "open:two"]);
});
