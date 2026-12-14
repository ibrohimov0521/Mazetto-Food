const restaurantRootDomain = "mazettofood.uz";
const platformRootDomain = "mazetto.uz";
const customerWebHosts = new Set(["mazettofood.uz", "www.mazettofood.uz"]);

export function getMazettoFoodCustomerApiBaseUrl(hostname) {
  const normalizedHostname = hostname.trim().toLowerCase().replace(/\.$/, "");
  return customerWebHosts.has(normalizedHostname)
    ? "https://api.mazettofood.uz/api/v1"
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
// itself loads. Route their authenticated requests through the existing Next API
// rewrite. Ordinary storefront requests keep their existing API host.
export function resolveCustomerApiRequestUrl(path, defaultBaseUrl) {
  if (/^\/telegram\/mini-app\/(?:menu|profile\/marketing|cart(?:\/(?:view|quantity))?|checkout\/(?:options|quote|confirm|orders|order|tracking))$/.test(path)) {
    return "/api/v1" + path;
  }
  return defaultBaseUrl + path;
}
