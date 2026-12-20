"use client";

import { LocateFixed, MapPinOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiRequestError, SessionExpiredError } from "../../lib/api";
import { getApiBaseUrl, hasPermission, type AuthUser } from "../../lib/auth";
import { readSession } from "../../lib/session";
import {
  createCourierTrackingGroup,
  createCourierTrackingSession,
} from "../../lib/courier-tracking-session.mjs";
import styles from "./courier-location-sharing.module.css";

const options: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 5000,
  timeout: 10_000,
};

type Phase = "checking" | "idle" | "locating" | "live" | "offline" | "denied" | "unsupported" | "hidden";

const labels: Record<Phase, string> = {
  checking: "Joylashuv ruxsati tekshirilmoqda…",
  idle: "Yo‘ldagi buyurtmalar kutilmoqda",
  locating: "GPS signali kutilmoqda…",
  live: "Joylashuv avtomatik ulashilmoqda",
  offline: "Yangilanish vaqtincha uzildi.",
  denied: "GPS ruxsati yo‘q. Telefon yoki brauzer sozlamasida joylashuvga ruxsat bering.",
  unsupported: "Bu oynada GPS mavjud emas. Telefonning xavfsiz brauzeridan yoki kuryer ilovasidan foydalaning.",
  hidden: "Oyna orqa fonda. Joylashuv ulashilmayapti.",
};

function identity(user: AuthUser | null | undefined) {
  return user?.employeeId && hasPermission(user, "COURIER_DELIVERY_UPDATE")
    ? JSON.stringify([user.id, user.employeeId, user.tenantId, user.branchId, user.membershipId, [...user.roles].sort()])
    : null;
}

export function CourierLocationSharing({
  user,
  eligibilityRevision,
  onPermission,
}: {
  user: AuthUser | null | undefined;
  eligibilityRevision: number;
  onPermission: (allowed: boolean) => void;
}) {
  const scope = identity(user);
  const refreshCurrent = useRef<(() => void) | null>(null);
  const retryPermission = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  const [count, setCount] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    onPermission(false);
    if (!scope) return;
    setCount(0);
    setUpdatedAt(null);
    if (!window.isSecureContext || !navigator.geolocation || window.mazettoDesktop) {
      setPhase("unsupported");
      return;
    }
    let disposed = false;
    let permission: PermissionStatus | undefined;
    let granted = false;
    let denied = false;
    let prompted = false;
    let watchId: number | undefined;
    let poll: AbortController | undefined;
    let freshUntil = 0;
    let lastFix = 0;
    let lastDelivery = 0;
    let positionPending = false;
    let generation = 0;
    let repeatEligibility = false;
    const gps = navigator.geolocation;
    const own = () => identity(readSession()?.user) === scope;
    const foreground = () => !disposed && own() && document.visibilityState === "visible";
    const usable = () => foreground() && granted && !denied && Date.now() < freshUntil;

    const group = createCourierTrackingGroup((id): ReturnType<typeof createCourierTrackingSession> => {
      const endpoint = `/courier/orders/${encodeURIComponent(id)}/location`;
      // Pin cleanup to the originating authentication, rather than logging in
      // as a different employee if this old request resolves after logout.
      const token = readSession()?.tokens.accessToken;
      const visibility = (): boolean => usable() && group.eligible(id);
      return createCourierTrackingSession({
        start: async () => {
          if (!visibility()) throw new Error("GPS session is no longer eligible");
          return apiFetch<{ sessionId: string }>(endpoint, {
            method: "POST",
            signal: AbortSignal.timeout(9000),
          });
        },
        send: async (body) => {
          if (!visibility()) throw new Error("GPS update is no longer eligible");
          return apiFetch<{ updatedAt: string }>(endpoint, {
            method: "PATCH",
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(9000),
          });
        },
        clear: async (sessionId) => {
          const latestToken = own() ? readSession()?.tokens.accessToken : token;
          if (!latestToken) return;
          const response = await fetch(`${getApiBaseUrl()}${endpoint}`, {
            method: "DELETE",
            keepalive: true,
            credentials: "omit",
            signal: AbortSignal.timeout(9000),
            headers: {
              Authorization: `Bearer ${latestToken}`,
              "x-tracking-session": sessionId,
            },
          });
          // 401/403/404 mean the API no longer authorizes this old session.
          // A request interrupted by the OS falls back to backend point TTL.
          if (!response.ok && ![401, 403, 404, 409, 410].includes(response.status)) {
            throw new Error("GPS cleanup could not be confirmed");
          }
        },
        visible: visibility,
        delivered: (updated) => {
          if (!visibility()) return;
          lastDelivery = Date.now();
          setUpdatedAt(updated);
          setPhase("live");
        },
        failed: (error) => {
          if (!foreground()) return;
          if (error instanceof SessionExpiredError ||
              (error instanceof ApiRequestError && [400, 401, 403, 404, 409, 410].includes(error.status))) {
            group.reject(id);
            setCount(group.count());
            if (!group.count()) endWatcher();
          }
          if (!lastDelivery || Date.now() - lastDelivery > 20_000 || !group.count()) {
            setUpdatedAt(null);
            setPhase("offline");
          }
        },
      });
    });

    function fix(position: GeolocationPosition) {
      if (!usable() || !group.count()) return;
      lastFix = Math.max(lastFix, position.timestamp);
      group.publish(position);
    }

    function endWatcher() {
      generation++;
      if (watchId !== undefined) gps.clearWatch(watchId);
      watchId = undefined;
      positionPending = false;
      lastFix = 0;
      lastDelivery = 0;
      group.stop();
    }

    function gpsError(error: GeolocationPositionError) {
      if (!foreground()) return;
      if (error.code === 1) {
        denied = true;
        granted = false;
        onPermission(false);
        endWatcher();
        setUpdatedAt(null);
        setPhase("denied");
      } else if (!lastDelivery || Date.now() - lastDelivery > 20_000) {
        setPhase("locating");
      }
    }

    function watch() {
      if (!usable() || !group.count() || watchId !== undefined) return;
      const ticket = generation;
      try {
        watchId = gps.watchPosition(
          (position) => { if (ticket === generation) fix(position); },
          (error) => { if (ticket === generation) gpsError(error); },
          options,
        );
      } catch {
        setPhase("unsupported");
      }
    }

    async function refresh() {
      if (!foreground() || denied) return;
      if (poll) { repeatEligibility = true; return; }
      const controller = new AbortController();
      poll = controller;
      try {
        const result = await apiFetch<{ orderIds: string[] }>("/courier/tracking/eligible", {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
        });
        if (!foreground() || poll !== controller || denied) return;
        if (!Array.isArray(result.orderIds) || !result.orderIds.every((id) => typeof id === "string" && id.length > 0)) {
          throw new Error("Invalid eligibility response");
        }
        freshUntil = Date.now() + 14_000;
        group.setEligible(result.orderIds);
        setCount(group.count());
        if (!group.count()) {
          endWatcher();
          setUpdatedAt(null);
          setPhase(result.orderIds.length ? "offline" : granted ? "idle" : "checking");
        } else if (granted) {
          if (!lastDelivery || Date.now() - lastDelivery > 20_000) setPhase("locating");
          watch();
        }
      } catch {
        if (!foreground() || poll !== controller || denied) return;
        freshUntil = 0;
        // Transport failures pause sessions but do not reset multi-device locks.
        group.stop();
        setCount(0);
        setUpdatedAt(null);
        setPhase("offline");
        endWatcher();
      } finally {
        if (poll === controller) {
          poll = undefined;
          if (repeatEligibility && foreground()) {
            repeatEligibility = false;
            void refresh();
          }
        }
      }
    }

    function permissionChanged() {
      if (disposed || !own()) return;
      if (permission?.state === "denied") {
        denied = true;
        granted = false;
        onPermission(false);
        endWatcher();
        poll?.abort();
        poll = undefined;
        setUpdatedAt(null);
        setPhase("denied");
        return;
      }
      if (permission?.state === "granted") {
        denied = false;
        granted = true;
        onPermission(true);
        setPhase("checking");
        void refresh();
        return;
      }
      if (granted || denied) {
        onPermission(false);
        granted = false;
        denied = false;
        prompted = false;
        endWatcher();
      }
      requestPermission();
    }

    // A permission probe never opens a server tracking session or uploads a
    // point. Once Android/browser grants access, the eligible queue is checked.
    function requestPermission() {
      if (!foreground() || granted || denied || prompted) return;
      prompted = true;
      setPhase("checking");
      const ticket = generation;
      gps.getCurrentPosition(() => {
        if (ticket !== generation || !foreground()) return;
        granted = true;
        denied = false;
        onPermission(true);
        void refresh();
      }, (error) => {
        if (ticket !== generation || !foreground()) return;
        if (error.code === 1) gpsError(error);
        else if (permission?.state !== "denied") {
          // TIMEOUT and POSITION_UNAVAILABLE imply the permission prompt was
          // not rejected; the per-order watch still needs a fresh valid fix.
          granted = true;
          void refresh();
        }
      }, options);
    }

    function onVisibility() {
      if (!foreground()) {
        poll?.abort();
        poll = undefined;
        repeatEligibility = false;
        freshUntil = 0;
        endWatcher();
        setUpdatedAt(null);
        setPhase("hidden");
        return;
      }
      if (permission?.state === "denied") permissionChanged();
      else if (granted || permission?.state === "granted") {
        granted = true;
        denied = false;
        onPermission(true);
        void refresh();
      } else if (!denied) {
        // A probe interrupted by backgrounding must be retried in foreground.
        prompted = false;
        requestPermission();
      } else setPhase("denied");
    }

    function tick() {
      if (!foreground() || denied || !granted) return;
      if (Date.now() >= freshUntil && watchId !== undefined) {
        endWatcher();
        setUpdatedAt(null);
        setPhase("offline");
      }
      if (usable() && group.count() && !positionPending && Date.now() - lastFix > 12_000) {
        positionPending = true;
        const ticket = generation;
        gps.getCurrentPosition(
          (position) => { if (ticket === generation) { positionPending = false; fix(position); } },
          (error) => { if (ticket === generation) { positionPending = false; gpsError(error); } },
          options,
        );
      }
      if (lastDelivery && Date.now() - lastDelivery > 24_000) {
        setUpdatedAt(null);
        setPhase((value) => value === "live" ? "locating" : value);
      }
      void refresh();
    }

    // Render the purpose notice before starting the OS/browser request.
    const firstPaint = window.setTimeout(() => {
      if (typeof navigator.permissions?.query !== "function") {
        requestPermission();
        return;
      }
      void navigator.permissions.query({ name: "geolocation" }).then((result) => {
        if (disposed) return;
        permission = result;
        permission.addEventListener("change", permissionChanged);
        permissionChanged();
      }).catch(() => requestPermission());
    }, 150);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(tick, 6000);
    retryPermission.current = () => {
      if (!foreground()) return;
      denied = false;
      prompted = false;
      requestPermission();
    };
    refreshCurrent.current = () => { if (granted && !denied) void refresh(); };
    return () => {
      disposed = true;
      refreshCurrent.current = null;
      retryPermission.current = null;
      window.clearTimeout(firstPaint);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      permission?.removeEventListener("change", permissionChanged);
      poll?.abort();
      endWatcher();
    };
  }, [scope, onPermission]);

  useEffect(() => { refreshCurrent.current?.(); }, [eligibilityRevision]);

  if (!scope) return null;
  const lastUpdate = updatedAt ? Date.parse(updatedAt) : NaN;
  const compactLabel = phase === "live" ? "GPS faol" : phase === "denied" ? "GPS ruxsati yo‘q"
    : phase === "idle" ? "GPS tayyor" : phase === "unsupported" ? "GPS mavjud emas" : "GPS kutilmoqda";
  return (
    <section className={styles.share} aria-label="Jonli joylashuv">
      <div className={styles.summary} role="status">
        <span className={styles.statusIcon} data-live={phase === "live"}>
          {phase === "live" ? <LocateFixed size={17} aria-hidden="true" /> : <MapPinOff size={17} aria-hidden="true" />}
        </span>
        <strong>{compactLabel}</strong>
        {phase === "live" && count > 0 ? <span className={styles.count}>{count} ta</span> : null}
      </div>
      <details className={styles.details}>
        <summary>GPS tafsilotlari</summary>
        <div className={styles.explanation}>
          {compactLabel !== labels[phase] ? <p>{labels[phase]}</p> : null}
          {phase === "denied" ? <button type="button" onClick={() => retryPermission.current?.()}>GPS’ni tekshirish</button> : null}
          {phase === "live" && Number.isFinite(lastUpdate) && (
            <p>Oxirgi yangilanish: {new Date(lastUpdate).toLocaleTimeString("uz-UZ", {
              hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Tashkent",
            })}</p>
          )}
          <p>Ruxsat bersangiz, oyna ochiq bo‘lganda GPS faqat sizga biriktirilgan yo‘ldagi buyurtmalar egalariga ko‘rinadi. Ruxsatni telefon yoki brauzer sozlamasidan o‘zgartirasiz.</p>
        </div>
      </details>
    </section>
  );
}
