// Fresh server-rendered data should not trigger a second full catalogue download
// during first paint. If the source timestamp is absent, retain the quick check.
export const PUBLIC_CATALOG_MAX_AGE_MS = 45_000;
export const PUBLIC_CATALOG_MIN_REFRESH_MS = 2500;

export function catalogRefreshDelay(checkedAt, now) {
  if (!Number.isFinite(checkedAt) || checkedAt <= 0 || checkedAt > now + 5_000) return PUBLIC_CATALOG_MIN_REFRESH_MS;
  return Math.min(PUBLIC_CATALOG_MAX_AGE_MS, Math.max(PUBLIC_CATALOG_MIN_REFRESH_MS, checkedAt + PUBLIC_CATALOG_MAX_AGE_MS - now));
}

export function scheduleCatalogRefresh(checkedAt, refresh, env = globalThis) {
  const now = env.Date.now();
  const due = now + catalogRefreshDelay(checkedAt, now);
  let complete = false;
  let timer;
  function finish() {
    if (complete || env.document.visibilityState === "hidden") return;
    const remaining = due - env.Date.now();
    env.clearTimeout(timer);
    if (remaining > 0) {
      timer = env.setTimeout(finish, remaining);
      return;
    }
    complete = true;
    env.document.removeEventListener("visibilitychange", finish);
    refresh();
  }
  timer = env.setTimeout(finish, due - now);
  env.document.addEventListener("visibilitychange", finish);
  return () => {
    complete = true;
    env.clearTimeout(timer);
    env.document.removeEventListener("visibilitychange", finish);
  };
}
