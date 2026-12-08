"use client";

import { useEffect, useState, type ReactNode } from "react";

export function FloatingFormActions({ children, busy = false }: {
  children: ReactNode;
  busy?: boolean;
}) {
  const [scrolling, setScrolling] = useState(false);

  useEffect(() => {
    let timeout: number | undefined;
    function onScroll(event: Event) {
      // Ignore scrolling inside textareas, dropdowns and modal dialogs.
      if (event.target !== document && event.target !== window) return;
      setScrolling(true);
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => setScrolling(false), 180);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return (
    <>
      <div aria-hidden="true" className="mz-admin-form-spacer" />
      <div
        aria-label="Forma amallari"
        className="mz-admin-form-actions"
        data-scrolling={scrolling && !busy ? "true" : undefined}
        role="group"
      >
        {children}
      </div>
    </>
  );
}
