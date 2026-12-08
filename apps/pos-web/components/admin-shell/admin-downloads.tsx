"use client";

import { Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiRequestError, downloadAndroidPreview, SessionExpiredError } from "../../lib/api";
import { Icon } from "../admin-ui/icon";

const desktopUrl = "https://github.com/ibrohimov0521/Mazetto-Food/releases/latest/download/MAZETTO-Desktop-latest-x64.exe";
const apkFilename = "Mazetto-Staff-preview.apk";

const linkClass = "flex min-h-11 min-w-0 items-center gap-1.5 rounded-mz-control px-2 py-1.5 text-left text-xs font-semibold leading-tight text-mz-shell-fg-muted transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-mz-primary";

export function AdminDownloads({ collapsed, showWindows, requireLink }: { collapsed: boolean; showWindows: boolean; requireLink: boolean }) {
  const busy = useRef(false);
  const [phase, setPhase] = useState<"idle" | "pending" | "ready" | "error">("idle");
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => {
    if (downloadUrl) window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000);
  }, [downloadUrl]);
  const [errorMessage, setErrorMessage] = useState("");

  async function download() {
    if (busy.current) return;
    busy.current = true;
    setPhase("pending");
    setErrorMessage("");
    let objectUrl: string | undefined;
    try {
      const bytes = await downloadAndroidPreview();
      if (!mounted.current) return;
      objectUrl = URL.createObjectURL(bytes);
      if (requireLink) {
        // Mobile browsers need a fresh tap after the authenticated fetch.
        setDownloadUrl(objectUrl);
        objectUrl = undefined;
        setPhase("ready");
        return;
      }
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = apkFilename;
      document.body.append(link);
      try { link.click(); }
      finally { link.remove(); }
      setPhase("ready");
    } catch (error) {
      setPhase("error");
      setErrorMessage(error instanceof SessionExpiredError
        ? "Sessiya tugadi. Qaytadan kiring."
        : error instanceof ApiRequestError && error.status === 403
          ? "APK olish uchun admin ruxsati kerak."
          : error instanceof ApiRequestError && error.status === 503
            ? "Android sinov APK hozir mavjud emas."
            : "APK yuklanmadi. Internetni tekshirib, qayta urining.");
    } finally {
      busy.current = false;
      if (objectUrl) {
        const url = objectUrl;
        // Safari and Chromium may begin consuming the file after click returns.
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    }
  }

  const widthClass = collapsed ? "justify-center" : "";
  return (
    <section aria-label="Ilovalarni yuklab olish" className="shrink-0 border-t border-mz-shell-border p-2">
      <div className={`grid gap-1 ${!collapsed && showWindows ? "grid-cols-2" : "grid-cols-1"}`}>
        {showWindows && (
          <a
            aria-label="MAZETTO Desktop ilovasini yuklab olish"
            data-mz-sidebar-action
            className={`${linkClass} ${widthClass}`}
            href={desktopUrl}
            rel="noreferrer"
            target="_blank"
            title="Windows uchun MAZETTO Desktop"
          >
            <Icon className="size-4 shrink-0" name="monitor" />
            <span className={collapsed ? "sr-only" : "min-w-0"}>
              Windows
              <span className="block text-[10px] font-normal">Desktop</span>
            </span>
          </a>
        )}
        {downloadUrl ? (
          <a href={downloadUrl} download={apkFilename} data-mz-sidebar-action
            className={`${linkClass} ${widthClass}`}
            aria-label="Tayyor APK faylini saqlash">
            <Smartphone className="size-4 shrink-0" aria-hidden="true" />
            <span className={collapsed ? "sr-only" : "min-w-0"}>APK faylini saqlash</span>
          </a>
        ) : <button
          aria-label="Mazetto Staff Android sinov APK’ni yuklab olish"
          aria-busy={phase === "pending"}
          data-mz-sidebar-action
          className={`${linkClass} ${widthClass} disabled:opacity-60`}
          disabled={phase === "pending"}
          onClick={() => void download()}
          title="Android uchun sinov APK"
          type="button"
        >
          <Smartphone className="size-4 shrink-0" aria-hidden="true" />
          <span className={collapsed ? "sr-only" : "min-w-0"}>
            Android
            <span className="block text-[10px] font-normal">{phase === "pending" ? "Yuklanmoqda…" : "Sinov APK"}</span>
          </span>
        </button>}
      </div>
      <p role="status" className={downloadUrl ? "px-1 pt-1 text-xs leading-snug" : "sr-only"}>
        {phase === "pending" ? "Android sinov APK yuklanmoqda."
          : downloadUrl ? "APK tayyor. Saqlash uchun havolani bosing."
            : phase === "ready" ? "Android sinov APK brauzerga topshirildi." : ""}
      </p>
      {phase === "error" && (
        <p role="alert" className="px-1 pt-1 text-xs leading-snug text-mz-shell-fg">
          {collapsed ? (
            <span title={errorMessage}><span aria-hidden="true">Xato</span><span className="sr-only">{errorMessage}</span></span>
          ) : errorMessage}
        </p>
      )}
    </section>
  );
}
