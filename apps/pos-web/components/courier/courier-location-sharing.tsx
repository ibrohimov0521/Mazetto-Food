"use client";

import { LocateFixed, MapPinOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiRequestError, SessionExpiredError } from "../../lib/api";
import { createCourierTrackingSession } from "../../lib/courier-tracking-session.mjs";
import styles from "./courier-location-sharing.module.css";

const options: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 5000,
  timeout: 10_000,
};

type Phase = "off" | "locating" | "live" | "offline" | "denied" | "unsupported" |
  "hidden" | "ended" | "stopping" | "stop-uncertain";

const labels: Record<Phase, string> = {
  off: "Joylashuv ulashilmayapti",
  locating: "GPS signali kutilmoqda…",
  live: "Joylashuv ulashilmoqda",
  offline: "Yangilanish uzildi. Qayta ulanmoqda…",
  denied: "GPS ruxsati berilmadi. Brauzer sozlamalarini tekshiring.",
  unsupported: "GPS ulashish telefonning xavfsiz web brauzerini talab qiladi.",
  hidden: "Oyna orqa fonda. Yangilanish vaqtincha to‘xtadi.",
  ended: "Ulashish tugadi. Buyurtma holatini tekshiring.",
  stopping: "Ulashish to‘xtatilmoqda…",
  "stop-uncertain": "Telefon yuborishni to‘xtatdi. Server tasdig‘i kelmadi; xarita qisqa muddatda yangilanishni to‘xtatadi.",
};

type Running = {
  stop: () => Promise<void>;
};

function unavailable(error: unknown) {
  return error instanceof SessionExpiredError || (
    error instanceof ApiRequestError && [400, 401, 403, 404, 409, 410].includes(error.status)
  );
}

export function CourierLocationSharing({ orderId, disabled }: { orderId: string; disabled: boolean }) {
  const running = useRef<Running | null>(null);
  const settling = useRef(false);
  const canReport = useRef(false);
  const [phase, setPhase] = useState<Phase>("off");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    canReport.current = true;
    return () => {
      canReport.current = false;
      const former = running.current;
      running.current = null;
      void former?.stop().catch(() => undefined);
    };
  }, []);

  function end(next: Phase = "off") {
    const previous = running.current;
    if (!previous) return;
    running.current = null;
    settling.current = true;
    setPhase(next === "off" ? "stopping" : next);
    void previous.stop().then(() => {
      if (next === "off" && canReport.current) setPhase("off");
    }, (error: unknown) => {
      if (next === "off" && canReport.current) {
        setPhase(unavailable(error) ? "off" : "stop-uncertain");
      }
    }).finally(() => { settling.current = false; });
  }

  function begin() {
    if (disabled || running.current || settling.current) return;
    // Desktop offline gateway must never queue or persist courier coordinates.
    if (!window.isSecureContext || !navigator.geolocation || window.mazettoDesktop) {
      setPhase("unsupported");
      return;
    }

    const endpoint = `/courier/orders/${encodeURIComponent(orderId)}/location`;
    const gps = navigator.geolocation;
    const inForeground = () => document.visibilityState === "visible";
    let watcher: number | undefined;
    let timer: number | undefined;
    let pollPending = false;
    let lastDelivery = 0;
    let lastFix = 0;

    const share = createCourierTrackingSession({
      start: () => apiFetch<{ sessionId: string }>(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(11000),
      }),
      send: (body) => apiFetch<{ updatedAt: string }>(endpoint, {
        method: "PATCH",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(11000),
      }),
      clear: (sessionId) => apiFetch<{ stopped: boolean }>(endpoint, {
        method: "DELETE",
        headers: { "x-tracking-session": sessionId },
        signal: AbortSignal.timeout(11000),
      }),
      visible: inForeground,
      delivered: (updated) => {
        if (running.current !== current) return;
        lastDelivery = Date.now();
        setUpdatedAt(updated);
        if (inForeground()) setPhase("live");
      },
      failed: (error) => {
        if (running.current !== current) return;
        if (unavailable(error)) end("ended");
        else if (inForeground()) setPhase("offline");
      },
    });

    function fix(position: GeolocationPosition) {
      if (running.current !== current || !inForeground()) return;
      lastFix = Math.max(lastFix, position.timestamp);
      void share.publish(position);
    }

    function gpsError(error: GeolocationPositionError) {
      if (running.current !== current) return;
      if (error.code === 1) end("denied");
      else if (inForeground() && Date.now() - lastDelivery > 20_000) setPhase("locating");
    }

    function refresh() {
      if (running.current !== current || !inForeground() || pollPending) return;
      pollPending = true;
      gps.getCurrentPosition((position) => {
        pollPending = false;
        fix(position);
      }, (error) => {
        pollPending = false;
        gpsError(error);
      }, options);
    }

    function visibilityChanged() {
      if (!inForeground()) setPhase("hidden");
      else {
        setPhase("locating");
        refresh();
      }
    }

    const current: Running = {
      stop: () => {
        if (watcher !== undefined) gps.clearWatch(watcher);
        if (timer !== undefined) window.clearInterval(timer);
        document.removeEventListener("visibilitychange", visibilityChanged);
        return share.stop();
      },
    };
    running.current = current;
    setUpdatedAt(null);
    setPhase(inForeground() ? "locating" : "hidden");
    try {
      watcher = gps.watchPosition(fix, gpsError, options);
      document.addEventListener("visibilitychange", visibilityChanged);
      timer = window.setInterval(() => {
        if (!inForeground()) return;
        if (Date.now() - lastFix >= 12_000) refresh();
        if (lastDelivery && Date.now() - lastDelivery > 24_000) {
          setPhase((value) => value === "live" ? "locating" : value);
        }
      }, 12_000);
    } catch {
      end("unsupported");
    }
  }

  const active = ["locating", "live", "offline", "hidden"].includes(phase);
  const lastUpdate = updatedAt ? Date.parse(updatedAt) : NaN;
  return (
    <section className={styles.share} aria-label="Jonli joylashuv">
      <div className={styles.summary}>
        <span className={styles.statusIcon} data-live={phase === "live"}>
          {phase === "live" ? <LocateFixed size={17} aria-hidden="true" /> : <MapPinOff size={17} aria-hidden="true" />}
        </span>
        <div className={styles.copy} role="status">
          <strong>{labels[phase]}</strong>
          {phase === "live" && Number.isFinite(lastUpdate) && (
            <span>Oxirgi yangilanish: {new Date(lastUpdate).toLocaleTimeString("uz-UZ", {
              hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Tashkent",
            })}</span>
          )}
        </div>
      </div>
      <button type="button" className={styles.shareButton} data-active={active}
        disabled={!active && (disabled || phase === "stopping")}
        onClick={() => active ? end() : begin()}>
        {active ? "To‘xtatish" : "GPS ulashish"}
      </button>
      <p>Joylashuvni faqat shu buyurtma egasi ko‘radi. Yangilanib turishi uchun oynani ochiq tuting.</p>
    </section>
  );
}
