"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "../auth/auth-provider";
import { ToastProvider } from "../admin-ui/toast";
import { AdminGlobalSearch, canUseAdminGlobalSearch } from "./admin-global-search";
import { AdminNavbar } from "./admin-navbar";
import { useMobileDrawer } from "../../lib/use-mobile-drawer";
import { useAdminListScroll } from "../../lib/use-admin-list-scroll";
import { KitchenOrderAlert } from "../kitchen/kitchen-order-alert";
import { AdminSidebar } from "./admin-sidebar";

const collapseStorageKey = "mazetto.admin.sidebar.collapsed";

/*
 * Admin qobig'i.
 *
 * Layout naqshi AdminLTE 4 dan (docs/admin-redesign/01-adminlte4/):
 *   - sidebar `fixed`, kontent `margin-left` bilan siljiydi
 *   - `lg` (1024px) dan pastda sidebar off-canvas + overlay
 *   - z-index: sidebar (1038) > overlay (1037) > header (1034)
 */

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAdminWorkspace = pathname === "/admin" || pathname.startsWith("/admin/");
  const { user, logout } = useAuth();
  useAdminListScroll(pathname, user ? JSON.stringify([user.id,user.tenantId,user.membershipId,user.branchId,user.credentialVersion]) : "");
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);

  useEffect(() => {
    try {
      setIsCollapsed(window.localStorage.getItem(collapseStorageKey) === "1");
    } catch {
      // localStorage bloklangan — yig'ilmagan holatda qolaveradi.
    }
  }, []);

  // Route o'zgarganda mobil menyu yopiladi.
  useEffect(() => {
    setIsMobileOpen(false);
  }, [pathname]);

  const closeMobile = useCallback(() => setIsMobileOpen(false), []);
  useMobileDrawer("admin-sidebar", isMobileOpen, closeMobile);

  const toggleCollapse = useCallback(() => {
    setIsCollapsed((previous) => {
      const next = !previous;

      try {
        window.localStorage.setItem(collapseStorageKey, next ? "1" : "0");
      } catch {
        // e'tiborsiz
      }

      return next;
    });
  }, []);

  return (
    <ToastProvider>
      <div data-mz-admin-shell={isAdminWorkspace ? "" : undefined} className="mz-admin min-h-dvh w-full overflow-x-clip bg-mz-canvas">
        <AdminSidebar
          isCollapsed={isCollapsed && !isMobileOpen}
          isMobileOpen={isMobileOpen}
          onNavigate={closeMobile}
          user={user}
        />

        {isMobileOpen ? (
          <button
            aria-hidden="true"
            tabIndex={-1}
            className="fixed inset-0 bg-mz-teal-950/50 lg:hidden"
            onClick={closeMobile}
            style={{ zIndex: "var(--mz-z-sidebar-overlay)" }}
            type="button"
          />
        ) : null}

        <div
          inert={isMobileOpen}
          className={[
            "mz-content mz-sidebar-transition flex min-h-dvh min-w-0 flex-col",
            isCollapsed ? "mz-content--mini" : "",
          ].join(" ")}
        >
          <AdminNavbar
            adminTools={isAdminWorkspace && user && canUseAdminGlobalSearch(user) ? (
              <AdminGlobalSearch key={JSON.stringify([user.id, user.tenantId, user.branchId, user.membershipId, user.credentialVersion, user.roles, user.permissions, user.tenantFeatures])} user={user} />
            ) : null}
            isCollapsed={isCollapsed}
            isMobileOpen={isMobileOpen}
            onLogout={() => void logout()}
            onToggleCollapse={toggleCollapse}
            onToggleMobile={() => setIsMobileOpen((previous) => !previous)}
            user={user}
          />

          <KitchenOrderAlert />
          <main data-mz-admin-controls={isAdminWorkspace ? "" : undefined} className="mz-admin-workspace w-full min-w-0 flex-1 bg-mz-surface px-2.5 py-2 sm:px-4 sm:py-3">
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
