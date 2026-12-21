export const GPS_FRESHNESS_MS: 30000;
export function gpsFreshnessRemaining(updatedAt: string | null | undefined, now?: number): number;
export function gpsTimestampRemaining(time: number, now?: number): number;
export function isCurrentGpsFix(updatedAt: string | null | undefined, newestFixAt: number): boolean;
