"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, CornerUpLeft, CornerUpRight, Flag, LocateFixed, RotateCw } from "lucide-react";
import type { Marker, Map as LeafletMap, Polyline } from "leaflet";
import { deliveryMapIcon } from "@mazetto/ui/delivery-map-icons";
import { courierRequest } from "../../lib/courier-request";
import { StaffDialog } from "../staff/staff-shell";
import staff from "../staff/staff.module.css";
import styles from "./courier-navigator.module.css";

type Point = { latitude: number; longitude: number };
type Step = { type: string; modifier?: string; name?: string; distanceMeters: number };
type Route = {
  geometry: [number, number][];
  steps: Step[];
  distanceMeters: number;
  durationSeconds: number;
};
type Navigation =
  | { status: "active"; origin: Point; destination: Point; route: Route }
  | { status: "unavailable"; origin?: Point; destination?: Point }
  | { status: "waiting"; destination: Point }
  | { status: "missingDestination" };

const labels = {
  waiting: "Kuryerning GPS signali kutilmoqda.",
  unavailable: "Marshrut vaqtincha topilmadi. Ulanish tiklanganda qayta tekshiriladi.",
  missingDestination: "Buyurtmada xarita nuqtasi yo‘q.",
};

export function CourierNavigator({
  id, title, address, destination, onClose, onArrival, onIssue,
}: {
  id: string; title: string; address: string;
  destination: Point | null;
  onClose: () => void; onArrival: () => void; onIssue: () => void;
}) {
  const [view, setView] = useState<Navigation | null>(null);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController | undefined;
    async function refresh() {
      if (disposed || request || document.hidden) return;
      const controller = new AbortController();
      request = controller;
      try {
        const data = await courierRequest<Navigation>(`/courier/orders/${encodeURIComponent(id)}/navigation`, {
          signal: controller.signal,
          timeoutMs: 7_000,
          cache: "no-store",
        });
        if (!controller.signal.aborted && !disposed) setView(data);
      } catch {
        if (!controller.signal.aborted && !disposed) setView({ status: "unavailable" });
      } finally {
        if (request === controller) {
          request = undefined;
          if (!disposed && !document.hidden) timer = setTimeout(() => void refresh(), 6_000);
        }
      }
    }
    function visibility() {
      clearTimeout(timer);
      request?.abort();
      request = undefined;
      setView(null);
      void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      clearTimeout(timer);
      request?.abort();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [id]);

  const route = view?.status === "active" ? view.route : null;
  const origin = view && "origin" in view ? view.origin ?? null : null;
  const end = view && "destination" in view ? view.destination ?? destination : destination;
  const next = route?.steps[1];
  const remaining = route?.steps[0]?.distanceMeters ?? 0;
  const turn = next?.modifier?.includes("left") ? "left" : next?.modifier?.includes("right") ? "right" : "straight";
  const roundabout = next?.type === "roundabout" || next?.type === "rotary";
  const TurnIcon = !route || next?.type === "arrive" ? Flag : roundabout ? RotateCw
    : turn === "left" ? CornerUpLeft : turn === "right" ? CornerUpRight : ArrowUp;
  const distance = new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 1 });
  const instruction = next?.type === "arrive" ? "Manzil yaqin" :
    roundabout ? "Aylanma yo‘l" :
    turn === "left" ? "Chapga buriling" : turn === "right" ? "O‘ngga buriling" : "To‘g‘ri yuring";

  return (
    <StaffDialog className={styles.dialog ?? ""} title={title} onClose={onClose}>
      <section className={styles.navigation}>
        <div className={styles.instruction}>
          <TurnIcon size={30} aria-hidden="true" />
          <div>
            <strong>{route ? instruction : "Yetkazish manzili"}</strong>
            <span>{route ? distance.format(Math.round(remaining)) + " m" : address}</span>
            {route && next?.name && <span>{next.name}</span>}
          </div>
        </div>
        {end && <NavigationMap origin={origin} destination={end} geometry={route?.geometry ?? null} />}
        <div className={styles.actions}>
          <div aria-live="polite" className={styles.summary}>
            {route ? <strong>{Math.ceil(route.durationSeconds / 60)} daqiqa · {distance.format(route.distanceMeters / 1000)} km</strong> :
              <span>{view && view.status !== "active" ? labels[view.status] : "Marshrut tekshirilmoqda…"}</span>}
            {route && <span>{address}</span>}
          </div>
          <button className={staff.primary} type="button" onClick={onArrival}><Flag size={17} aria-hidden="true" /> Manzilga yetdim</button>
          <button className={staff.button} type="button" onClick={onIssue}>Muammo bor</button>
        </div>
      </section>
    </StaffDialog>
  );
}

function NavigationMap({ origin, destination, geometry }: {
  origin: Point | null; destination: Point; geometry: Route["geometry"] | null;
}) {
  const node = useRef<HTMLDivElement>(null);
  const [leaflet, setLeaflet] = useState<typeof import("leaflet") | null>(null);
  const [failed, setFailed] = useState(false);
  const map = useRef<LeafletMap | null>(null);
  const courier = useRef<Marker | null>(null);
  const target = useRef<Marker | null>(null);
  const path = useRef<Polyline | null>(null);
  const following = useRef(true);
  const centeredOnRoute = useRef(false);
  const initialPoint = useRef(destination);

  useEffect(() => {
    let disposed = false;
    void import("leaflet").then(
      (module) => { if (!disposed) setLeaflet(module); },
      () => { if (!disposed) setFailed(true); },
    );
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (!leaflet || !node.current) return;
    const { latitude, longitude } = initialPoint.current;
    const instance = leaflet.map(node.current, { zoomControl: false, maxZoom: 19 }).setView([latitude, longitude], 16);
    const tiles = leaflet.tileLayer(process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(instance);
    tiles.on("tileerror", () => setFailed(true));
    tiles.on("load", () => setFailed(false));
    instance.on("dragstart", () => { following.current = false; });
    map.current = instance;
    const invalidate = () => instance.invalidateSize({ pan: false });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(invalidate) : null;
    resize?.observe(node.current);
    if (!resize) window.addEventListener("resize", invalidate);
    invalidate();
    return () => {
      resize?.disconnect();
      if (!resize) window.removeEventListener("resize", invalidate);
      instance.remove();
      map.current = null;
      courier.current = null;
      target.current = null;
      path.current = null;
    };
  }, [leaflet]);

  useEffect(() => {
    const instance = map.current;
    if (!leaflet || !instance) return;
    const end: [number, number] = [destination.latitude, destination.longitude];
    if (target.current) target.current.setLatLng(end);
    else target.current = leaflet.marker(end, { icon: leaflet.divIcon(deliveryMapIcon("finish")), interactive: false, keyboard: false }).addTo(instance);
    if (geometry) {
      if (path.current) path.current.setLatLngs(geometry);
      else path.current = leaflet.polyline(geometry, { color: "#007b72", weight: 6 }).addTo(instance);
    } else {
      path.current?.remove();
      path.current = null;
    }
    if (origin) {
      const fix: [number, number] = [origin.latitude, origin.longitude];
      if (courier.current) courier.current.setLatLng(fix);
      else courier.current = leaflet.marker(fix, { icon: leaflet.divIcon(deliveryMapIcon("courier")), interactive: false, keyboard: false, zIndexOffset: 100 }).addTo(instance);
      if (!following.current) return;
      if (!centeredOnRoute.current && path.current) {
        instance.fitBounds(path.current.getBounds(), { paddingTopLeft: [32, 50], paddingBottomRight: [32, 32], maxZoom: 17, animate: false });
        centeredOnRoute.current = true;
      } else if (!instance.getBounds().pad(-0.18).contains(fix)) {
        instance.panTo(fix, { animate: false });
      }
    } else {
      courier.current?.remove();
      courier.current = null;
    }
  }, [destination, geometry, leaflet, origin]);

  function center() {
    following.current = true;
    if (path.current) map.current?.fitBounds(path.current.getBounds(), { paddingTopLeft: [32, 50], paddingBottomRight: [32, 32], maxZoom: 17, animate: false });
    else {
      const point = origin ?? destination;
      map.current?.setView([point.latitude, point.longitude], 16, { animate: false });
    }
  }

  return (
    <div className={styles.mapFrame}>
      <div ref={node} className={styles.map} role="region" aria-label="Yetkazish marshruti xaritasi" />
      {failed && <p className={styles.mapError} role="status">Xarita fonini yuklab bo‘lmadi.</p>}
      <button aria-label="Xaritani markazlash" className={styles.recenter} type="button" onClick={center}>
        <LocateFixed size={20} aria-hidden="true" />
      </button>
    </div>
  );
}
