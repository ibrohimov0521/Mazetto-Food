const ownTvRelease = "https://media.mazettofood.uz/tv6.apk?v=106";
const previousOwnUrls = new Set([
  "https://media.mazettofood.uz/tv.apk",
  "https://media.mazettofood.uz/tv5.apk",
  "https://media.mazettofood.uz/tv6.apk",
]);

/** @param {string | undefined} href */
export function configuredTvApkUrl(href) {
  if (!href) return null;
  if (/^\/(?![/\\])[^\\\s?#]+\.apk$/i.test(href)) return href;
  try {
    const url = new URL(href);
    // Only the exact previous first-party build arguments migrate.
    // The version query avoids a cached pre-release 404 for the new APK.
    if (previousOwnUrls.has(url.href)) return ownTvRelease;
    return url.protocol === "https:" && !url.username && !url.password && url.pathname.endsWith(".apk") ? url.href : null;
  } catch {
    return null;
  }
}
