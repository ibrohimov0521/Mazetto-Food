"use client";

import { CircleAlert, CircleCheck, Download, DownloadCloud, LoaderCircle, PackageCheck, RefreshCw, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type UpdateStatus = Awaited<ReturnType<NonNullable<NonNullable<Window["mazettoDesktop"]>["updates"]>["getStatus"]>>;

export function DesktopUpdateBadge() {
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

  const currentState = bridge ? status?.state ?? "idle" : "disabled";
  const isReady = currentState === "downloaded";
  const isAvailable = currentState === "available";
  const progress = typeof status?.percent === "number" && Number.isFinite(status.percent)
    ? Math.round(Math.min(100, Math.max(0, status.percent)))
    : null;
  const appearances = {
    idle: { Icon: RefreshCw, label: "Yangilanishni tekshirish", tone: "neutral" },
    checking: { Icon: LoaderCircle, label: "Yangilanish tekshirilmoqda", tone: "neutral" },
    available: { Icon: Download, label: "Yuklab olish", tone: "download" },
    downloading: { Icon: DownloadCloud, label: progress === null ? "Yangilanish yuklanmoqda" : `${progress}%`, tone: "download" },
    downloaded: { Icon: PackageCheck, label: "Yangilanishni o'rnatish", tone: "success" },
    "up-to-date": { Icon: CircleCheck, label: "Yangilanishni tekshirish", tone: "success" },
    error: { Icon: CircleAlert, label: "Qayta tekshirish", tone: "error" },
    disabled: { Icon: WifiOff, label: "Yangilash mavjud emas", tone: "neutral" },
  } as const;
  const { Icon, label, tone } = appearances[currentState];
  const blocked = currentState === "disabled" || currentState === "checking" || currentState === "downloading";
  const info = currentState === "up-to-date" ? "Ilova yangilangan" :
    currentState === "downloaded" ? "Ilova yopiladi va o'rnatish boshlanadi" :
    currentState === "downloading" && progress !== null ? `Yangilanish yuklanmoqda: ${progress}%` : label;
  const title = [info, status?.version ? `Versiya ${status.version}` : null, status?.message]
    .filter(Boolean).join(" · ");

  async function handleClick(): Promise<void> {
    if (!bridge || submitting.current || blocked) return;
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
      aria-label={label}
      className="mz-desktop-round-control mz-desktop-update-button"
      data-update-state={currentState}
      data-tone={tone}
      disabled={busy || blocked}
      onClick={() => void handleClick()}
      title={title}
      type="button"
    >
      {currentState === "downloading" && progress !== null && (
        <svg aria-hidden="true" className="mz-desktop-update-progress" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="16.5" pathLength="100" strokeDasharray={`${progress} 100`} />
        </svg>
      )}
      <Icon aria-hidden="true" className={currentState === "checking" ? "motion-safe:animate-spin" : undefined} size={17} />
      <span className="sr-only" role="status">{info}</span>
    </button>
  );
}
