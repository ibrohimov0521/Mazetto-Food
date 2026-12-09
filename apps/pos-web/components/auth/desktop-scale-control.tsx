"use client";

import { ZoomIn } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

type DisplayBridge = NonNullable<NonNullable<Window["mazettoDesktop"]>["display"]>;
type DisplayStatus = Awaited<ReturnType<DisplayBridge["getStatus"]>>;

export function DesktopScaleControl() {
  const [bridge, setBridge] = useState<DisplayBridge>();
  const [status, setStatus] = useState<DisplayStatus>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popupId = useId();

  useEffect(() => {
    setBridge(window.mazettoDesktop?.display);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && root.current?.contains(event.target as Node)) {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!bridge) return null;
  const desktop = bridge;

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setError(false);
    setPending(true);
    try {
      setStatus(await desktop.getStatus());
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  async function change(value: string) {
    setError(false);
    setPending(true);
    try {
      setStatus(await desktop.setScale(value === "auto" ? value : Number(value)));
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative shrink-0" ref={root}>
      <button
        ref={trigger}
        aria-label="Masshtab"
        aria-controls={open ? popupId : undefined}
        aria-expanded={open}
        className="flex h-8 min-w-8 items-center justify-center gap-1 rounded-mz-control px-1.5 text-xs font-semibold text-mz-shell-fg transition hover:bg-mz-shell-raised"
        title="Masshtab"
        type="button"
        onClick={() => void toggle()}
      >
        <ZoomIn size={16} aria-hidden="true" />
        <span className="hidden min-[540px]:inline">Masshtab</span>
      </button>
      {open && (
        <div id={popupId} className="absolute right-0 top-full mt-1.5 w-44 max-w-[calc(100vw-1rem)] rounded-mz-card border border-mz-border bg-mz-surface p-2 text-sm text-mz-text shadow-mz-overlay">
          <label className="grid gap-1">
            <span className="text-xs font-semibold">Ekran masshtabi</span>
            <select className="min-h-9 w-full rounded-mz-control border border-mz-border bg-mz-surface px-1.5" value={status?.value ?? "auto"} disabled={pending || !status} onChange={(event) => void change(event.target.value)}>
              {(status?.options ?? ["auto"]).map((option) => (
                <option key={option} value={option}>{option === "auto" ? "Ekranga moslash" : `${option}%`}</option>
              ))}
            </select>
          </label>
          {error && <p role="alert" className="mt-1 text-xs">Masshtab sozlanmadi. Qayta urinib ko‘ring.</p>}
        </div>
      )}
    </div>
  );
}
