"use client";

import { Download, RefreshCw, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../admin-ui/button";

type UpdateStatus = {
  state: "disabled" | "idle" | "checking" | "available" | "downloading" | "downloaded" | "up-to-date" | "error";
  version: string | null;
  percent: number | null;
  message: string | null;
  checkedAt: string | null;
};

export function DesktopUpdateControls() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const bridge = window.mazettoDesktop?.updates;
    if (!bridge) return;
    void bridge.getStatus().then(setStatus).catch(() => undefined);
    return bridge.onStatus(setStatus);
  }, []);

  const bridge = typeof window !== "undefined" ? window.mazettoDesktop?.updates : undefined;
  if (!bridge || status?.state === "disabled") return null;
  const state = status?.state ?? "idle";
  const percent = status?.percent ?? 0;
  const showDownload = state === "available";
  const showInstall = state === "downloaded";
  const message = state === "available" ? "Yangi versiyani yuklab olish mumkin."
    : state === "downloading" ? "O‘rnatgich yuklanmoqda."
    : state === "downloaded" ? "O‘rnatgich tayyor. Ilova yopiladi va Windows o‘rnatish oynasi ochiladi."
    : state === "up-to-date" ? "Oxirgi versiya o‘rnatilgan."
    : state === "checking" ? "Yangilanish tekshirilmoqda."
    : status?.message ?? "Yangilanishni tekshirish mumkin.";

  async function run(action: () => Promise<UpdateStatus>) {
    setBusy(true);
    try {
      setStatus(await action());
    } catch {
      setStatus(current => ({
        state: "error",
        version: current?.version ?? null,
        percent: null,
        message: "Yangilanish amalini bajarib bo‘lmadi. Qayta urinib ko‘ring.",
        checkedAt: current?.checkedAt ?? null,
      }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-3 rounded-mz-card border border-mz-border bg-mz-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-mz-text">Ilova yangilanishi</h3>
        {status?.version ? <span className="rounded-mz-control bg-mz-surface-sunken px-2 py-1 text-xs font-semibold tabular-nums text-mz-text">{status.version}</span> : null}
      </div>
      <p aria-live="polite" className="text-sm text-mz-text-muted">{message}</p>
      {state === "downloading" ? (
        <div className="flex items-center gap-2">
          <progress aria-label="Yangilanish yuklanishi" className="h-2 min-w-0 flex-1 accent-mz-accent-strong" max={100} value={percent} />
          <span className="text-xs font-semibold tabular-nums">{percent}%</span>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || state === "downloading" || state === "checking" || showInstall} onClick={() => void run(bridge.check)} variant="ghost">
          <RefreshCw size={16} aria-hidden="true" />
          Tekshirish
        </Button>
        {showDownload ? (
          <Button isLoading={busy} onClick={() => void run(bridge.download)}>
            <Download size={16} aria-hidden="true" />
            Yuklash
          </Button>
        ) : null}
        {showInstall ? (
          <Button isLoading={busy} onClick={() => void run(bridge.install)}>
            <RotateCw size={16} aria-hidden="true" />
            Yopish va o‘rnatish
          </Button>
        ) : null}
      </div>
    </section>
  );
}
