export function getMazettoFoodApiBaseUrl(hostname: string): string | null;
export function isMazettoFoodHost(hostname: string): boolean;

export function resolveStaffRestBase(options: {
  hostname: string;
  production: boolean;
  desktop: boolean;
  configuredUrl?: string | undefined;
}): string;
