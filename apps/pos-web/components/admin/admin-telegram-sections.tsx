"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { checkRouteAccess } from "../../lib/route-access";
import { useAuth } from "../auth/auth-provider";

const sections = [
  { href: "/admin/telegram", title: "Auditoriya" },
  { href: "/admin/telegram/campaigns", title: "Reklama natijalari" },
  { href: "/admin/notifications", title: "Yetkazish xatolari" },
];

export function AdminTelegramSections() {
  const pathname = usePathname();
  const { user } = useAuth();
  const allowed = sections.filter(({ href }) => checkRouteAccess(user, href) === "allowed");

  if (allowed.length < 2) return null;

  return (
    <nav aria-label="Telegram bo‘limlari" className="mb-3 flex min-w-0 flex-wrap gap-2">
      {allowed.map(({ href, title }) => {
        const active = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={
              "inline-flex min-h-11 min-w-0 items-center rounded-mz-control border px-3 py-2 text-sm font-semibold outline-offset-2 focus-visible:outline-2 " +
              (active
                ? "border-mz-accent-strong bg-mz-accent-strong text-mz-white"
                : "border-mz-border-strong bg-mz-surface text-mz-text hover:bg-mz-surface-sunken")
            }
          >
            {title}
          </Link>
        );
      })}
    </nav>
  );
}
