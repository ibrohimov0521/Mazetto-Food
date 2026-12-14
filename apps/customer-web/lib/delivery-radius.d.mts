export type DeliveryMapCenter = { latitude: number; longitude: number };
export type DeliveryMapTier = { maxKm: number; fee: number | string };
export function normalizeDeliveryRadius(
  coordinates?: DeliveryMapCenter | null,
  tiers?: readonly DeliveryMapTier[] | null,
  hardMaxKm?: number | null,
): {rings: {maxKm: number; fee: number | null}[]; maxKm: number | null; extentKm: number} | null;
