export function normalizeDeliveryRadius(coordinates, tiers, hardMaxKm) {
  if (!coordinates || !Number.isFinite(coordinates.latitude) ||
      !Number.isFinite(coordinates.longitude) || Math.abs(coordinates.latitude) > 90 ||
      Math.abs(coordinates.longitude) > 180 ||
      (coordinates.latitude === 0 && coordinates.longitude === 0)) return null;

  const hardMax = Number.isFinite(hardMaxKm) && hardMaxKm > 0 ? hardMaxKm : null;
  const byDistance = new Map();
  for (const tier of Array.isArray(tiers) ? tiers : []) {
    const { maxKm, fee } = tier ?? {};
    if (typeof maxKm !== "number" || !Number.isFinite(maxKm) || maxKm <= 0 ||
        (hardMax !== null && maxKm > hardMax)) continue;
    const feeAmount = typeof fee === "number" || (typeof fee === "string" && fee.trim()) ? Number(fee) : NaN;
    if (!Number.isFinite(feeAmount) || feeAmount < 0) continue;
    byDistance.set(maxKm, feeAmount);
  }
  const rings = [...byDistance.entries()].sort((a, b) => a[0] - b[0])
    .map(([maxKm, fee]) => ({ maxKm, fee }));
  if (hardMax !== null && !byDistance.has(hardMax)) rings.push({ maxKm: hardMax, fee: null });
  const extentKm = rings.at(-1)?.maxKm;
  if (extentKm === undefined) return null;
  return { rings, maxKm: hardMax, extentKm };
}

// Match the server's straight-line distance and boundary tolerance for the preview.
export function deliveryPointCoverage(point, center, tiers, maxKm) {
  if (!point || !center || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
      Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) return null;
  const coverage = normalizeDeliveryRadius(center, tiers, maxKm);
  if (!coverage) return null;

  const rad = Math.PI / 180;
  const latitude = (point.latitude - center.latitude) * rad;
  const longitude = (point.longitude - center.longitude) * rad;
  const a = Math.max(0, Math.min(1, Math.sin(latitude / 2) ** 2 +
    Math.sin(longitude / 2) ** 2 * Math.cos(point.latitude * rad) * Math.cos(center.latitude * rad)));
  const km = 2 * 6371 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  if (coverage.maxKm !== null && km > coverage.maxKm + 1e-9) return { inside: false, fee: null };

  const ring = coverage.rings.find((item) => km <= item.maxKm + 1e-9);
  return coverage.maxKm !== null || ring ? { inside: true, fee: ring?.fee ?? null } : null;
}
