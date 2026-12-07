export const TRACKING_FRESH_MS = 60_000;
export const TRACKING_ACTIVE_POLL_MS = 8_000;
export const TRACKING_WAIT_POLL_MS = 15_000;

/** @param {unknown} value @param {number} now */
export function sanitizeCourierTracking(value, now) {
  if (!value || typeof value !== "object" || !("status" in value)) {
    return { status: "unavailable", location: null };
  }
  if (value.status === "waiting" || value.status === "stale" || value.status === "ended") {
    return { status: value.status, location: null };
  }
  if (value.status !== "active" || !("location" in value) || !value.location ||
      typeof value.location !== "object") {
    return { status: "unavailable", location: null };
  }
  const { latitude, longitude, accuracyMeters, updatedAt } =
    /** @type {{ latitude?: unknown, longitude?: unknown, accuracyMeters?: unknown, updatedAt?: unknown }} */ (value.location);
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof updatedAt !== "string") {
    return { status: "unavailable", location: null };
  }
  const update = Date.parse(updatedAt);
  if (!Number.isFinite(update)) return { status: "unavailable", location: null };
  if (now - update >= TRACKING_FRESH_MS || update - now > TRACKING_FRESH_MS) {
    return { status: "stale", location: null };
  }
  return {
    status: "active",
    location: {
      latitude, longitude, updatedAt,
      ...(typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters) &&
          accuracyMeters >= 0 ? { accuracyMeters } : {}),
    },
  };
}
