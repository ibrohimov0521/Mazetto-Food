"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { roleLabels } from "../../lib/auth";
import type { AuthUser, MazettoRole } from "../../lib/auth";
import { Icon } from "../admin-ui/icon";
import { PanelSwitcher } from "./panel-switcher";
import { BranchScopeBadge } from "../admin-shell/branch-scope-badge";
import { DesktopScaleControl } from "./desktop-scale-control";
import { DesktopStatusBadge } from "./desktop-status";
import { DesktopUpdateBadge } from "./desktop-update";
import { OwnPasswordDialog } from "./own-password-dialog";
import { StaffAppearanceControl } from "./staff-appearance";

/*
 * Admin header — to'q teal, sticky.
 * Balandlik `--mz-header-h` (60px), z-index AdminLTE tartibidan (sidebar'dan past).
 *
 * Markazda rolga qarab filtrlangan tezkor havolalar turadi.
 *
 * "Chiqish" foydalanuvchi menyusi ichida: ilgari u header'da ochiq turardi,
 * ya'ni eng qaytarib bo'lmaydigan amal har bir admin sahifada eng bosiladigan
 * joyda edi.
 *
 * Global qidiruv ATAYLAB qo'shilmagan: backend'da qidiruv endpoint'i yo'q,
 * ishlamaydigan input esa bo'sh joydan yomonroq.
 */

function initialsOf(user: AuthUser | null): string {
  const email = user?.email;

  if (email) {
    const parts =
      email
        .split("@")[0]
        ?.split(/[._-]+/)
        .filter(Boolean) ?? [];
    const letters = parts.slice(0, 2).map((part) => part[0] ?? "");

    if (letters.length > 0) {
      return letters.join("").toUpperCase();
    }
  }

  const digits = user?.phone?.replace(/\D/g, "");

  return digits ? digits.slice(-2) : "MZ";
}

function primaryRoleLabel(user: AuthUser | null): string {
  const role = user?.roles.find(
    (candidate): candidate is MazettoRole => candidate in roleLabels,
  );

  return role ? roleLabels[role] : "Xodim";
}

export function PanelNavbar({
  user,
  isCollapsed,
  isMobileOpen,
  onToggleMobile,
  onToggleCollapse,
  onLogout,
  title,
  sidebarId = "admin-sidebar",
  hasSidebar = true,
  hasNavigation = true,
  className = "",
  inert,
  headerActions,
}: {
  user: AuthUser | null;
  isCollapsed: boolean;
  isMobileOpen: boolean;
  onToggleMobile: () => void;
  onToggleCollapse: () => void;
  onLogout: () => void;
  title?: string;
  sidebarId?: string;
  hasSidebar?: boolean;
  hasNavigation?: boolean;
  className?: string;
  inert?: boolean;
  headerActions?: ReactNode;
}) {

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isDesktopShell, setIsDesktopShell] = useState(false);
  useEffect(() => {
    setIsDesktopShell(Boolean(window.mazettoDesktop?.display || window.mazettoDesktop?.updates) || window.navigator.userAgent.includes("MAZETTO-Desktop/"));
  }, []);
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);

  // Tashqariga bosish va Escape menyuni yopadi.
  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    function handlePointerDown(event: MouseEvent): void {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMenuOpen]);

  return (
    <header
      inert={inert}
      data-cashier-header={headerActions ? true : undefined}
      data-desktop={isDesktopShell || undefined}
      className={`mz-shell-surface mz-panel-header sticky top-0 flex shrink-0 items-center gap-2 border-b border-mz-shell-border bg-mz-shell px-2 text-mz-shell-fg sm:px-3 ${className}`}
      style={{ height: "var(--mz-header-h)", zIndex: "var(--mz-z-header)" }}
    >
      {hasNavigation && (
        <button
          aria-controls={sidebarId}
          aria-expanded={isMobileOpen}
          aria-label={isMobileOpen ? "Menyuni yopish" : "Menyuni ochish"}
          className={`mz-panel-drawer-toggle grid size-11 shrink-0 place-items-center rounded-mz-control text-mz-shell-fg-muted transition hover:bg-mz-primary hover:text-mz-primary-fg ${hasSidebar ? "lg:hidden" : ""}`}
          title={isMobileOpen ? "Menyuni yopish" : "Menyuni ochish"}
          onClick={onToggleMobile}
          type="button"
        >
          <Icon name={isMobileOpen ? "close" : "menu"} />
        </button>
      )}

      {hasSidebar && (
        <button
          aria-controls={sidebarId}
          aria-label={isCollapsed ? "Menyuni kengaytirish" : "Menyuni yig'ish"}
          title={isCollapsed ? "Menyuni kengaytirish" : "Menyuni yig'ish"}
          aria-pressed={isCollapsed}
          className="hidden h-8 w-8 shrink-0 place-items-center rounded-mz-control text-mz-shell-fg-muted transition hover:bg-mz-primary hover:text-mz-primary-fg lg:grid"
          onClick={onToggleCollapse}
          type="button"
        >
          {isCollapsed ? (
            <PanelLeftOpen size={16} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={16} aria-hidden="true" />
          )}
        </button>
      )}

      {isDesktopShell && !hasSidebar && <span className="mz-desktop-sidebar-slot" aria-hidden="true" />}
      <div className="mz-panel-heading">
          <img
            className="mz-panel-logo"
            src="/brand/header-logo.webp"
            alt="Mazetto Food"
            width={154}
            height={38}
          />
          <img
            className="mz-panel-brand"
            src="/brand/mazetto-m-icon-192-v2.png"
            alt="Mazetto Food"
            width={28}
            height={28}
          />
          {!isDesktopShell && <h1>{title ?? "Boshqaruv"}</h1>}
      </div>

      {isDesktopShell ? (
        <>
          <h1 className="sr-only">{title ?? "Boshqaruv"}</h1>
          <PanelSwitcher desktopTabs user={user} staffMode hideShiftShortcut={Boolean(headerActions)} />
          <div className="mz-desktop-header-spacer min-w-0 flex-1" />
        </>
      ) : (
        <>
          <PanelSwitcher className={headerActions ? "mz-cashier-workspaces min-w-0 flex-1" : "hidden min-w-0 flex-1 xl:flex"} user={user} variant="dark" staffMode={Boolean(title)} hideShiftShortcut={Boolean(headerActions)} showSingle={Boolean(headerActions)} />
          <div className={headerActions ? "mz-cashier-header-spacer min-w-0 flex-1" : "min-w-0 flex-1 xl:hidden"} />
        </>
      )}

      {headerActions}
      <div className="mz-panel-runtime-status">
        <DesktopStatusBadge />
      </div>
      {isDesktopShell && <DesktopScaleControl />}
      <BranchScopeBadge user={user} desktop={isDesktopShell} />

      <DesktopUpdateBadge />
      <div className="relative shrink-0" ref={menuRef}>
        <button
          aria-label="Profil menyusi"
          title="Profil menyusi"
          aria-expanded={isMenuOpen}
          aria-controls={isMenuOpen ? menuId : undefined}
          className={isDesktopShell ? "mz-desktop-round-control mz-desktop-profile-button" :
            "flex h-8 items-center gap-1.5 rounded-mz-pill pl-1 pr-2 transition hover:bg-mz-shell-raised"}
          onClick={() => setIsMenuOpen((previous) => !previous)}
          type="button"
        >
          <span
            aria-hidden="true"
            className={isDesktopShell ? "text-xs font-black" :
              "grid h-7 w-7 shrink-0 place-items-center rounded-mz-pill bg-mz-primary text-[10px] font-black text-mz-primary-fg"}
          >
            {initialsOf(user)}
          </span>
          <span className={isDesktopShell ? "sr-only" : "hidden min-w-0 flex-col items-start leading-tight md:flex"}>
            <span className="max-w-[13rem] truncate text-xs font-semibold">
              {user?.email ?? user?.phone ?? "MAZETTO xodimi"}
            </span>
            <span className="text-[10px] font-medium tracking-wide text-mz-shell-fg-muted">
              {primaryRoleLabel(user)}
            </span>
          </span>
          {!isDesktopShell && <Icon className="h-4 w-4 text-mz-shell-fg-muted" name="chevronDown" />}
        </button>

        {isMenuOpen ? (
          <div
            className="absolute right-0 top-full mt-1.5 w-60 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-mz-card border border-mz-border bg-mz-surface shadow-mz-overlay"
            id={menuId}
            style={{ zIndex: "var(--mz-z-header)" }}
          >
            <div className="border-b border-mz-border px-3 py-2.5">
              <p className="truncate text-xs font-semibold text-mz-text">
                {user?.email ?? user?.phone ?? "MAZETTO xodimi"}
              </p>
              <p className="mt-0.5 text-xs text-mz-text-muted">
                {primaryRoleLabel(user)}
              </p>
            </div>
            {!isDesktopShell && (
              <PanelSwitcher className="border-b border-mz-border px-3 py-2 xl:hidden" user={user} variant="light" staffMode={Boolean(title)} hideShiftShortcut={Boolean(headerActions)} />
            )}
            <StaffAppearanceControl />
            <button
              className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-semibold text-mz-text transition hover:bg-mz-surface-sunken"
              onClick={() => {
                setIsMenuOpen(false);
                setIsPasswordOpen(true);
              }}
              type="button"
            >
              <Icon className="h-4 w-4" name="shield" />
              Parolni o'zgartirish
            </button>
            <button
              className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-semibold text-mz-danger transition hover:bg-mz-danger-bg"
              onClick={() => {
                setIsMenuOpen(false);
                onLogout();
              }}
              type="button"
            >
              <Icon className="h-4 w-4" name="logout" />
              Chiqish
            </button>
          </div>
        ) : null}
      </div>
      <OwnPasswordDialog isOpen={isPasswordOpen} onClose={() => setIsPasswordOpen(false)} />
    </header>
  );
}
