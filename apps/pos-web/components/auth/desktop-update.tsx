"use client";

import { Download, RefreshCw, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type UpdateStatus = Awaited<ReturnType<NonNullable<NonNullable<Window["mazettoDesktop"]>["updates"]>["getStatus"]>>;

export function DesktopUpdateBadge({ compact = false }: { compact?: boolean }) {
  const [isDesktop, setIsDesktop] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    const bridge = window.mazettoDesktop?.updates;
    setMounted(true);
    setIsDesktop(window.navigator.userAgent.includes("MAZETTO-Desktop/"));
    if (!bridge) return;
    let active = true;
    let receivedEvent = false;
    const unsubscribe = bridge.onStatus((next) => {
      receivedEvent = true;
      if (active) setStatus(next);
    });
    void bridge.getStatus().then((next) => {
      if (active && !receivedEvent) setStatus(next);
    }).catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const bridge = typeof window !== "undefined" ? window.mazettoDesktop?.updates : undefined;
  if (!mounted || (!isDesktop && !bridge)) return null;

  const currentState = status?.state ?? "idle";
  // Leave routine Desktop checks in Qurilma. Only show actionable updates here.
  if (compact && bridge && ["idle", "up-to-date", "disabled"].includes(currentState)) return null;
  if (!bridge || currentState === "disabled") {
    return <span className="shrink-0 rounded-mz-pill border border-white/20 px-2 py-1 text-[10px] font-semibold text-white/80">Yangilash mavjud emas</span>;
  }

  const isReady = currentState === "downloaded";
  const isAvailable = currentState === "available";
  const isDownloading = currentState === "downloading";
  const isChecking = currentState === "checking";
  const hasError = currentState === "error";
  const label = isReady ? "Yopish va o‘rnatish" : isDownloading ? (status?.percent == null ? "Yuklanmoqda" : `${status.percent}%`) : isChecking ? "Tekshirilmoqda" : isAvailable ? "Yuklab olish" : hasError ? "Qayta tekshirish" : "Yangilanishni tekshirish";
  const Icon = isReady ? RotateCw : isAvailable || isDownloading ? Download : RefreshCw;

  async function handleClick(): Promise<void> {
    if (!bridge || submitting.current || isDownloading || isChecking) return;
    submitting.current = true;
    setBusy(true);
    try {
      if (isReady) setStatus(await bridge.install());
      else if (isAvailable) setStatus(await bridge.download());
      // An update error must retry the native feed; never open an external download.
      else setStatus(await bridge.check());
    } catch {
      setStatus((current) => ({
        state: "error",
        version: current?.version ?? null,
        percent: null,
        message: "Yangilanish amalini bajarib bo‘lmadi. Qayta urinib ko‘ring.",
        checkedAt: current?.checkedAt ?? null,
      }));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <button
      aria-label={isReady ? "Yangilanishni o'rnatish" : label}
      className={`flex h-7 shrink-0 items-center gap-1 rounded-mz-pill border px-2 text-[10px] font-bold transition hover:bg-white/10 disabled:opacity-60 ${isReady ? "border-emerald-300/60 bg-emerald-300/15 text-emerald-100" : hasError ? "border-rose-300/60 bg-rose-300/10 text-rose-100" : "border-sky-300/50 bg-sky-300/10 text-sky-100"}`}
      disabled={busy || isDownloading || isChecking}
      onClick={() => void handleClick()}
      title={status?.message ?? (status?.version ? `Versiya ${status.version}` : "Yangilanishlarni tekshirish")}
      type="button"
    >
      <Icon aria-hidden="true" className={isChecking ? "animate-spin" : ""} size={13} />
      <span aria-live="polite">{label}</span>
    </button>
  );
}
