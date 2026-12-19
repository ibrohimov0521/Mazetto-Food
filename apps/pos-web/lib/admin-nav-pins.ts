import type { AdminNavGroup, AdminNavItem } from "./admin-nav";
import type { AuthUser } from "./auth";

export const adminNavPinLimit = 4;

export function adminNavPinKey(user: AuthUser | null): string | null {
  if (!user?.tenantId || !user.id) return null;
  return "mazetto.admin.pins.v1." + [user.tenantId, user.id, user.membershipId ?? ""].map(encodeURIComponent).join(":");
}

export function resolveAdminNavPins(serialized: string, groups: AdminNavGroup[]): AdminNavItem[] {
  // Pins may reference only currently permitted canonical route roots, not
  // customer/order URLs, queries, removed pages or privileged paths.
  if (serialized.length > 1024) return [];
  let input: unknown;
  try { input = JSON.parse(serialized); } catch { return []; }
  if (!Array.isArray(input)) return [];
  const allowed = new Map(groups.filter(({ id }) => id !== "home").flatMap(({ items }) => items.map(item => [item.href, item] as const)));
  const seen = new Set<string>();
  for (const href of input) {
    if (typeof href === "string" && allowed.has(href)) seen.add(href);
    if (seen.size === adminNavPinLimit) break;
  }
  return [...seen].flatMap(href => {
    const item = allowed.get(href);
    return item ? [item] : [];
  });
}
