"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "../auth/auth-provider";
import { ToastProvider } from "../admin-ui/toast";
import { AdminNavbar } from "./admin-navbar";
import { useMobileDrawer } from "../../lib/use-mobile-drawer";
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
  const { user, logout } = useAuth();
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
      <div className="mz-admin min-h-screen w-full max-w-full overflow-x-clip bg-mz-canvas">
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
            "mz-content mz-sidebar-transition flex min-h-screen min-w-0 flex-col",
            isCollapsed ? "mz-content--mini" : "",
          ].join(" ")}
        >
          <AdminNavbar
            isCollapsed={isCollapsed}
            isMobileOpen={isMobileOpen}
            onLogout={() => void logout()}
            onToggleCollapse={toggleCollapse}
            onToggleMobile={() => setIsMobileOpen((previous) => !previous)}
            user={user}
          />

          <KitchenOrderAlert />
          <main className="mx-auto w-full min-w-0 max-w-[1760px] flex-1 px-3 py-3 sm:px-4 sm:py-4">
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
