"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { LocateFixed, RotateCw } from "lucide-react";
import type { CircleMarker, Map as LeafletMap, Polyline } from "leaflet";
import styles from "./live-courier-tracking.module.css";
import {
  sanitizeCourierTracking,
  sanitizeTrackingDestination,
  sanitizeTrackingRoute,
  staleCourierFixTimestamp,
  TRACKING_REQUEST_TIMEOUT_MS,
  TRACKING_ACTIVE_POLL_MS,
  TRACKING_FRESH_MS,
  TRACKING_WAIT_POLL_MS,
} from "@/lib/courier-tracking.mjs";
import { formatStorefrontTimestamp } from "@/lib/storefront-format.mjs";

type Point = { latitude: number; longitude: number };

type Location = Point & {
  updatedAt: string;
  accuracyMeters?: number;
};

type Route = NonNullable<ReturnType<typeof sanitizeTrackingRoute>>;

type StateName = "loading" | "waiting" | "active" | "stale" | "ended" | "unavailable";

const translations = {
  uz: {
    title: "Kuryerni kuzatish",
    map: "Yetkazish xaritasi",
    loading: "Joylashuv tekshirilmoqda",
    waiting: "GPS signali kutilmoqda",
    active: "Jonli",
    stale: "GPS signali vaqtincha yo‘q",
    ended: "Bu buyurtma uchun kuzatuv tugadi.",
    unavailable: "Joylashuvni hozir tekshirib bo‘lmadi.",
    refreshed: "Oxirgi GPS nuqtasi",
    refresh: "Qayta tekshirish",
    noMap: "Xarita yuklanmadi.",
    courier: "Kuryer",
    destination: "Sizning manzilingiz",
    center: "Xaritani markazlash",
  },
  ru: {
    title: "Отследить курьера",
    map: "Карта доставки",
    loading: "Проверяем местоположение",
    waiting: "Ждём сигнал GPS",
    active: "В реальном времени",
    stale: "Сигнал GPS временно недоступен",
    ended: "Отслеживание этого заказа завершено.",
    unavailable: "Не удалось проверить местоположение.",
    refreshed: "Последняя точка GPS",
    refresh: "Проверить ещё раз",
    noMap: "Не удалось загрузить карту.",
    courier: "Курьер",
    destination: "Ваш адрес",
    center: "Центрировать карту",
  },
};

export function LiveCourierTracking({
  scope,
  locale,
  load,
  compact = false,
  hideRefresh = false,
  refreshSignal = 0,
}: {
  scope: string;
  locale: string;
  load: (signal: AbortSignal) => Promise<unknown>;
  compact?: boolean;
  hideRefresh?: boolean;
  refreshSignal?: number;
}) {
  const titleId = useId();
  const copy = translations[locale === "ru" ? "ru" : "uz"];
  const refreshRef = useRef<(() => void) | null>(null);
  const lastSignal = useRef(refreshSignal);
  const [view, setView] = useState<{ scope: string; state: StateName; location: Location | null; destination: Point | null; route: Route | null; lastFixAt: string | null } | null>(null);

  useEffect(() => {
    let disposed = false;
    let ended = false;
    let request: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expires: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let lastFixAt: string | null = null;
    const clear = () => {
      clearTimeout(timer);
      clearTimeout(expires);
      clearTimeout(watchdog);
    };
    function display(state: StateName, location: Location | null = null, destination: Point | null = null, route: Route | null = null) {
      if (!disposed) setView({ scope, state, location, destination, route, lastFixAt });
    }
    function schedule(delay: number) {
      clearTimeout(timer);
      if (!disposed && !ended && document.visibilityState === "visible" && navigator.onLine) {
        timer = setTimeout(() => void refresh(), delay);
      }
    }
    async function refresh() {
      if (disposed || ended || document.visibilityState !== "visible" || request) return;
      if (!navigator.onLine) { clearTimeout(expires); display("unavailable"); return; }
      clearTimeout(timer);
      const current = new AbortController();
      request = current;
      let interval = TRACKING_WAIT_POLL_MS;
      watchdog = setTimeout(() => {
        if (request !== current) return;
        current.abort();
        request = null;
        clearTimeout(expires);
        display("unavailable");
        schedule(TRACKING_WAIT_POLL_MS);
      }, TRACKING_REQUEST_TIMEOUT_MS);
      try {
        const response = await load(current.signal);
        if (disposed || current.signal.aborted || request !== current) return;
        const now = Date.now();
        const { status, location } = sanitizeCourierTracking(response, now);
        clearTimeout(expires);
        if (status === "active" && location) {
          lastFixAt = location.updatedAt;
          const destination = sanitizeTrackingDestination(response);
          display("active", location, destination, sanitizeTrackingRoute(response));
          interval = TRACKING_ACTIVE_POLL_MS;
          expires = setTimeout(
            () => display("stale"),
            Math.max(0, Math.min(TRACKING_FRESH_MS, Date.parse(location.updatedAt) + TRACKING_FRESH_MS - now)),
          );
        } else {
          const next = status === "waiting" || status === "stale" || status === "ended" ? status : "unavailable";
          if (next !== "stale") lastFixAt = null;
          if (next === "stale") lastFixAt = staleCourierFixTimestamp(response, now) ?? lastFixAt;
          display(next);
          ended = next === "ended";
        }
      } catch {
        if (!disposed && !current.signal.aborted && request === current) {
          clearTimeout(expires);
          // Authorization may have been revoked: do not reuse the prior fix.
          lastFixAt = null;
          display("unavailable");
        }
      } finally {
        if (request === current) {
          clearTimeout(watchdog);
          request = null;
          schedule(interval);
        }
      }
    }
    function visibility() {
      clear();
      request?.abort();
      request = null;
      if (ended) return;
      // Never show a previously received pin after suspension or loss of connectivity.
      display(navigator.onLine ? "loading" : "unavailable");
      void refresh();
    }
    refreshRef.current = () => void refresh();
    visibility();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", visibility);
    window.addEventListener("offline", visibility);
    return () => {
      disposed = true;
      clear();
      request?.abort();
      refreshRef.current = null;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", visibility);
      window.removeEventListener("offline", visibility);
    };
  }, [load, scope]);

  useEffect(() => {
    if (lastSignal.current === refreshSignal) return;
    lastSignal.current = refreshSignal;
    refreshRef.current?.();
  }, [refreshSignal]);

  const current = view?.scope === scope ? view : null;
  const state = current?.state ?? "loading";
  const location = state === "active" ? current?.location ?? null : null;
  const destination = location ? current?.destination ?? null : null;
  const route = location && destination ? current?.route ?? null : null;
  const fix = current?.lastFixAt;
  return (
    <section className={styles.panel} data-compact={compact} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.title}>{copy.title}</h2>
      <p className={styles.status} role="status" data-live={state === "active"}>
        <span aria-hidden="true" />{copy[state]}
      </p>
      {fix && state !== "loading" ? (
        <p className={styles.timestamp}>
          {copy.refreshed}:{" "}
          <time dateTime={fix}>{formatStorefrontTimestamp(fix, locale)}</time>
        </p>
      ) : null}
      {location ? (
        <>
          <div className={styles.mapFrame}>
            <ReadOnlyCourierMap location={location} destination={destination} route={route} copy={copy} />
          </div>
          <p className={styles.legend}>
            <span><i aria-hidden="true" />{copy.courier}</span>
            {destination ? <span><i className={styles.destination} aria-hidden="true" />{copy.destination}</span> : null}
          </p>
        </>
      ) : null}
      {!hideRefresh && (state === "unavailable" || state === "stale" || state === "waiting") ? (
        <button type="button" onClick={() => refreshRef.current?.()} className={styles.retry}>
          <RotateCw size={15} aria-hidden="true" /> {copy.refresh}
        </button>
      ) : null}
    </section>
  );
}

type MapPoints = { location: Point | null; destination: Point | null; route: Route | null };
const latLng = (point: Point): [number, number] => [point.latitude, point.longitude];
const pointArray = ({ location, destination }: MapPoints) =>
  [location, destination].flatMap((point) => point ? [latLng(point)] : []);

function fitPoints(map: LeafletMap, points: MapPoints) {
  const positions = [...pointArray(points), ...(points.route?.line ?? [])];
  const [first, second] = positions;
  if (first && !second) map.setView(first, 15, { animate: false });
  else if (positions.length > 1) map.fitBounds(positions, { padding: [32, 32], maxZoom: 16, animate: false });
}

function ReadOnlyCourierMap({ location, destination, route, copy }: MapPoints & {
  copy: (typeof translations)[keyof typeof translations];
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const current = useRef<MapPoints>({ location, destination, route });
  const renderPoints = useRef<((points: MapPoints) => void) | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useLayoutEffect(() => {
    current.current = { location, destination, route };
    renderPoints.current?.(current.current);
  }, [location, destination, route]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observer: ResizeObserver | undefined;
    let instance: LeafletMap | undefined;
    void import("leaflet").then((leaflet) => {
      if (disposed || !container.current) return;
      const view = leaflet.map(container.current, {
        zoomControl: false,
        scrollWheelZoom: false,
        zoomAnimation: false,
      });
      instance = view;
      map.current = view;
      let routeLine: Polyline | null = null;
      let courierMarker: CircleMarker | null = null;
      let destinationMarker: CircleMarker | null = null;
      renderPoints.current = (points) => {
        const firstRoute = Boolean(points.route && !routeLine);
        if (points.route) {
          if (routeLine) routeLine.setLatLngs(points.route.line);
          else routeLine = leaflet.polyline(points.route.line, { color: "#007b72", weight: 5, interactive: false })
            .addTo(view).bringToBack();
        } else {
          routeLine?.remove();
          routeLine = null;
        }
        if (points.location) {
          const coord = latLng(points.location);
          if (courierMarker) courierMarker.setLatLng(coord);
          else courierMarker = leaflet.circleMarker(coord, {
            radius: 10, fillColor: "#006760", fillOpacity: 1, color: "#fff", weight: 3,
          }).addTo(view);
        } else {
          courierMarker?.remove();
          courierMarker = null;
        }
        if (points.destination) {
          const coord = latLng(points.destination);
          if (destinationMarker) destinationMarker.setLatLng(coord);
          else destinationMarker = leaflet.circleMarker(coord, {
            radius: 9, fillColor: "#ffda35", fillOpacity: 1, color: "#694f00", weight: 2,
          }).addTo(view);
        } else {
          destinationMarker?.remove();
          destinationMarker = null;
        }
        if (firstRoute || !pointArray(points).every((point) => view.getBounds().contains(point))) fitPoints(view, points);
      };
      fitPoints(view, current.current);
      renderPoints.current(current.current);

      const tiles = leaflet.tileLayer(
        process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          maxZoom: 19,
          referrerPolicy: "strict-origin",
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        },
      );
      let loaded = 0;
      tiles.on("tileload", () => {
        if (disposed) return;
        loaded++;
        setState("ready");
      });
      tiles.on("load", () => {
        if (!disposed && !loaded) setState("failed");
      });
      timer = setTimeout(() => {
        if (!disposed && !loaded) setState("failed");
      }, 8000);
      tiles.addTo(view);
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => view.invalidateSize({ pan: false }));
        observer.observe(container.current);
      }
    }).catch(() => { if (!disposed) setState("failed"); });
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer?.disconnect();
      instance?.remove();
      map.current = null;
      renderPoints.current = null;
    };
  }, []);

  return (
    <>
      <div ref={container} role="region" aria-label={copy.map} tabIndex={-1} className={styles.map} />
      {state === "failed" ? <p role="status" className={styles.failure}>{copy.noMap}</p> : null}
      {state === "ready" ? (
        <button className={styles.recenter} aria-label={copy.center} type="button" onClick={() => {
          if (map.current) fitPoints(map.current, current.current);
        }}>
          <LocateFixed size={20} aria-hidden="true" />
        </button>
      ) : null}
    </>
  );
}
