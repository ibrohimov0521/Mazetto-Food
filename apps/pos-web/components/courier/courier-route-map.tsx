"use client";

import { ArrowLeft, LocateFixed, MapPin, PackageCheck, Route, Truck } from "lucide-react";
import type { LatLngTuple, Map as LeafletMap, LayerGroup } from "leaflet";
import { useEffect, useMemo, useRef, useState } from "react";
import { courierFetch } from "./courier-fetch";
import styles from "./courier-route-map.module.css";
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
};
export type RouteOrder = { id: string; number: string; address: string; point: LatLngTuple | null };
const statusText: Record<string, string> = {
  empty: "Yo‘ldagi buyurtma yo‘q.",
  "waiting-for-gps": "Marshrut uchun aniq GPS signali kutilmoqda.",
  "missing-destination": "Yo‘ldagi buyurtmalardan birining xarita nuqtasi yo‘q.",
  "too-many-stops": "Bir vaqtda 10 tagacha manzil hisoblanadi.",
  "no-road-route": "Bu manzilgacha yo‘l topilmadi.",
  offline: "Marshrut ulanmayapti. Qayta urinib ko‘ring.",
};
const pair = ({ latitude, longitude }: Point): LatLngTuple => [latitude, longitude];

export function CourierRouteMap({orders, close, handover, busy}: {
  orders: RouteOrder[];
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
    const foreground = () => document.visibilityState !== "hidden";
    const refresh = async () => {
      if (disposed || pending || !foreground()) return;
      const request = new AbortController();
      pending = request;
      try {
        const response = await courierFetch<Plan>("/courier/navigation/plan", {
          cache:"no-store", signal: request.signal, timeoutMs: 9500,
        });
        if (!disposed && foreground()) setPlan(response);
      } catch {
        if (!disposed && foreground()) setPlan({status:"offline"});
      } finally {
        if (pending === request) pending = undefined;
        if (!disposed) timer = window.setTimeout(refresh,8000);
      }
    };
    const visible = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (document.visibilityState === "visible") void refresh();
      else { pending?.abort(); setPlan(null); }
    };
    document.addEventListener("visibilitychange", visible);
    void refresh();
    return () => { disposed = true; pending?.abort(); window.clearTimeout(timer); document.removeEventListener("visibilitychange",visible); };
  }, [orderKey,revision]);
  const byId = useMemo(() => new Map(orders.map(order => [order.id,order])),[orders]);
  const ready = plan?.status === "ready" && !!plan.origin && !!plan.geometry?.length;
  const stops = ready ? plan?.stops ?? [] : [];
  const next = stops[0];
  const first = next ? byId.get(next.orderId) : orders[0];
  const rows = ready ? stops.map(stop=>({id:stop.orderId, order:byId.get(stop.orderId), point:pair(stop.destination)}))
    : orders.map(order=>({id:order.id, order, point:order.point}));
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
      instance.fitBounds(L.latLngBounds(bounds.current),{padding:[42,62],maxZoom:16,animate:false});
      viewKey.current=fitId;
    }
  }, [mapReady,plan,ready,routeKey,rows]);
  const reframe = () => {
    if (map.current && leaflet.current && bounds.current.length)
      map.current.fitBounds(leaflet.current.latLngBounds(bounds.current),{padding:[42,62],maxZoom:16,animate:false});
  };
  return <dialog ref={dialog} className={styles.dialog} aria-label="Kuryer marshruti" onCancel={(event)=>{event.preventDefault();close();}}>
    <div className={styles.stage}>
      <div ref={tileHost} className={styles.map} aria-label="Yetkazish yo‘li xaritasi" />
      <div className={styles.bar}>
        <button type="button" className={styles.control} onClick={close} aria-label="Buyurtmalarga qaytish"><ArrowLeft size={22}/></button>
        <span className={styles.heading}><Truck size={18}/> Yo‘lda <small>{rows.length}</small></span>
        <button type="button" className={styles.control} onClick={reframe} aria-label="Marshrutni markazlash" disabled={!mapReady||!rows.some(row=>row.point)}><LocateFixed size={22}/></button>
      </div>
      {(mapError||tilesUnavailable) && <p className={styles.notice} role="status">Ko‘chalar xaritasi vaqtincha yuklanmadi.</p>}
    </div>
    <section className={styles.sheet} aria-label="Yetkazish manzillari">
      <div className={styles.summary}>
        <div>
          <div className={styles.eyebrow}><Route size={15}/> {next ? "Keyingi manzil" : "Yetkazish marshruti"}</div>
          <strong className={styles.eta}>{next ? Math.max(1,Math.ceil(next.arrivalSeconds/60))+" daqiqa" : "Yo‘ldagi buyurtmalar"}</strong>
        </div>
        {typeof plan?.totalDistanceMeters === "number" && ready && <span className={styles.distance}>{(plan.totalDistanceMeters/1000).toLocaleString("uz-UZ",{maximumFractionDigits:1})} km jami</span>}
      </div>
      {!ready && <p className={styles.status} role="status">{plan ? statusText[plan.status] ?? "Marshrut hozircha mavjud emas." : "Marshrut hisoblanmoqda…"}</p>}
      <ol className={styles.stops}>
        {rows.map((row,index)=><li key={row.id}>
          <span className={styles.number}>{row.point ? index+1 : <MapPin size={14}/>}</span>
          <span><strong>{row.order ? "#"+row.order.number : "Yetkazish"}</strong><small>{row.order?.address || "Yetkazish manzili"}</small></span>
          {stops[index] && <small>{Math.max(1,Math.ceil(stops[index].arrivalSeconds/60))} daq.</small>}
        </li>)}
      </ol>
      <footer className={styles.actions}>
        {plan?.status==="offline" ? <button type="button" className={styles.secondary} onClick={()=>{setPlan(null);setRevision(x=>x+1);}}>Qayta urinish</button> :
        <button type="button" className={styles.secondary} onClick={close}>Buyurtmalar</button>}
        {first && <button type="button" className={styles.primary} disabled={busy} onClick={()=>handover(first.id)}><PackageCheck size={16}/> #{first.number} topshirish</button>}
      </footer>
    </section>
  </dialog>;
}
