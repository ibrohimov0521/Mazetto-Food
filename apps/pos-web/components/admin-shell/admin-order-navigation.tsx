"use client";

import { usePathname } from "next/navigation";
import { isAdminNavItemActive, resolveAdminNav } from "../../lib/admin-nav";
import { useAuth } from "../auth/auth-provider";
import { ButtonLink } from "../admin-ui/button";

export function AdminOrderNavigation() {
  const { user } = useAuth();
  const pathname = usePathname();
  const views = resolveAdminNav(user)
    .find((group) => group.id === "operations")
    ?.items.filter((item) =>
      item.href === "/admin/orders" || item.href === "/admin/online-orders",
    ) ?? [];
  if (views.length < 2) return null;

  return (
    <nav aria-label="Buyurtmalar ko‘rinishi" className="mb-4 flex flex-wrap gap-2">
      {[...views].reverse().map((item) => {
        const current = isAdminNavItemActive(item, pathname);
        return (
          <ButtonLink
            aria-current={current ? "page" : undefined}
            href={item.href}
            key={item.href}
            variant={current ? "primary" : "secondary"}
          >
            {item.label}
          </ButtonLink>
        );
      })}
    </nav>
  );
}
