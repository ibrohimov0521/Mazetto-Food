const restaurantRootDomain = "mazettofood.uz";
const platformRootDomain = "mazetto.uz";
const restaurantApiBase = "https://api.mazettofood.uz/api/v1";
const customerWebHosts = new Set(["mazettofood.uz", "www.mazettofood.uz"]);

export function getMazettoFoodCustomerApiBaseUrl(hostname) {
  const normalizedHostname = hostname.trim().toLowerCase().replace(/\.$/, "");
  return customerWebHosts.has(normalizedHostname)
    ? restaurantApiBase
    : null;
}

export function isMazettoFoodHost(hostname) {
  const normalizedHostname = hostname.trim().toLowerCase().replace(/\.$/, "");
  return (
    normalizedHostname === restaurantRootDomain ||
    normalizedHostname.endsWith("." + restaurantRootDomain) ||
    normalizedHostname === platformRootDomain ||
    normalizedHostname.endsWith("." + platformRootDomain)
  );
}

// Telegram WebViews can reject a cross-origin request even when the storefront
// itself loads. Use the existing Next API rewrite for code delivery too, so
// it needs no cross-origin preflight. Verification, refresh and logout must
// stay on the same API host as the customer's session cookie.
export function resolveCustomerApiRequestUrl(path, defaultBaseUrl) {
  if (path === "/customer/auth/request-code" && defaultBaseUrl === restaurantApiBase) {
    return "/api/v1" + path;
  }
  if (/^\/telegram\/mini-app\/(?:menu|profile\/marketing|cart(?:\/(?:view|quantity))?|checkout\/(?:options|quote|confirm|orders|order|tracking))$/.test(path)) {
    return "/api/v1" + path;
  }
  return defaultBaseUrl + path;
}
