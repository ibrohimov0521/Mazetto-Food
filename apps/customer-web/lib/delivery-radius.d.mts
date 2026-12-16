export type DeliveryMapCenter = { latitude: number; longitude: number };
export type DeliveryMapTier = { maxKm: number; fee: number | string };
export function normalizeDeliveryRadius(
  coordinates?: DeliveryMapCenter | null,
  tiers?: readonly DeliveryMapTier[] | null,
  hardMaxKm?: number | null,
): {rings: {maxKm: number; fee: number | null}[]; maxKm: number | null; extentKm: number} | null;

export function deliveryPointCoverage(
  point?: DeliveryMapCenter | null,
  center?: DeliveryMapCenter | null,
  tiers?: readonly DeliveryMapTier[] | null,
  maxKm?: number | null,
): { inside: boolean; fee: number | null } | null;
