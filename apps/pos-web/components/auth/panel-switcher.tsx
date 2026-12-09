"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef } from "react";
import { ChevronDown, LayoutGrid } from "lucide-react";
import { getAccessiblePanels, type AuthUser } from "../../lib/auth";

export function PanelSwitcher({
  user,
  variant = "light",
  className = "",
  staffMode = false,
  compact = false,
}: {
  user: AuthUser | null;
  variant?: "light" | "dark";
  className?: string;
  staffMode?: boolean;
  compact?: boolean;
}) {
  const pathname = usePathname();
  const disclosure = useRef<HTMLDetailsElement>(null);
  const navigationId = useId();
  useEffect(() => {
    if (!compact) return;
    function closeOutside(event: PointerEvent) {
      if (disclosure.current?.open && event.target instanceof Node &&
          !disclosure.current.contains(event.target)) disclosure.current.open = false;
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [compact]);
  const accessible = getAccessiblePanels(user);
  const hasTerminal = accessible.some((panel) => panel.href === "/pos");
  const panels = staffMode
    ? accessible
        .filter((panel) => panel.href !== "/shift" || !hasTerminal)
        .map((panel) =>
          panel.href === "/pos" ? { ...panel, title: "Kassa" } : panel,
        )
    : accessible;

  if (panels.length === 0 || (!compact && panels.length === 1)) return null;

  const isDark = variant === "dark";

  const navigation = (
    <nav
      aria-label="Ruxsat berilgan panellar"
      id={compact ? navigationId : undefined}
      className={[
        compact ? "mz-desktop-workspaces" : "mz-panel-nav mz-thin-scrollbar min-w-0 items-center gap-1.5 overflow-x-auto",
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

        const linkClassName = compact ? "mz-desktop-workspace-link" : [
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
            {...(compact ? { onClick: () => { if (disclosure.current) disclosure.current.open = false; } } : {})}
          >
            {panel.title}
          </Link>
        );
      })}
    </nav>
  );
  if (!compact) return navigation;
  return (
    <details className="mz-desktop-workspace-picker" ref={disclosure}
      onKeyDown={(event) => {
        if (event.key === "Escape" && disclosure.current?.open) {
          event.preventDefault();
          disclosure.current.open = false;
          disclosure.current.querySelector("summary")?.focus();
        }
      }}>
      <summary aria-controls={navigationId}>
        <LayoutGrid size={16} aria-hidden="true" />
        <span>Bo‘limlar</span>
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      {navigation}
    </details>
  );
}
