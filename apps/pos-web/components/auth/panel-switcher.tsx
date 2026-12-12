"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { getAccessiblePanels, type AuthUser } from "../../lib/auth";

export function PanelSwitcher({
  user,
  variant = "light",
  className = "",
  staffMode = false,
  desktopTabs = false,
  hideShiftShortcut = false,
  showSingle = false,
}: {
  user: AuthUser | null;
  variant?: "light" | "dark";
  className?: string;
  staffMode?: boolean;
  desktopTabs?: boolean;
  hideShiftShortcut?: boolean;
  showSingle?: boolean;
}) {
  const pathname = usePathname();
  const accessible = getAccessiblePanels(user);
  const hasTerminal = accessible.some((panel) => panel.href === "/pos");
  const panels = staffMode
    ? accessible
        .filter((panel) => panel.href !== "/shift" || (!hasTerminal && !hideShiftShortcut))
        .map((panel) =>
          panel.href === "/pos" ? { ...panel, title: "Kassa" } : panel,
        )
    : accessible;

  if (panels.length === 0 || (!desktopTabs && !showSingle && panels.length === 1)) return null;

  const isDark = variant === "dark";

  return (
    <nav
      aria-label="Ruxsat berilgan panellar"
      className={[
        desktopTabs ? "mz-desktop-workspaces" : "mz-panel-nav mz-thin-scrollbar min-w-0 items-center gap-1.5 overflow-x-auto",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {panels.map((panel) => {
        const isActive =
          pathname === panel.href ||
          (staffMode &&
            panel.href === "/pos" &&
            (pathname === "/shift" || pathname.startsWith("/pos/"))) ||
          (panel.href.startsWith("/admin") && pathname.startsWith("/admin"));

        const linkClassName = desktopTabs ? "mz-desktop-workspace-link" : [
          "inline-flex shrink-0 items-center gap-1.5 rounded-mz-control px-3 py-1.5 text-xs font-black transition",
          isDark
            ? isActive
              ? "bg-mz-primary text-mz-primary-fg"
              : "border border-mz-shell-border text-mz-shell-fg-muted hover:bg-mz-shell-raised hover:text-mz-shell-fg"
            : isActive
              ? "bg-[#ffd52e] text-[#053f3a]"
              : "border border-emerald-100 bg-white text-emerald-900 hover:bg-emerald-50",
        ].join(" ");

        return (
          <Link
            aria-current={isActive ? "page" : undefined}
            className={linkClassName}
            href={panel.href}
            key={panel.href}
          >
            {panel.title}
          </Link>
        );
      })}
    </nav>
  );
}
