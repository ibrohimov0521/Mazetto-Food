"use client";

import { ArrowLeft, ExternalLink, LocateFixed, MapPin, Navigation2, PackageCheck, Phone, Route, Truck } from "lucide-react";
import type { LatLngTuple, Map as LeafletMap, LayerGroup } from "leaflet";
import { useEffect, useMemo, useRef, useState } from "react";
import { courierFetch } from "./courier-fetch";
import { gpsFreshnessRemaining, isCurrentGpsFix } from "./courier-gps-freshness.mjs";
import styles from "./courier-route-map.module.css";
import { courierCallHref, externalCourierDirections, nextCourierManeuver } from "./courier-route-guidance.mjs";
import "leaflet/dist/leaflet.css";

type Point = { latitude: number; longitude: number };
type Stop = { orderId: string; destination: Point; arrivalSeconds: number };
type Plan = {
  status: string;
  origin?: Point;
  updatedAt?: string;
  geometry?: LatLngTuple[];
  stops?: Stop[];
  totalDistanceMeters?: number;
  steps?: { type: string; modifier?: string; name?: string; distanceMeters: number }[];
};
export type RouteOrder = { id: string; number: string; address: string; point: LatLngTuple | null; phone?: string | null; due?: number };
const statusText: Record<string, string> = {
  empty: "Yo‘ldagi buyurtma yo‘q.",
  "waiting-for-gps": "Marshrut uchun aniq GPS signali kutilmoqda.",
  "expired-gps": "Joylashuv eskirdi. Yangi GPS signali kutilmoqda.",
  "missing-destination": "Yo‘ldagi buyurtmalardan birining xarita nuqtasi yo‘q.",
  "too-many-stops": "Bir vaqtda 10 tagacha manzil hisoblanadi.",
  "no-road-route": "Bu manzilgacha yo‘l topilmadi.",
  offline: "Marshrut ulanmayapti. Qayta urinib ko‘ring.",
};
const pair = ({ latitude, longitude }: Point): LatLngTuple => [latitude, longitude];

export function CourierRouteMap({orders, selectedOrderId, selectOrder, close, handover, busy}: {
  orders: RouteOrder[];
  selectedOrderId: string | null;
  selectOrder: (id: string) => void;
  close: () => void;
  handover: (id: string) => void;
  busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tileHost = useRef<HTMLDivElement>(null);
  const leaflet = useRef<typeof import("leaflet") | null>(null);
  const map = useRef<LeafletMap | null>(null);
  const path = useRef<LayerGroup | null>(null);
  const bounds = useRef<LatLngTuple[]>([]);
  const viewKey = useRef("");
  const manualViewport = useRef(false);
  const fittingViewport = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    const host = tileHost.current;
    if (!host) return;
    let disposed = false;
    const observer = new ResizeObserver(() => map.current?.invalidateSize());
    observer.observe(host);
    void import("leaflet").then((L) => {
      if (disposed) return;
      leaflet.current = L;
      map.current = L.map(host, {zoomControl:false, attributionControl:true}).setView([41.22,69.22],13);
      map.current.on("dragstart zoomstart", () => {
        if (!fittingViewport.current) manualViewport.current = true;
      });
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom:19, keepBuffer:1, referrerPolicy:"strict-origin", attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      });
      tiles.on("tileerror", () => { if (!disposed) setTilesUnavailable(true); });
      tiles.on("tileload", () => { if (!disposed) setTilesUnavailable(false); });
      tiles.addTo(map.current);
      path.current = L.layerGroup().addTo(map.current);
      setMapReady(true);
    }).catch(() => { if (!disposed) setMapError(true); });
    return () => {
      disposed = true;
      observer.disconnect();
      map.current?.remove();
      map.current = null;
      path.current = null;
      viewKey.current = "";
    };
  }, []);
  const orderKey = useMemo(() => orders.map(order => order.id).sort().join("|"), [orders]);
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let pending: AbortController | undefined;
    let newestFixAt = 0;
    const canPoll = () => document.visibilityState === "visible" && navigator.onLine;
    const refresh = async () => {
      if (disposed || pending || !canPoll()) return;
      const request = new AbortController();
      pending = request;
      try {
        const response = await courierFetch<Plan>("/courier/navigation/plan", {
          cache:"no-store", signal: request.signal, timeoutMs: 9500,
        });
        if (disposed || pending !== request || request.signal.aborted || !canPoll()) return;
        if (response.status === "ready") {
          if (!gpsFreshnessRemaining(response.updatedAt)) {
            setPlan(current => current?.status === "ready" && gpsFreshnessRemaining(current.updatedAt)
              ? current : {status:"expired-gps"});
            return;
          }
          if (!isCurrentGpsFix(response.updatedAt, newestFixAt)) return;
          newestFixAt = Date.parse(response.updatedAt ?? "");
        }
        setPlan(response);
      } catch {
        if (!disposed && pending === request && !request.signal.aborted && canPoll()) setPlan({status:"offline"});
      } finally {
        if (pending === request) {
          pending = undefined;
          if (!disposed && canPoll()) timer = window.setTimeout(refresh,8000);
        }
      }
    };
    const connectivity = () => {
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
      setPlan(navigator.onLine ? null : {status:"offline"});
      if (canPoll()) void refresh();
    };
    document.addEventListener("visibilitychange", connectivity);
    window.addEventListener("online", connectivity);
    window.addEventListener("offline", connectivity);
    connectivity();
    return () => {
      disposed = true;
      pending?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange",connectivity);
      window.removeEventListener("online",connectivity);
      window.removeEventListener("offline",connectivity);
    };
  }, [orderKey,revision]);
  useEffect(() => {
    if (plan?.status !== "ready") return;
    const timer = window.setTimeout(() => {
      setPlan(current => current === plan ? { status: "expired-gps" } : current);
    }, Math.max(0, gpsFreshnessRemaining(plan.updatedAt)));
    return () => window.clearTimeout(timer);
  }, [plan]);
  const byId = useMemo(() => new Map(orders.map(order => [order.id,order])),[orders]);
  const ready = plan?.status === "ready" && !!plan.origin && !!plan.geometry?.length;
  const stops = useMemo(() => ready ? (plan?.stops ?? []).filter(stop => byId.has(stop.orderId)) : [],
    [byId, plan, ready]);
  const next = stops[0];
  const selected = selectedOrderId ? byId.get(selectedOrderId) : next ? byId.get(next.orderId) : undefined;
  const selectedStop = stops.find(stop => stop.orderId === selected?.id);
  const maneuver = ready && next ? nextCourierManeuver(plan?.steps) : null;
  const call = busy ? null : courierCallHref(selected?.phone);
  const external = busy ? null : externalCourierDirections(selected?.point);
  const collected = selected?.due;
  const paymentText = typeof collected === "number" && Number.isFinite(collected)
    ? collected > 0 ? new Intl.NumberFormat("uz-UZ").format(collected) + " so‘m olinadi" : "To‘langan" : null;
  const rows = useMemo(() => {
    const plannedIds = new Set(stops.map(stop => stop.orderId));
    return [
      ...stops.flatMap(stop => {
        const order = byId.get(stop.orderId);
        return order ? [{ id: stop.orderId, order, point: pair(stop.destination), stop }] : [];
      }),
      ...orders.filter(order => !plannedIds.has(order.id)).map(order => ({ id: order.id, order, point: order.point, stop: undefined })),
    ];
  }, [byId, orders, stops]);
  const routeKey = rows.map(row=>row.id).join("|");
  useEffect(() => {
    const L = leaflet.current, target = path.current, instance = map.current;
    if (!mapReady || !target || !L || !instance) return;
    target.clearLayers();
    const line = ready ? plan?.geometry ?? [] : [];
    if (line.length) {
      L.polyline(line,{color:"#ffffff",weight:9,opacity:.9}).addTo(target);
      L.polyline(line,{color:"#006b65",weight:5,opacity:1}).addTo(target);
    }
    const here = ready && plan?.origin ? pair(plan.origin) : null;
    if (here) L.circleMarker(here,{radius:8,color:"#fff",weight:3,fillColor:"#008576",fillOpacity:1}).addTo(target);
    const markers: LatLngTuple[] = here ? [here] : [];
    rows.forEach((row,index)=>{
      if (!row.point) return;
      markers.push(row.point);
      const badge = L.divIcon({className:styles.stopMarker ?? "",html:String(index+1),iconSize:[29,29],iconAnchor:[14,14]});
      L.marker(row.point,{icon:badge,title:"Manzil "+String(index+1)}).addTo(target);
    });
    bounds.current = line.length ? [...line,...markers] : markers;
    const fitId = routeKey+"|"+(line.length>0);
    if (bounds.current.length && viewKey.current !== fitId) {
      if (!manualViewport.current) {
        fittingViewport.current = true;
        instance.fitBounds(L.latLngBounds(bounds.current),{padding:[42,62],maxZoom:16,animate:false});
        fittingViewport.current = false;
      }
      viewKey.current=fitId;
    }
  }, [mapReady,plan,ready,routeKey,rows]);
  const reframe = () => {
    const instance = map.current;
    if (!instance || !leaflet.current || !bounds.current.length) return;
    manualViewport.current = true;
    fittingViewport.current = true;
    if (ready && plan?.origin) instance.setView(pair(plan.origin), instance.getZoom(), {animate:false});
    else instance.fitBounds(leaflet.current.latLngBounds(bounds.current),{padding:[42,62],maxZoom:16,animate:false});
    fittingViewport.current = false;
  };
  return <dialog ref={dialog} className={styles.dialog} aria-label="Kuryer marshruti" onCancel={(event)=>{event.preventDefault();close();}}>
    <div className={styles.stage}>
      <div ref={tileHost} className={styles.map} aria-label="Yetkazish yo‘li xaritasi" />
      <div className={styles.bar}>
        <button type="button" className={styles.control} onClick={close} aria-label="Buyurtmalarga qaytish"><ArrowLeft size={22}/></button>
        <span className={styles.heading}><Truck size={18}/> Yo‘lda <small>{rows.length}</small></span>
        <button type="button" className={styles.control} onClick={reframe} aria-label="Marshrutni markazlash" disabled={!mapReady||!rows.some(row=>row.point)}><LocateFixed size={22}/></button>
      </div>
      {maneuver && <div className={styles.guidance} aria-label="Keyingi yo‘l ko‘rsatmasi">
        <Navigation2 size={19} aria-hidden="true" />
        <div>
          <strong>{maneuver.instruction}</strong>
          <small>{maneuver.distanceMeters >= 1000
            ? (maneuver.distanceMeters/1000).toLocaleString("uz-UZ",{maximumFractionDigits:1}) + " km"
            : Math.round(maneuver.distanceMeters) + " m"}{maneuver.street ? " · " + maneuver.street : ""}</small>
        </div>
      </div>}
      {(mapError||tilesUnavailable) && <p className={styles.notice} role="status">Ko‘chalar xaritasi vaqtincha yuklanmadi.</p>}
    </div>
    <section className={styles.sheet} aria-label="Yetkazish manzillari">
      <div className={styles.summary}>
        <div>
          <div className={styles.eyebrow}><Route size={15}/> {selected ? "Tanlangan manzil" : "Yetkazish marshruti"}</div>
          <strong className={styles.eta}>{selected
            ? "#" + selected.number + (selectedStop ? " · " + Math.max(1,Math.ceil(selectedStop.arrivalSeconds/60)) + " daqiqa" : "")
            : "Yo‘ldagi buyurtmalar"}</strong>
        </div>
        {typeof plan?.totalDistanceMeters === "number" && ready && <span className={styles.distance}>{(plan.totalDistanceMeters/1000).toLocaleString("uz-UZ",{maximumFractionDigits:1})} km jami</span>}
      </div>
      {!ready && <p className={styles.status} role="status">{plan ? statusText[plan.status] ?? "Marshrut hozircha mavjud emas." : "Marshrut hisoblanmoqda…"}</p>}
      <ol className={styles.stops}>
        {rows.map((row,index)=><li key={row.id}>
          <span className={styles.number}>{row.point ? index+1 : <MapPin size={14}/>}</span>
          <button type="button" className={styles.stopChoice} aria-pressed={selected?.id === row.id}
            aria-label={"#" + row.order.number + " manzilini tanlash"} onClick={() => selectOrder(row.id)}>
            <strong>{"#" + row.order.number}</strong>
            <small>{row.order.address || "Yetkazish manzili"}</small>
          </button>
          {row.stop && <small>{row.id === next?.orderId ? "Tavsiya · " : ""}{Math.max(1,Math.ceil(row.stop.arrivalSeconds/60))} daq.</small>}
        </li>)}
      </ol>
      {selected && <details className={styles.orderTools}>
        <summary>Manzil va to‘lov</summary>
        {selected.address && <p>{selected.address}</p>}
        {paymentText && <p>{paymentText}</p>}
        <div className={styles.toolActions}>
          {call && <a href={call}><Phone size={15} aria-hidden="true"/> Mijozga qo‘ng‘iroq</a>}
          {external && <a href={external} target="_blank" rel="noopener noreferrer"
            aria-label="Google Maps’da tanlangan manzilni ochish; manzil koordinatasi uzatiladi">
            <ExternalLink size={15} aria-hidden="true"/> Google Maps
          </a>}
        </div>
      </details>}
      <footer className={styles.actions}>
        {plan?.status==="offline" ? <button type="button" className={styles.secondary} onClick={()=>{setPlan(null);setRevision(x=>x+1);}}>Qayta urinish</button> :
        <button type="button" className={styles.secondary} onClick={close}>Buyurtmalar</button>}
        {selected && <button type="button" className={styles.primary} disabled={busy} onClick={()=>handover(selected.id)}><PackageCheck size={16}/> #{selected.number} topshirish</button>}
      </footer>
    </section>
  </dialog>;
}
