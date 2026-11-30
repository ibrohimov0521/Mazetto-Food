"use client";

import { useEffect } from "react";

const tabbable = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

export function useMobileDrawer(id: string, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const panel = document.getElementById(id);
    if (!panel) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    if (desktop.matches) {
      close();
      return;
    }

    const trigger = document.querySelector<HTMLButtonElement>(
      `button[aria-controls="${id}"][aria-expanded="true"]`,
    );
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.querySelector<HTMLElement>("[data-drawer-close]")?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
      if (event.key !== "Tab" || !panel) return;
      const nodes = [...panel.querySelectorAll<HTMLElement>(tabbable)]
        .filter((node) => node.tabIndex >= 0 && node.getClientRects().length);
      const first = nodes[0];
      const last = nodes.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    function onDesktop(event: MediaQueryListEvent) {
      if (event.matches) close();
    }

    document.addEventListener("keydown", onKeyDown);
    desktop.addEventListener("change", onDesktop);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      desktop.removeEventListener("change", onDesktop);
      if (!desktop.matches && trigger?.isConnected) trigger.focus();
    };
  }, [id, open, close]);
}
