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
