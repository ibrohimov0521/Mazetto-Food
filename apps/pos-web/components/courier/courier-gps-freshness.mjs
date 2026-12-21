export const GPS_FRESHNESS_MS = 30_000;

/** Use the time of the fix, not the arrival time of the HTTP response. */
export function gpsFreshnessRemaining(updatedAt, now = Date.now()) {
  const time = Date.parse(updatedAt ?? "");
  if (!Number.isFinite(time) || time - now > GPS_FRESHNESS_MS) return 0;
  return Math.max(0, Math.min(GPS_FRESHNESS_MS, time + GPS_FRESHNESS_MS - now));
}

export function isCurrentGpsFix(updatedAt, newestFixAt) {
  const time = Date.parse(updatedAt ?? "");
  return Number.isFinite(time) && time >= newestFixAt;
}
