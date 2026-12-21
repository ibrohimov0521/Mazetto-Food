"use client";

import { useEffect, useRef } from "react";

// Only toggle the bars at the start and end of vertical scrolling.
export function usePageScrollChrome(view: string, menu: object | null) {
  const appRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const app = appRef.current;
    if (!app || !menu) return;
    let lastY = window.scrollY;
    let idle: number | undefined;
    let scrolling = false;
    function reveal() {
      window.clearTimeout(idle);
      if (!scrolling) return;
      scrolling = false;
      app?.removeAttribute("data-page-scrolling");
    }
    function onScroll() {
      const y = window.scrollY;
      if (y === lastY) return;
      lastY = y;
      if (!scrolling) {
        scrolling = true;
        app?.setAttribute("data-page-scrolling", "");
      }
      window.clearTimeout(idle);
      idle = window.setTimeout(reveal, 150);
    }
    // Start after the initial scroll restoration for this view.
    const frame = window.requestAnimationFrame(() => {
      lastY = window.scrollY;
      window.addEventListener("scroll", onScroll, { passive: true });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      reveal();
    };
  }, [view, menu]);
  return appRef;
}
