"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useId, useRef, useState } from "react";
import { MapPin, Radio, RotateCw } from "lucide-react";
import type { CircleMarker, Map as LeafletMap } from "leaflet";
import styles from "./live-courier-tracking.module.css";
import {
  sanitizeCourierTracking,
  TRACKING_ACTIVE_POLL_MS,
  TRACKING_FRESH_MS,
  TRACKING_WAIT_POLL_MS,
} from "@/lib/courier-tracking.mjs";

type Location = {
  latitude: number;
  longitude: number;
  updatedAt: string;
  accuracyMeters?: number;
};

type StateName = "loading" | "waiting" | "active" | "stale" | "ended" | "unavailable";

const translations = {
  uz: {
    title: "Kuryerni kuzatish",
    map: "Kuryerning joylashuv xaritasi",
    loading: "Joylashuv tekshirilmoqda",
    waiting: "Kuryer joylashuvini hali ulashmadi.",
    active: "Joylashuv yangilanmoqda",
    stale: "So‘nggi joylashuv eskirgan. Yangi signal kutilmoqda.",
    ended: "Bu buyurtma uchun kuzatuv tugadi.",
    unavailable: "Joylashuvni hozir tekshirib bo‘lmadi.",
    refreshed: "Oxirgi yangilanish",
    refresh: "Qayta tekshirish",
    noMap: "Xarita yuklanmadi. Yangilanish vaqti quyida.",
  },
  ru: {
    title: "Отследить курьера",
    map: "Карта местоположения курьера",
    loading: "Проверяем местоположение",
    waiting: "Курьер ещё не поделился местоположением.",
    active: "Местоположение обновляется",
    stale: "Данные устарели. Ждём новое местоположение.",
    ended: "Отслеживание этого заказа завершено.",
    unavailable: "Не удалось проверить местоположение.",
    refreshed: "Последнее обновление",
    refresh: "Проверить ещё раз",
    noMap: "Карта не загрузилась. Время обновления указано ниже.",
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
  const [view, setView] = useState<{ scope: string; state: StateName; location: Location | null } | null>(null);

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
    function display(state: StateName, location: Location | null = null) {
      if (!disposed) setView({ scope, state, location });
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
        clearTimeout(expires);
        if (status === "active" && location) {
          display("active", location);
          interval = TRACKING_ACTIVE_POLL_MS;
          expires = setTimeout(
            () => display("stale"),
            Math.max(0, Math.min(TRACKING_FRESH_MS, Date.parse(location.updatedAt) + TRACKING_FRESH_MS - Date.now())),
          );
        } else {
          const next = status === "waiting" || status === "stale" || status === "ended" ? status : "unavailable";
          display(next);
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
  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <div className={styles.header}>
        <div className={styles.icon} aria-hidden="true">
          {location ? <Radio size={20} /> : <MapPin size={20} />}
        </div>
        <div>
          <h2 id={titleId} className={styles.title}>{copy.title}</h2>
          <p role="status" className={styles.status}>{copy[state]}</p>
        </div>
      </div>
      {location ? (
        <>
          <ReadOnlyCourierMap location={location} title={copy.map} failure={copy.noMap} />
          <p className={styles.timestamp}>
            {copy.refreshed}:{" "}
            <time dateTime={location.updatedAt}>{new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "uz-UZ", {
              hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Tashkent",
            }).format(new Date(location.updatedAt))}</time>
          </p>
        </>
      ) : null}
      {state === "unavailable" || state === "stale" ? (
        <button type="button" onClick={() => setRetry((value) => value + 1)}
          className={styles.retry}>
          <RotateCw size={15} aria-hidden="true" /> {copy.refresh}
        </button>
      ) : null}
    </section>
  );
}

function ReadOnlyCourierMap({ location, title, failure }: { location: Location; title: string; failure: string }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<CircleMarker | null>(null);
  const current = useRef(location);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    current.current = location;
    if (!map.current || !marker.current) return;
    const point: [number, number] = [location.latitude, location.longitude];
    marker.current.setLatLng(point);
    map.current.panTo(point, { animate: false });
  }, [location]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observer: ResizeObserver | undefined;
    let instance: LeafletMap | undefined;
    void import("leaflet").then((leaflet) => {
      if (disposed || !container.current) return;
      const initial: [number, number] = [current.current.latitude, current.current.longitude];
      instance = leaflet.map(container.current, {
        zoomControl: false,
        dragging: false,
        keyboard: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        touchZoom: false,
        zoomAnimation: false,
      }).setView(initial, 15);
      map.current = instance;
      marker.current = leaflet.circleMarker(initial, {
        radius: 9, fillColor: "#004f55", fillOpacity: 1, color: "#fff", weight: 3,
      }).addTo(instance);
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
      tiles.addTo(instance);
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => instance?.invalidateSize({ pan: false }));
        observer.observe(container.current);
      }
    }).catch(() => { if (!disposed) setState("failed"); });
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer?.disconnect();
      instance?.remove();
      map.current = null;
      marker.current = null;
    };
  }, []);

  return (
    <div className={styles.mapFrame}>
      <div ref={container} role="region" aria-label={title} tabIndex={-1}
        className={styles.map} hidden={state === "failed"} />
      {state === "failed" ? <p role="status" className={styles.failure}>{failure}</p> : null}
    </div>
  );
}
