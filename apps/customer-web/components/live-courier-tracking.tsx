"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Bike, Flag, LocateFixed, MapPin, RotateCw } from "lucide-react";
import type { Marker, Map as LeafletMap, Polyline } from "leaflet";
import { deliveryMapIcon } from "@mazetto/ui/delivery-map-icons";
import styles from "./live-courier-tracking.module.css";
import {
  sanitizeCourierTracking,
  sanitizeTrackingDestination,
  sanitizeTrackingRoute,
  TRACKING_ACTIVE_POLL_MS,
  TRACKING_FRESH_MS,
  TRACKING_WAIT_POLL_MS,
} from "@/lib/courier-tracking.mjs";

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
    refreshed: "Oxirgi yangilanish",
    refresh: "Qayta tekshirish",
    noMap: "Xarita yuklanmadi.",
    noPoint: "Joylashuv aniqlanganda xaritada ko‘rinadi.",
    courier: "Kuryer",
    destination: "Sizning manzilingiz",
    center: "Xaritani markazlash",
    eta: (minutes: number) => `Taxminiy vaqt: ${minutes} daq.`,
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
    refreshed: "Последнее обновление",
    refresh: "Проверить ещё раз",
    noMap: "Не удалось загрузить карту.",
    noPoint: "Метка появится, когда станет известно местоположение.",
    courier: "Курьер",
    destination: "Ваш адрес",
    center: "Центрировать карту",
    eta: (minutes: number) => `Примерное время: ${minutes} мин.`,
  },
};

export function LiveCourierTracking({
  scope,
  locale,
  load,
}: {
  scope: string;
  locale: string;
  load: (signal: AbortSignal) => Promise<unknown>;
}) {
  const titleId = useId();
  const copy = translations[locale === "ru" ? "ru" : "uz"];
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<{ scope: string; state: StateName; location: Location | null; destination: Point | null; route: Route | null } | null>(null);

  useEffect(() => {
    let disposed = false;
    let ended = false;
    let request: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let expires: ReturnType<typeof setTimeout>;
    const clear = () => {
      clearTimeout(timer);
      clearTimeout(expires);
    };
    function display(state: StateName, location: Location | null = null, destination: Point | null = null, route: Route | null = null) {
      if (!disposed) setView({ scope, state, location, destination, route });
    }
    async function refresh() {
      if (disposed || ended || document.visibilityState !== "visible" || request) return;
      const current = new AbortController();
      request = current;
      let interval = TRACKING_WAIT_POLL_MS;
      try {
        const response = await load(current.signal);
        if (disposed || current.signal.aborted || request !== current) return;
        const { status, location } = sanitizeCourierTracking(response, Date.now());
        const destination = sanitizeTrackingDestination(response);
        clearTimeout(expires);
        if (status === "active" && location) {
          display("active", location, destination, sanitizeTrackingRoute(response));
          interval = TRACKING_ACTIVE_POLL_MS;
          expires = setTimeout(
            () => display("stale", null, destination),
            Math.max(0, Math.min(TRACKING_FRESH_MS, Date.parse(location.updatedAt) + TRACKING_FRESH_MS - Date.now())),
          );
        } else {
          const next = status === "waiting" || status === "stale" || status === "ended" ? status : "unavailable";
          display(next, null, destination);
          ended = next === "ended";
        }
      } catch {
        if (!disposed && !current.signal.aborted && request === current) {
          clearTimeout(expires);
          display("unavailable");
        }
      } finally {
        if (request === current) {
          request = null;
          if (!disposed && !ended && document.visibilityState === "visible") {
            timer = setTimeout(() => void refresh(), interval);
          }
        }
      }
    }
    function visibility() {
      clear();
      request?.abort();
      request = null;
      if (ended) return;
      // Never show a previously received pin on reopening a suspended browser.
      display("loading");
      void refresh();
    }
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      clear();
      request?.abort();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [load, retry, scope]);

  const current = view?.scope === scope ? view : null;
  const state = current?.state ?? "loading";
  const location = state === "active" ? current?.location : null;
  const destination = state !== "ended" ? current?.destination ?? null : null;
  const route = location && destination ? current?.route ?? null : null;
  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      {route && <p className={styles.eta}>{copy.eta(Math.ceil(route.durationSeconds / 60))}</p>}
      <h2 id={titleId} className={styles.title}>{copy.title}</h2>
      <div className={styles.mapFrame}>
        {location || destination ? (
          <ReadOnlyCourierMap location={location ?? null} destination={destination} route={route} copy={copy} />
        ) : (
          <div className={styles.placeholder} role="region" aria-label={copy.map}>
            <MapPin size={22} aria-hidden="true" />
            {state !== "ended" ? <span>{copy.noPoint}</span> : null}
          </div>
        )}
        <p className={styles.status} role="status" data-live={state === "active"}>
          <span aria-hidden="true" />{copy[state]}
        </p>
      </div>
      {location || destination ? (
        <p className={styles.legend}>
          {location ? <span><Bike size={16} className={styles.courierLegend} aria-hidden="true" />{copy.courier}</span> : null}
          {destination ? <span><Flag size={16} className={styles.finishLegend} aria-hidden="true" />{copy.destination}</span> : null}
        </p>
      ) : null}
      {location ? (
        <p className={styles.timestamp}>
          {copy.refreshed}:{" "}
          <time dateTime={location.updatedAt}>{new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "uz-UZ", {
            hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Tashkent",
          }).format(new Date(location.updatedAt))}</time>
        </p>
      ) : null}
      {state === "unavailable" || state === "stale" ? (
        <button type="button" onClick={() => setRetry((value) => value + 1)} className={styles.retry}>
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
  else if (positions.length > 1) map.fitBounds(positions, { paddingTopLeft: [32, 50], paddingBottomRight: [32, 32], maxZoom: 16, animate: false });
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
      let courierMarker: Marker | null = null;
      let destinationMarker: Marker | null = null;
      const courierIcon = leaflet.divIcon(deliveryMapIcon("courier"));
      const finishIcon = leaflet.divIcon(deliveryMapIcon("finish"));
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
          else courierMarker = leaflet.marker(coord, {
            icon: courierIcon, interactive: false, keyboard: false, zIndexOffset: 100,
          }).addTo(view);
        } else {
          courierMarker?.remove();
          courierMarker = null;
        }
        if (points.destination) {
          const coord = latLng(points.destination);
          if (destinationMarker) destinationMarker.setLatLng(coord);
          else destinationMarker = leaflet.marker(coord, {
            icon: finishIcon, interactive: false, keyboard: false,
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
