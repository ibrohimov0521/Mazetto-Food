import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeCourierTracking, TRACKING_FRESH_MS } from "../lib/courier-tracking.mjs";

const now = Date.parse("2026-12-06T20:00:00Z");
const point = { latitude: 41.32, longitude: 69.24, accuracyMeters: 15, updatedAt: new Date(now - 500).toISOString() };

test("tracking renders only valid fresh active points", () => {
  assert.deepEqual(sanitizeCourierTracking({ status: "active", location: point }, now), {
    status: "active", location: point,
  });
  for (const altered of [{ latitude: 180 }, { longitude: Infinity }, { updatedAt: "not a date" }]) {
    assert.deepEqual(sanitizeCourierTracking({ status: "active", location: { ...point, ...altered } }, now), {
      status: "unavailable", location: null,
    });
  }
});

test("tracking discards active coordinates that are too old or far in the future", () => {
  for (const offset of [-TRACKING_FRESH_MS, TRACKING_FRESH_MS + 1]) {
    const response = { status: "active", location: { ...point, updatedAt: new Date(now + offset).toISOString() } };
    assert.deepEqual(sanitizeCourierTracking(response, now), { status: "stale", location: null });
  }
});

test("waiting, stale, ended or unknown server states cannot disclose a pin", () => {
  for (const status of ["waiting", "stale", "ended", "unknown"]) {
    assert.deepEqual(sanitizeCourierTracking({ status, location: point }, now),
      { status: status === "unknown" ? "unavailable" : status, location: null });
  }
});

test("an active customer can get an ETA without geometry or previous stops", async () => {
  const { sanitizeTrackingEta } = await import("../lib/courier-tracking.mjs");
  assert.equal(sanitizeTrackingEta({ status: "active", etaSeconds: 123 }), 123);
  assert.equal(sanitizeTrackingEta({ status: "active", etaSeconds: 0 }), 0);
  for (const etaSeconds of [Infinity, -1, "120", 50000])
    assert.equal(sanitizeTrackingEta({ status: "active", etaSeconds }), null);
  assert.equal(sanitizeTrackingEta({ status: "stale", etaSeconds: 120 }), null);
});
