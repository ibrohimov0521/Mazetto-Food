import { GPS_FRESHNESS_MS, gpsTimestampRemaining } from "@mazetto/ui/gps-freshness";

export const TRACKING_FRESH_MS = GPS_FRESHNESS_MS;
export const TRACKING_ACTIVE_POLL_MS = 8_000;
export const TRACKING_WAIT_POLL_MS = 15_000;
export const TRACKING_REQUEST_TIMEOUT_MS = 12_000;

/** Read timestamp, not position, from an authorized response confirming a prior fix.
 * @param {unknown} value @param {number} now
 */
export function staleCourierFixTimestamp(value, now) {
  if (!value || typeof value !== "object" || !("status" in value)) return null;
  const fix = value.status === "stale" && "lastFixAt" in value ? value.lastFixAt
    : value.status === "active" && "location" in value && value.location &&
      typeof value.location === "object" && "updatedAt" in value.location ? value.location.updatedAt : null;
  if (typeof fix !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(fix)) return null;
  const time = Date.parse(fix);
  return Number.isFinite(time) && now - time >= TRACKING_FRESH_MS ? fix : null;
}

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
  if (!gpsTimestampRemaining(update, now)) {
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

/** Validate the customer-owned pin independently of the separately expiring courier signal.
 * @param {unknown} value
 */
export function sanitizeTrackingDestination(value) {
  if (!value || typeof value !== "object" || !("status" in value) ||
      !["waiting", "stale", "active"].some((status) => status === value.status) ||
      !("destination" in value) || !value.destination ||
      typeof value.destination !== "object") return null;
  const { latitude, longitude } = /** @type {{latitude?: unknown, longitude?: unknown}} */ (value.destination);
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** Read only validated routes from the tracking endpoint; The API returns normalized Leaflet coordinates, lat/lon.
 * @param {unknown} value
 */
export function sanitizeTrackingRoute(value) {
  if (!value || typeof value !== "object" || !("status" in value) || value.status !== "active" ||
      !("route" in value) || !value.route || typeof value.route !== "object") return null;
  const { geometry, durationSeconds, distanceMeters } =
    /** @type {{geometry?: unknown, durationSeconds?: unknown, distanceMeters?: unknown}} */ (value.route);
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds) || durationSeconds <= 0 ||
      typeof distanceMeters !== "number" || !Number.isFinite(distanceMeters) || distanceMeters <= 0 ||
      !Array.isArray(geometry) || geometry.length < 2 || geometry.length > 5000) return null;
  /** @type {[number, number][]} */
  const line = [];
  for (const pair of geometry) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [latitude, longitude] = pair;
    if (typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
        typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90) return null;
    line.push([latitude, longitude]);
  }
  return { line, durationSeconds, distanceMeters };
}

/** Read just the viewer's own estimate, never the staff itinerary.
 * @param {unknown} value
 */
export function sanitizeTrackingEta(value) {
  if (!value || typeof value !== "object" || !("status" in value) ||
      value.status !== "active" || !("etaSeconds" in value)) return null;
  const eta = value.etaSeconds;
  return typeof eta === "number" && Number.isFinite(eta) && eta >= 0 && eta <= 14400 ? eta : null;
}
