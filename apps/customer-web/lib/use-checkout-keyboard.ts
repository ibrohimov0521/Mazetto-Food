"use client";

import { useEffect, useState } from "react";

/** A virtual keyboard is different from the Telegram chrome or browser toolbar. */
export function useCheckoutKeyboard() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let width = window.innerWidth;
    let fullHeight = Math.max(window.innerHeight, viewport.height);
    let frame = 0;

    function update() {
      if (!viewport) return;
      const active = document.activeElement;
      const editing = active instanceof HTMLElement && active.matches(
        "textarea, [contenteditable='true'], input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([readonly])",
      );
      const height = viewport.height + viewport.offsetTop;
      if (width !== window.innerWidth) {
        width = window.innerWidth;
        fullHeight = Math.max(window.innerHeight, height);
      } else if (!editing && viewport.scale === 1) {
        fullHeight = Math.max(window.innerHeight, height);
      }
      setOpen(Boolean(editing && viewport.scale === 1 && fullHeight - height > 120));
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }

    viewport.addEventListener("resize", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      viewport.removeEventListener("resize", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      cancelAnimationFrame(frame);
    };
  }, []);

  return open;
}
