export const PUBLIC_CATALOG_MAX_AGE_MS: number;
export const PUBLIC_CATALOG_MIN_REFRESH_MS: number;
export function catalogRefreshDelay(checkedAt: number | null | undefined, now: number): number;
export function scheduleCatalogRefresh(checkedAt: number | null | undefined, refresh: () => void): () => void;
