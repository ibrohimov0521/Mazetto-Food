"use client";

import { createMazettoBasemap } from "../lib/mazetto-basemap";
import { MapStage } from "./map-stage";

import "leaflet/dist/leaflet.css";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LocateFixed, Navigation, RotateCw, Bike } from "lucide-react";
import type { Map as LeafletMap, Marker, Polyline } from "leaflet";
import styles from "./live-courier-tracking.module.css";
import legacy from "./live-courier-tracking-legacy.module.css";
import { formatStorefrontTimestamp } from "@/lib/storefront-format.mjs";
import { customerRouteHeading } from "../lib/courier-map-heading.mjs";
import {
  sanitizeCourierTracking,
  sanitizeTrackingDestination,
  sanitizeTrackingRoute,
  sanitizeTrackingEta,
  staleCourierFixTimestamp,
  TRACKING_REQUEST_TIMEOUT_MS,
  TRACKING_ACTIVE_POLL_MS,
  TRACKING_FRESH_MS,
  TRACKING_WAIT_POLL_MS,
} from "../lib/courier-tracking.mjs";

type Point = { latitude: number; longitude: number };

type Location = Point & {
  updatedAt: string;
  accuracyMeters?: number;
};

type Viewport = { center: [number, number]; zoom: number; scope: string };

type Route = NonNullable<ReturnType<typeof sanitizeTrackingRoute>>;

type StateName = "loading" | "waiting" | "active" | "stale" | "ended" | "unavailable";

const translations = {
  uz: {
    title: "Kuryerni kuzatish",
    map: "Yetkazish xaritasi",
    loading: "Xarita yangilanmoqda",
    waiting: "Kuryer joylashuvi kutilmoqda",
    active: "Yetkazilmoqda",
    stale: "Kuryer joylashuvi yangilanmoqda",
    ended: "Bu buyurtma uchun kuzatuv tugadi.",
    unavailable: "Joylashuvni hozir tekshirib bo‘lmadi.",
    refresh: "Qayta tekshirish",
    noMap: "Xarita yuklanmadi.",
    courier: "Kuryer",
    destination: "Sizning manzilingiz",
    center: "Xaritani markazlash",
  },
  ru: {
    title: "Отследить курьера",
    map: "Карта доставки",
    loading: "Обновляем карту",
    waiting: "Ожидаем местоположение курьера",
    active: "В пути",
    stale: "Обновляем местоположение курьера",
    ended: "Отслеживание этого заказа завершено.",
    unavailable: "Не удалось проверить местоположение.",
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
  overlayActions,
  overlayInfo,
  primaryAction,
  courierMode = false,
  compact = false,
  hideRefresh = false,
  refreshSignal = 0,
  initiallyExpanded = false,
  openMapSignal = 0,
  customerJourney = false,
  orderStatusLabel,
  contactFallback,
  onMapDismiss,
}: {
  scope: string;
  locale: string;
  load: (signal: AbortSignal) => Promise<unknown>;
  overlayActions?: ReactNode;
  overlayInfo?: ReactNode;
  primaryAction?: ReactNode;
  courierMode?: boolean;
  compact?: boolean;
  hideRefresh?: boolean;
  refreshSignal?: number;
  initiallyExpanded?: boolean;
  openMapSignal?: number;
  customerJourney?: boolean;
  orderStatusLabel?: string;
  contactFallback?: ReactNode;
  onMapDismiss?: () => void;
}) {
  const titleId = useId();
  const viewport = useRef<Viewport | null>(null);
  const copy = translations[locale === "ru" ? "ru" : "uz"];
  const stageTitle = courierMode ? (locale === "ru" ? "Маршрут доставки" : "Yetkazish marshruti") : copy.title;
  const refreshRef = useRef<(() => void) | null>(null);
  const lastSignal = useRef(refreshSignal);
  const [view, setView] = useState<{ scope: string; state: StateName; location: Location | null; destination: Point | null; restaurant: Point | null; courierPhone: string | null; route: Route | null; eta: number | null; navigationPilot: boolean; lastFixAt: string | null } | null>(null);

  useEffect(() => {
    let disposed = false;
    let ended = false;
    let request: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expires: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      clearTimeout(timer);
      clearTimeout(expires);
      clearTimeout(watchdog);
    };
    let navigationPilot = false;
    let lastFixAt: string | null = null;
    let restaurant: Point | null = null;
    let courierPhone: string | null = null;
    function display(state: StateName, location: Location | null = null, destination: Point | null = null, route: Route | null = null, eta: number | null = null) {
      if (state !== "active" && state !== "stale") lastFixAt = null;
      if (!disposed) setView({ scope, state, location, destination, restaurant: state === "waiting" || state === "active" || state === "stale" ? restaurant : null, courierPhone: state === "waiting" || state === "active" || state === "stale" ? courierPhone : null, route, eta, navigationPilot, lastFixAt });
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
        restaurant = response && typeof response === "object" && "restaurant" in response
          ? sanitizeTrackingDestination({ status, destination: response.restaurant }) : null;
        courierPhone = response && typeof response === "object" && "courierPhone" in response &&
          typeof response.courierPhone === "string" && /^\+998\d{9}$/.test(response.courierPhone) ? response.courierPhone : null;
        const pilotFlag = Boolean(response && typeof response === "object" &&
          "navigationPilot" in response && response.navigationPilot === true);
        if (status === "active") navigationPilot = pilotFlag;
        else if ((status === "waiting" || status === "stale") && pilotFlag) navigationPilot = true;
        lastFixAt = location?.updatedAt ?? staleCourierFixTimestamp(response, now);
        clearTimeout(expires);
        if (status === "active" && location) {
          const destination = sanitizeTrackingDestination(response);
          display("active", location, destination, sanitizeTrackingRoute(response), sanitizeTrackingEta(response));
          interval = TRACKING_ACTIVE_POLL_MS;
          expires = setTimeout(
            () => display("stale", null, destination),
            Math.max(0, Math.min(TRACKING_FRESH_MS, Date.parse(location.updatedAt) + TRACKING_FRESH_MS - now)),
          );
        } else {
          const next = status === "waiting" || status === "stale" || status === "ended" ? status : "unavailable";
          display(next, null, next === "waiting" || next === "stale" ? sanitizeTrackingDestination(response) : null);
          ended = next === "ended";
        }
      } catch {
        if (!disposed && !current.signal.aborted && request === current) {
          clearTimeout(expires);
          // Authorization may have been revoked: do not reuse the prior fix.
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
  const destination = current?.destination ?? null;
  const restaurant = current?.restaurant ?? null;
  const route = location && destination ? current?.route ?? null : null;
  const seconds = location ? current?.eta ?? route?.durationSeconds ?? null : null;
  const minutes = seconds === null ? null : Math.max(1, Math.ceil(seconds / 60));
  const estimate = minutes === null ? null : locale === "ru" ? `Примерно ${minutes} мин` : `Taxminan ${minutes} daqiqa`;
  if (!customerJourney && !courierMode && !current?.navigationPilot) {
    const fix = current?.lastFixAt;
    return <section className={legacy.panel} data-compact={compact} aria-labelledby={titleId}>
      <h2 id={titleId} className={legacy.title}>{copy.title}</h2>
      <p className={legacy.status} role="status" data-live={state === "active"}><span aria-hidden="true" />{copy[state]}</p>
      {fix && state !== "loading" && <p className={legacy.timestamp}>
        {locale === "ru" ? "Последняя точка GPS" : "Oxirgi GPS nuqtasi"}:{" "}<time dateTime={fix}>{formatStorefrontTimestamp(fix, locale)}</time>
      </p>}
      {location && <>
        <div className={legacy.mapFrame}><ReadOnlyCourierMap location={location} destination={destination}
          route={route} copy={copy} locale={locale} viewport={viewport} scope={scope} legacyLayout /></div>
        <p className={legacy.legend}><span><i aria-hidden="true" />{copy.courier}</span>
          {destination && <span><i className={legacy.destination} aria-hidden="true" />{copy.destination}</span>}</p>
      </>}
      {!hideRefresh && (state === "unavailable" || state === "stale" || state === "waiting") &&
        <button type="button" onClick={() => refreshRef.current?.()} className={legacy.retry}>
          <RotateCw size={15} aria-hidden="true" /> {copy.refresh}</button>}
    </section>;
  }
  return (
    <section className={styles.panel} data-compact={compact} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.visuallyHidden}>{stageTitle}</h2>
      <MapStage title={stageTitle} locale={locale} initiallyExpanded={initiallyExpanded || openMapSignal > 0} openSignal={openMapSignal} customerTracking={customerJourney} onDismiss={onMapDismiss} map={
      <div className={styles.mapFrame}>
        {location || destination || restaurant ? <ReadOnlyCourierMap location={location} destination={destination} restaurant={restaurant} route={route} customerTracking={customerJourney} copy={copy} locale={locale} viewport={viewport} scope={scope} />
          : <div className={styles.placeholder} aria-hidden="true" />}
      </div>
      } sheet={<>
        <div className={styles.controls} data-journey={customerJourney || undefined}>
          <p className={styles.status} role="status" data-live={state === "active"}>
            <span aria-hidden="true" />{estimate ?? (customerJourney && state === "waiting" && orderStatusLabel ? orderStatusLabel : courierMode && state === "active" ? "Manzilga yo‘l" : copy[state])}
          </p>
          {customerJourney && state === "waiting" && orderStatusLabel && <small className={styles.journeyHint}>{copy.waiting}</small>}
          {(customerJourney || current?.navigationPilot || (!hideRefresh && (state === "unavailable" || state === "stale" || state === "waiting"))) ? (
            <button type="button" onClick={() => refreshRef.current?.()} className={styles.retry} aria-label={copy.refresh}>
              <RotateCw size={18} aria-hidden="true" />
            </button>
          ) : null}
          {overlayActions && <div className={styles.actions}>{overlayActions}</div>}
        </div>
        {customerJourney && (restaurant || destination) && <p className={styles.visuallyHidden}>{restaurant && <span>■ {locale === "ru" ? "Ресторан" : "Restoran"}</span>}{destination && <span>● {locale === "ru" ? "Ваш адрес" : "Manzilingiz"}</span>}{location && <span>◆ {copy.courier}</span>}</p>}
        {!courierMode && state === "stale" && current?.lastFixAt && <p className={styles.info}>
          {locale === "ru" ? "Последнее обновление" : "Oxirgi yangilanish"}:{" "}<time dateTime={current.lastFixAt}>{formatStorefrontTimestamp(current.lastFixAt, locale)}</time>
        </p>}
        {customerJourney ? <div className={styles.journeyActions}>
          {current?.courierPhone ? <a href={"tel:" + current.courierPhone}><Bike aria-hidden="true"/>{locale === "ru" ? "Связаться с курьером" : "Kuryer bilan aloqa"}</a> : contactFallback}
          {overlayInfo}
        </div> : overlayInfo && <div className={styles.info}>{overlayInfo}</div>}
        {primaryAction && <div className={styles.primaryAction}>{primaryAction}</div>}
        </>} />
    </section>
  );
}

type MapPoints = { location: Point | null; destination: Point | null; restaurant?: Point | null; route: Route | null };
const latLng = (point: Point): [number, number] => [point.latitude, point.longitude];
const pointArray = ({ location, destination, restaurant }: MapPoints) =>
  [location, destination, restaurant].flatMap((point) => point ? [latLng(point)] : []);

function fitPoints(map: LeafletMap, points: MapPoints, customerTracking = false) {
  const positions = [...pointArray(points), ...(points.route?.line ?? [])];
  const [first, second] = positions;
  if (!first) return;
  const dialog = customerTracking ? map.getContainer().closest("dialog[data-customer-tracking]") : null;
  const inset = dialog ? Number.parseFloat(getComputedStyle(dialog).getPropertyValue("--journey-sheet-inset")) || 0 : 0;
  const top = dialog ? 68 : 32;
  const side = dialog ? 46 : 32;
  const bottom = dialog ? Math.min(inset + 48, Math.max(48, map.getSize().y - top - 70)) : 32;
  if (!second && !dialog) map.setView(first, 15, { animate: false });
  else map.fitBounds(positions, { paddingTopLeft: [side, top], paddingBottomRight: [side, bottom], maxZoom: second ? 16 : 15, animate: false });
}

function ReadOnlyCourierMap({ location, destination, restaurant = null, route, copy, locale, viewport, scope, legacyLayout = false, customerTracking = false }: MapPoints & {
  copy: (typeof translations)[keyof typeof translations];
  locale: string;
  viewport: { current: Viewport | null };
  legacyLayout?: boolean;
  customerTracking?: boolean;
  scope: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const current = useRef<MapPoints>({ location, destination, restaurant, route });
  const renderPoints = useRef<((points: MapPoints) => void) | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useLayoutEffect(() => {
    current.current = { location, destination, restaurant, route };
    renderPoints.current?.(current.current);
  }, [location, destination, restaurant, route]);

  useEffect(() => {
    let disposed = false;
    const basemapRequest = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observer: ResizeObserver | undefined;
    let sheetDialog: HTMLDialogElement | null = null;
    let resizeSheet: (() => void) | undefined;
    let instance: LeafletMap | undefined;
    void import("leaflet").then(async (leaflet) => {
      if (disposed || !container.current) return;
      const view = leaflet.map(container.current, {
        zoomControl: false,
        scrollWheelZoom: false,
        zoomAnimation: false,
      });
      instance = view;
      map.current = view;
      const saved = viewport.current?.scope === scope ? viewport.current : null;
      let restoring = Boolean(saved);
      let routeLine: Polyline | null = null;
      let courierMarker: Marker | null = null;
      let destinationMarker: Marker | null = null;
      let restaurantMarker: Marker | null = null;
      const inVisibleArea = (point: [number,number]) => {
        if (!customerTracking) return view.getBounds().contains(point);
        const xy = view.latLngToContainerPoint(point);
        const dialog = container.current?.closest("dialog[data-customer-tracking]");
        const inset = dialog ? Number.parseFloat(getComputedStyle(dialog).getPropertyValue("--journey-sheet-inset")) || 0 : 0;
        const size = view.getSize();
        return xy.x >= 18 && xy.x <= size.x - 18 && xy.y >= 46 && xy.y <= size.y - inset - 20;
      };
      renderPoints.current = (points) => {
        const firstRoute = Boolean(points.route && !routeLine);
        if (points.route) {
          if (routeLine) routeLine.setLatLngs(points.route.line);
          else routeLine = leaflet.polyline(points.route.line, { color: "#007b72", weight: 5, interactive: false, className: "mz-tracking-road" })
            .addTo(view).bringToBack();
        } else {
          routeLine?.remove();
          routeLine = null;
        }
        if (points.location) {
          const coord = latLng(points.location);
          if (courierMarker) courierMarker.setLatLng(coord);
          else courierMarker = leaflet.marker(coord, {
            interactive: false, keyboard: false,
            icon: leaflet.divIcon({ className: "mz-tracking-courier " + styles.courierPin + (customerTracking ? " " + styles.scooterPin : ""), iconSize: customerTracking ? [40, 48] : [32, 32], iconAnchor: customerTracking ? [20, 24] : [16, 16],
              html: customerTracking ? '<svg class="mz-scooter" width="40" height="48" viewBox="0 0 40 48" aria-hidden="true"><path d="M17 2h6v8h-6zM17 39h6v7h-6z" fill="#243637"/><path d="M12 7h16l3 9-3 20H12L9 16z" fill="#ffda35" stroke="#173d3e" stroke-width="2"/><rect x="10" y="29" width="20" height="12" rx="3" fill="#173d3e" stroke="white" stroke-width="1.5"/><path d="M15 17h10l4 10H11z" fill="#fff" stroke="#173d3e" stroke-width="1.5"/><circle cx="20" cy="13" r="5.5" fill="#fff" stroke="#173d3e" stroke-width="2"/><path d="M8 18h24M16 34h8" stroke="#173d3e" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l5-8 3 8h4l-3-9h-2m1-4h3M8 9H5"/></svg>' }),
          }).addTo(view);
          const heading = legacyLayout ? null : customerRouteHeading(points.location, points.route?.line);
          const marker = courierMarker.getElement();
          marker?.setAttribute("aria-label", copy.courier);
          if (marker) {
            if (styles.directional) marker.classList.toggle(styles.directional, heading !== null);
            marker.style.setProperty("--tracking-heading", heading === null ? "0deg" : heading + "deg");
          }
        } else {
          courierMarker?.remove();
          courierMarker = null;
        }
        if (points.destination) {
          const coord = latLng(points.destination);
          if (destinationMarker) destinationMarker.setLatLng(coord);
          else destinationMarker = leaflet.marker(coord, {
            interactive: false, keyboard: false,
            icon: leaflet.divIcon({ className: "mz-tracking-destination " + styles.homePin + (customerTracking ? " " + styles.placePin : ""), iconSize: customerTracking ? [36, 42] : [30, 30], iconAnchor: customerTracking ? [18, 41] : [15, 15],
              html: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7M5 9v11h14V9m-9 11v-6h4v6"/></svg>' }),
          }).addTo(view);
          destinationMarker.getElement()?.setAttribute("aria-label", copy.destination);
        } else {
          destinationMarker?.remove();
          destinationMarker = null;
        }
        if (points.restaurant) {
          const coord = latLng(points.restaurant);
          if (restaurantMarker) restaurantMarker.setLatLng(coord);
          else restaurantMarker = leaflet.marker(coord, { keyboard: false, interactive: false,
            icon: leaflet.divIcon({ className: "mz-tracking-restaurant " + styles.restaurantPin + (customerTracking ? " " + styles.placePin : ""), iconSize: customerTracking ? [36, 42] : [32,32], iconAnchor: customerTracking ? [18,41] : [16,16],
              html: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 10h16l-2-6H6zM5 10v10h14V10M10 20v-6h4v6"/></svg>' }) }).addTo(view);
          restaurantMarker.getElement()?.setAttribute("aria-label", locale === "ru" ? "Ресторан" : "Restoran");
        } else { restaurantMarker?.remove(); restaurantMarker = null; }
        if (!restoring && (firstRoute || !pointArray(points).every(inVisibleArea))) fitPoints(view, points, customerTracking);
        restoring = false;
      };
      if (saved) {
        view.setView(saved.center, saved.zoom, { animate: false });
        const points = current.current;
        const required = [...pointArray(points), ...(points.route?.line ?? [])];
        if (!required.every(point => view.getBounds().pad(-0.08).contains(point))) fitPoints(view, points, customerTracking);
      } else fitPoints(view, current.current, customerTracking);
      renderPoints.current(current.current);
      if (customerTracking) {
        sheetDialog = container.current.closest("dialog[data-customer-tracking]");
        resizeSheet = () => { view.invalidateSize({pan:false}); fitPoints(view, current.current, true); };
        sheetDialog?.addEventListener("journey-sheet-resize", resizeSheet);
        if (!saved) resizeSheet();
      }
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => view.invalidateSize());
        observer.observe(container.current);
      }

      const tiles = await createMazettoBasemap(leaflet, view, locale, basemapRequest.signal);
      if (disposed) return;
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
    }).catch(() => { if (!disposed) setState("failed"); });
    return () => {
      disposed = true;
      basemapRequest.abort();
      clearTimeout(timer);
      observer?.disconnect();
      if (resizeSheet) sheetDialog?.removeEventListener("journey-sheet-resize", resizeSheet);
      if (instance) {
        const center = instance.getCenter();
        viewport.current = { center: [center.lat, center.lng], zoom: instance.getZoom(), scope };
        instance.remove();
      }
      map.current = null;
      renderPoints.current = null;
    };
  }, [scope, viewport, locale, customerTracking, legacyLayout, copy]);

  return (
    <>
      <div ref={container} role="region" aria-label={copy.map} tabIndex={-1} className={(legacyLayout ? legacy : styles).map} />
      {state === "failed" ? <p role="status" className={(legacyLayout ? legacy : styles).failure}>{copy.noMap}</p> : null}
      {state === "ready" ? (
        <button className={(legacyLayout ? legacy : styles).recenter} aria-label={copy.center} type="button" onClick={() => {
          if (map.current) fitPoints(map.current, current.current, customerTracking);
        }}>
          {customerTracking ? <Navigation size={20} fill="currentColor" aria-hidden="true" /> : <LocateFixed size={20} aria-hidden="true" />}
        </button>
      ) : null}
    </>
  );
}
