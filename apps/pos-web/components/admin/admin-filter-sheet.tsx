"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../admin-ui/button";

export function AdminFilterSheet({
  children,
  count,
  title = "Filtrlar",
}: {
  children: ReactNode;
  count: number;
  title?: string;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const panel = dialog.current;
    if (!panel || panel.open) return;
    panel.showModal();
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => { if (desktop.matches) panel.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    closeOnDesktop();
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      document.body.style.overflow = originalOverflow;
      if (panel.open) panel.close();
    };
  }, [open]);

  return (
    <div className="md:hidden" ref={controls}>
      <Button
        aria-label={count > 0 ? `Filtr (${count})` : "Filtr"}
        aria-controls={id}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="admin-list-filter-trigger"
        variant="ghost"
        onClick={() => setOpen(true)}
      >
        Filtr{count > 0 ? <span aria-hidden="true" className="admin-list-filter-count">{count}</span> : null}
      </Button>
      <dialog
        id={id}
        aria-labelledby={id + "-title"}
        className="admin-list-filter-sheet"
        ref={dialog}
        onClose={() => {
          setOpen(false);
          const trigger = controls.current?.querySelector("button");
          if (trigger?.getClientRects().length) trigger.focus({ preventScroll: true });
        }}
      >
        {open ? (
          <>
            <header className="admin-list-filter-heading">
              <h2 id={id + "-title"}>{title}</h2>
              <Button className="admin-list-filter-done" onClick={() => dialog.current?.close()}>
                Tayyor
              </Button>
            </header>
            {children}
          </>
        ) : null}
      </dialog>
    </div>
  );
}
