const rootDomain = "mazettofood.uz";
const platformRootDomain = "mazetto.uz";
const tenantApiHosts = new Set([
  "mazettofood.uz",
  "www.mazettofood.uz",
  "pos.mazettofood.uz",
]);

export function getMazettoFoodApiBaseUrl(hostname) {
  const normalizedHostname = hostname.toLowerCase().replace(/\.$/, "");
  return tenantApiHosts.has(normalizedHostname)
    ? "https://api.mazettofood.uz/api/v1"
    : null;
}

export function isMazettoFoodHost(hostname) {
  const normalizedHostname = hostname.toLowerCase().replace(/\.$/, "");
  return (
    normalizedHostname === rootDomain ||
    normalizedHostname.endsWith("." + rootDomain) ||
    normalizedHostname === platformRootDomain ||
    normalizedHostname.endsWith("." + platformRootDomain)
  );
}

export function resolveStaffRestBase({ hostname, production, desktop, configuredUrl }) {
  if (desktop && production) {
    const tenantApiBase = getMazettoFoodApiBaseUrl(hostname);
    if (tenantApiBase) return tenantApiBase;
  }

  if (isMazettoFoodHost(hostname)) return "/api/v1";
  if (desktop) return "http://127.0.0.1:7359/api/v1";
  return configuredUrl ?? "http://localhost:4000/api/v1";
}
