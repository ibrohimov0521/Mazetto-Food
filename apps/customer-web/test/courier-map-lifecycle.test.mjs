import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeTrackingDestination, sanitizeTrackingRoute, sanitizeCourierTracking, staleCourierFixTimestamp, TRACKING_FRESH_MS } from "../lib/courier-tracking.mjs";
const now = Date.parse("2026-12-07T12:00:00Z");
const destination = { latitude: 41.24, longitude: 69.22 };
test("waiting or stale keeps only the verified destination, never a courier marker", () => {
  for (const status of ["waiting", "stale"]) {
    const response = { status, destination, location: { ...destination, updatedAt: new Date(now).toISOString() } };
    assert.deepEqual(sanitizeTrackingDestination(response), destination);
    assert.deepEqual(sanitizeCourierTracking(response, now), { status, location: null });
  }
});
test("ended/unknown responses and invalid destinations cannot expose a map pin", () => {
  for (const value of [
    { status: "ended", destination },
    { status: "forbidden", destination },
    { status: "waiting" },
    { status: "waiting", destination: { latitude: 91, longitude: 69 } },
    { status: "active", destination: { latitude: "41.24", longitude: 69 } },
  ]) assert.equal(sanitizeTrackingDestination(value), null);
});
test("a courier point expires at exactly thirty seconds while destination can remain", () => {
  assert.equal(TRACKING_FRESH_MS, 30_000);
  const response = { status: "active", destination, location: { ...destination, updatedAt: new Date(now - 30_000).toISOString() } };
  assert.equal(sanitizeCourierTracking(response, now - 1).status, "active");
  assert.deepEqual(sanitizeCourierTracking(response, now), { status: "stale", location: null });
  assert.deepEqual(sanitizeTrackingDestination(response), destination);
});


test("ETA and route require a finite, active, complete provider response", () => {
  const geometry = [[41.25, 69.23], [41.26, 69.24]];
  const route = { geometry, durationSeconds: 420, distanceMeters: 2100 };
  assert.deepEqual(sanitizeTrackingRoute({ status: "active", route }), {
    line: geometry, durationSeconds: 420, distanceMeters: 2100,
  });
  for (const bad of [
    { status: "waiting", route },
    { status: "active" },
    { status: "active", route: { ...route, durationSeconds: Infinity } },
    { status: "active", route: { ...route, geometry: [[91, 69], [41.26, 69.24]] } },
    { status: "active", route: { ...route, geometry: [[41.26, 69.24]] } },
  ]) assert.equal(sanitizeTrackingRoute(bad), null);
});

test("only a timestamp from a confirmed prior GPS fix can survive expiration", () => {
  const stale = new Date(now - TRACKING_FRESH_MS).toISOString();
  const fresh = new Date(now - 2000).toISOString();
  assert.equal(staleCourierFixTimestamp({ status: "stale", lastFixAt: stale }, now), stale);
  assert.equal(staleCourierFixTimestamp({ status: "active", location: { ...destination, updatedAt: stale } }, now), stale);
  for (const response of [
    { status: "stale", lastFixAt: fresh },
    { status: "stale", lastFixAt: "yesterday" },
    { status: "stale", lastFixAt: new Date(now + 60000).toISOString() },
    { status: "waiting", lastFixAt: stale },
    { status: "ended", lastFixAt: stale },
    { status: "stale", location: { ...destination, updatedAt: stale } },
  ]) assert.equal(staleCourierFixTimestamp(response, now), null);
});
