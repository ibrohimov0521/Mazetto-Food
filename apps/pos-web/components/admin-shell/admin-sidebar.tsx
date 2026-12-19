"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  type AdminNavItem,
  isAdminNavItemActive,
  resolveAdminNav,
} from "../../lib/admin-nav";
import { Icon } from "../admin-ui/icon";
import { getPrimaryRedirect, hasPermission, type AuthUser } from "../../lib/auth";
import { adminNavPinKey, adminNavPinLimit, resolveAdminNavPins } from "../../lib/admin-nav-pins";
import { AdminDownloads } from "./admin-downloads";

/*
 * Admin sidebar — to'q teal qobiq.
 *
 * O'lchamlar AdminLTE 4 dan (docs/admin-redesign/01-adminlte4/):
 *   - kenglik 264px, mini 72px
 *   - `lg` (1024px) dan pastda off-canvas + overlay
 *   - animatsiya `width` emas, `transform`/`min-max-width` bo'yicha
 *
 * Menyu permission bo'yicha filtrlanadi (lib/admin-nav.ts), lekin bu FAQAT UX —
 * har bir route o'zining PermissionGuard'iga ega.
 */

const pinsEvent = "mazetto:admin-nav-pins";
function subscribePins(change: () => void) {
  window.addEventListener("storage", change);
  window.addEventListener(pinsEvent, change);
  return () => {
    window.removeEventListener("storage", change);
    window.removeEventListener(pinsEvent, change);
  };
}
const noPins = () => "";

function SidebarItem({
  item, active, collapsed, onNavigate,
}: {
  item: AdminNavItem;
  active: boolean;
  collapsed: boolean;
  onNavigate: () => void;
}) {
  return (
    <Link
      aria-current={active ? "page" : undefined}
      data-mz-sidebar-action
      className={[
        "relative flex min-h-11 items-center gap-2.5 rounded-mz-control px-2.5 py-2 text-[13px] transition",
        collapsed ? "justify-center" : "",
        active ? "font-semibold text-mz-white" : "font-medium text-mz-shell-fg-muted",
      ].join(" ")}
      href={item.href}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
    >
      {active ? <span aria-hidden="true" className="absolute inset-y-1.5 start-0 w-[3px] rounded-r-mz-pill bg-mz-primary" /> : null}
      <Icon className="h-[18px] w-[18px] shrink-0" name={item.icon} />
      <span className={collapsed ? "sr-only" : "min-w-0 break-words leading-tight"}>{item.label}</span>
    </Link>
  );
}

export function AdminSidebar({
  user,
  isMobileOpen,
  isCollapsed,
  onNavigate,
}: {
  user: AuthUser | null;
  isMobileOpen: boolean;
  isCollapsed: boolean;
  onNavigate: () => void;
}) {
  const pathname = usePathname();
  const [runtime, setRuntime] = useState<"desktop" | "android" | "mobile" | "browser" | null>(null);

  useEffect(() => {
    const ua = window.navigator.userAgent;
    const compact = window.matchMedia("(max-width: 1023px)");
    const touch = window.matchMedia("(pointer: coarse)");
    const classify = () => setRuntime(window.mazettoDesktop || ua.includes("MAZETTO-Desktop/") ? "desktop"
      : ua.includes("MazettoStaffAndroid/") ? "android"
        : /Android|Mobile|iPhone|iPad/i.test(ua) || touch.matches || compact.matches
          ? "mobile" : "browser");
    classify();
    compact.addEventListener("change", classify);
    touch.addEventListener("change", classify);
    return () => {
      compact.removeEventListener("change", classify);
      touch.removeEventListener("change", classify);
    };
  }, []);
  const groups = useMemo(() => resolveAdminNav(user), [user]);
  const activeGroup = groups.find((group) => group.items.some((item) => isAdminNavItemActive(item, pathname)));
  const activeGroupId = activeGroup?.id ?? null;
  const activeItem = activeGroup?.id === "home" ? undefined : activeGroup?.items.find((item) => isAdminNavItemActive(item, pathname));
  const allowedItems = groups.flatMap(({ items }) => items);
  const userStart = user ? getPrimaryRedirect(user) : null;
  const logoHref = allowedItems.find(({ href }) => href === userStart)?.href ?? allowedItems[0]?.href ?? "/admin/dashboard";
  const pinKey = adminNavPinKey(user);
  const serialized = useSyncExternalStore(subscribePins, () => {
    try { return pinKey ? localStorage.getItem(pinKey) ?? "" : ""; } catch { return ""; }
  }, noPins);
  const pins = useMemo(() => resolveAdminNavPins(serialized, groups), [serialized, groups]);
  const activePinned = pins.some(({ href }) => href === activeItem?.href);
  const [pinNotice, setPinNotice] = useState("");
  const [openGroupIds, setOpenGroupIds] = useState<string[]>(() => activeGroupId ? [activeGroupId] : []);

  function toggleActivePin() {
    if (!pinKey || !activeItem || (!activePinned && pins.length >= adminNavPinLimit)) return;
    const paths = pins.map(({ href }) => href);
    try {
      localStorage.setItem(pinKey, JSON.stringify(activePinned ? paths.filter((href) => href !== activeItem.href) : [...paths, activeItem.href]));
      window.dispatchEvent(new Event(pinsEvent));
      setPinNotice(activePinned ? "Bo‘lim tezkor havolalardan olindi." : "Bo‘lim tezkor havolalarga qo‘shildi.");
    } catch {
      setPinNotice("Bu brauzerda tezkor havolani saqlab bo‘lmadi.");
    }
  }

  // Sahifa almashtirilganda foydalanuvchi joylashgan guruh doim ko'rinadi.
  useEffect(() => {
    if (!activeGroupId) {
      return;
    }

    setOpenGroupIds((current) =>
      current.includes(activeGroupId) ? current : [...current, activeGroupId],
    );
  }, [activeGroupId]);

  function toggleGroup(groupId: string): void {
    setOpenGroupIds((current) =>
      current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId],
    );
  }

  return (
    <aside
      aria-label="Admin navigatsiyasi"
      role={isMobileOpen ? "dialog" : undefined}
      aria-modal={isMobileOpen || undefined}
      id="admin-sidebar"
      className={[
        "mz-shell-surface mz-sidebar-transition mz-thin-scrollbar",
        "fixed inset-y-0 left-0 flex flex-col overflow-y-auto",
        "bg-mz-shell text-mz-shell-fg",
        "lg:visible lg:translate-x-0",
        isMobileOpen ? "visible translate-x-0" : "invisible -translate-x-full",
      ].join(" ")}
      style={{
        width: isCollapsed ? "var(--mz-sidebar-mini-w)" : "var(--mz-sidebar-w)",
        minWidth: isCollapsed
          ? "var(--mz-sidebar-mini-w)"
          : "var(--mz-sidebar-w)",
        zIndex: "var(--mz-z-sidebar)",
      }}
    >
      <div
        className="mz-admin-sidebar-brand flex shrink-0 items-center justify-between border-b border-mz-shell-border px-3"
        style={{ height: "var(--mz-header-h)" }}
      >
        <Link
          aria-label="Mazetto Food boshqaruv paneli"
          className={`flex min-w-0 items-center ${isCollapsed ? "justify-center" : "justify-start"}`}
          href={logoHref}
          onClick={onNavigate}
        >
          <img
            alt="Mazetto Food"
            className={
              isCollapsed
                ? "h-8 w-8 rounded-mz-control object-cover"
                : "h-[38px] w-[154px] object-contain"
            }
            height={isCollapsed ? 32 : 38}
            src={
              isCollapsed
                ? "/brand/mazetto-m-icon-192-v2.png"
                : "/brand/header-logo.webp"
            }
            width={isCollapsed ? 32 : 154}
          />
        </Link>
        {isMobileOpen ? (
          <button aria-label="Menyuni yopish" className="grid size-11 place-items-center rounded-mz-control lg:hidden" data-mz-sidebar-action data-drawer-close onClick={onNavigate} type="button">
            <Icon name="close" />
          </button>
        ) : null}
      </div>

      <nav aria-label="Boshqaruv bo‘limlari" className="flex-1 px-2 py-3">
        {pinKey && (pins.length > 0 || activeItem) ? (
          <section aria-label="Tezkor bo‘limlar" className="mb-2 border-b border-mz-shell-border pb-2">
            {!isCollapsed && pins.length ? <p className="px-2.5 text-xs font-semibold text-mz-shell-fg-muted">Tezkor bo‘limlar</p> : null}
            {pins.map((item) => <SidebarItem key={item.href} item={item} active={false} collapsed={isCollapsed} onNavigate={onNavigate} />)}
            {activeItem ? (
              <button
                aria-label={activePinned ? activeItem.label + " — tezkor bo‘limdan olish" : activeItem.label + " — tezkor bo‘limga qo‘shish"}
                aria-pressed={activePinned}
                className={`flex min-h-11 w-full items-center gap-2 rounded-mz-control px-2.5 text-start text-xs font-medium text-mz-shell-fg-muted disabled:opacity-60 ${isCollapsed ? "justify-center" : ""}`}
                data-mz-sidebar-action
                disabled={!activePinned && pins.length >= adminNavPinLimit}
                onClick={toggleActivePin}
                type="button"
              >
                <Icon className="size-4 shrink-0" name={activePinned ? "check" : "plusCircle"} />
                <span className={isCollapsed ? "sr-only" : ""}>{activePinned ? "Biriktirilgan" : pins.length >= adminNavPinLimit ? "4 ta tezkor bo‘lim biriktirilgan" : "Joriy bo‘limni biriktirish"}</span>
              </button>
            ) : null}
            <p aria-live="polite" className="sr-only">{pinNotice}</p>
          </section>
        ) : null}
        {groups.map((group) => {
          const isOpen = openGroupIds.includes(group.id);
          const containsActiveItem = group.id === activeGroupId;
          const direct = group.id === "home" || group.items.length === 1;
          const groupTarget = "admin-nav-" + group.id;
          return (
            <div className="mb-1.5 last:mb-0" key={group.id} data-mz-nav-group={group.id}>
              {direct ? null : !isCollapsed ? (
                <button
                  aria-controls={groupTarget}
                  aria-expanded={isOpen}
                  data-mz-sidebar-action
                  className={[
                    "flex min-h-9 w-full items-center justify-between gap-2 rounded-mz-control px-2.5 text-left text-[13px] font-semibold transition",
                    containsActiveItem ? "text-mz-shell-fg" : "text-mz-shell-fg-muted",
                  ].join(" ")}
                  onClick={() => toggleGroup(group.id)}
                  type="button"
                >
                  <span className="min-w-0 text-left leading-tight">{group.label}</span>
                  <Icon className={`h-3.5 w-3.5 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} name="chevronDown" />
                </button>
              ) : (
                <div aria-hidden="true" className="mx-3 my-2 border-t border-mz-shell-border" />
              )}
              <ul className={`space-y-0.5 ${!direct && !isCollapsed && !isOpen ? "hidden" : direct ? "" : "mt-1"}`} id={groupTarget}>
                {group.items.map((item) => (
                  <li key={item.href}>
                    <SidebarItem item={item} active={isAdminNavItemActive(item, pathname)} collapsed={isCollapsed} onNavigate={onNavigate} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      {hasPermission(user, "ADMIN_ACCESS") && (
        runtime === "android" ? (
          <p className="shrink-0 border-t border-mz-shell-border p-2 text-xs text-mz-shell-fg">
            APK yuklash uchun admin panelini Chrome yoki boshqa Android brauzerida oching.
          </p>
        ) : (runtime === "browser" || runtime === "mobile") && <AdminDownloads collapsed={isCollapsed} showWindows={runtime === "browser"} requireLink={runtime === "mobile"} />
      )}
    </aside>
  );
}
