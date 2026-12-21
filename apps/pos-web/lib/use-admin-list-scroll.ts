"use client";

import { useEffect, useRef } from "react";

const lists = new Set([
  "/admin/orders", "/admin/online-orders", "/admin/products", "/admin/receipts",
  "/admin/staff", "/admin/payments", "/admin/shifts",
]);

/** Restore the prior list after a detail visit, without leaking state across accounts. */
export function useAdminListScroll(pathname: string, scope: string) {
  const state = useRef({ scope, previous: "", positions: new Map<string, number>() });
  useEffect(() => {
    if (!scope || scope !== state.current.scope) {
      state.current = { scope, previous: "", positions: new Map() };
    }
    if (!scope) return;
    const visits = state.current;
    const previous = visits.previous;
    visits.previous = pathname;
    if (!lists.has(pathname)) return;

    const saved = visits.positions.get(pathname) ?? 0;
    const sameArea = previous.startsWith(pathname + "/");
    const orderDetail = (pathname === "/admin/payments" || pathname === "/admin/online-orders") &&
      previous.startsWith("/admin/orders/");
    let frame = 0;
    let restoring = saved > 0 && (sameArea || orderDetail);
    function remember() {
      if (!restoring && window.location.pathname === pathname) {
        visits.positions.set(pathname, window.scrollY);
      }
    }
    function stopRestoring() {
      restoring = false;
      cancelAnimationFrame(frame);
    }
    if (restoring) {
      const deadline = performance.now() + 1400;
      const restore = () => {
        if (window.location.pathname !== pathname) return stopRestoring();
        const max = document.documentElement.scrollHeight - window.innerHeight;
        if (max >= saved - 2 || performance.now() > deadline) {
          window.scrollTo({ top: Math.min(saved, Math.max(0,max)), behavior:"instant" });
          stopRestoring();
        } else frame = requestAnimationFrame(restore);
      };
      frame = requestAnimationFrame(restore);
    }
    window.addEventListener("scroll", remember, { passive: true });
    document.addEventListener("pointerdown", remember, true);
    window.addEventListener("wheel", stopRestoring, { passive: true });
    window.addEventListener("touchstart", stopRestoring, { passive: true });
    return () => {
      stopRestoring();
      window.removeEventListener("scroll", remember);
      document.removeEventListener("pointerdown", remember, true);
      window.removeEventListener("wheel", stopRestoring);
      window.removeEventListener("touchstart", stopRestoring);
    };
  }, [pathname, scope]);
}
