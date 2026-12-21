"use client";

import { ArrowLeft, ChevronDown, ExternalLink, LocateFixed, MapPin, Navigation2, PackageCheck, Phone, Route, Truck } from "lucide-react";
import type { LatLngTuple, Map as LeafletMap, LayerGroup } from "leaflet";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type RoutePoint, useCourierRoutePlan } from "./use-courier-route-plan";
import type { CourierGpsState } from "./courier-location-sharing";
import styles from "./courier-route-map.module.css";
import { courierCallHref, externalCourierDirections, nextCourierManeuver } from "./courier-route-guidance.mjs";
import { gpsFreshnessRemaining } from "./courier-gps-freshness.mjs";
import "leaflet/dist/leaflet.css";

export type RouteOrder = { id: string; number: string; address: string; point: LatLngTuple | null; phone?: string | null; due?: number };
const statusText: Record<string, string> = {
  empty: "Yo‘ldagi buyurtma yo‘q.",
  "waiting-for-gps": "Marshrut uchun aniq GPS signali kutilmoqda.",
  "expired-gps": "Joylashuv eskirdi. Yangi GPS signali kutilmoqda.",
  "missing-destination": "Yo‘ldagi buyurtmalardan birining xarita nuqtasi yo‘q.",
  "too-many-stops": "Bir vaqtda 10 tagacha manzil hisoblanadi.",
  "no-road-route": "Bu manzilgacha yo‘l topilmadi.",
  offline: "Marshrut xizmati bilan aloqa yo‘q.",
};
const pair = ({ latitude, longitude }: RoutePoint): LatLngTuple => [latitude, longitude];

export const courierRouteHash = "#marshrut";
type RouteView = { panel: "stops" | "details" | null; arrival: string | null };
const baseView: RouteView = { panel: null, arrival: null };
const routeViewKey = "mazettoCourierRouteView";
const readView = (): RouteView | undefined => window.history.state?.[routeViewKey];
const writeView = (view: RouteView, replace = false) => {
  const write = replace ? window.history.replaceState : window.history.pushState;
  write.call(window.history,{[routeViewKey]:view},"",courierRouteHash);
};

export function enterCourierRouteView() {
  if (window.location.hash === courierRouteHash && readView()) return;
  if (window.location.hash === courierRouteHash) {
    // A direct link has no underlying courier list entry to return to.
    window.history.replaceState(null,"",window.location.pathname+window.location.search);
  }
  writeView(baseView);
}

export function CourierRouteMap({orders, selectedOrderId, selectOrder, close, handover, busy, localFix, gpsDenied}: {
  orders: RouteOrder[];
  selectedOrderId: string | null;
  selectOrder: (id: string) => void;
  close: () => void;
  handover: (id: string) => void;
  busy: boolean;
  localFix: CourierGpsState;
  gpsDenied: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const tileHost = useRef<HTMLDivElement>(null);
  const leaflet = useRef<typeof import("leaflet") | null>(null);
  const map = useRef<LeafletMap | null>(null);
  const path = useRef<LayerGroup | null>(null);
  const bounds = useRef<LatLngTuple[]>([]);
  const viewKey = useRef("");
  const manualViewport = useRef(false);
  const fittingViewport = useRef(false);
  const [view, setView] = useState(() => readView() ?? baseView);
  const openPanel = view.panel;
  const backPending = useRef(false);
  const afterBack = useRef<RouteView | null>(null);
  useEffect(() => {
    const onPop = () => {
      backPending.current = false;
      const target = window.location.hash === courierRouteHash ? readView() : undefined;
      const replacement = afterBack.current;
      afterBack.current = null;
      if (target && replacement) writeView(replacement,true);
      setView(target ? replacement ?? target : baseView);
    };
    window.addEventListener("popstate",onPop);
    return () => window.removeEventListener("popstate",onPop);
  }, []);
  const requestBack = useCallback(() => {
    if (backPending.current) return;
    if (window.location.hash !== courierRouteHash || !readView()) { close(); return; }
    backPending.current = true;
    window.history.back();
  }, [close]);
  const closePanel = useCallback(() => {
    if (readView()?.panel) requestBack();
  }, [requestBack]);
  const choosePanel = (panel: Exclude<RouteView["panel"],null>) => {
    if (backPending.current) return;
    if (openPanel === panel) { requestBack(); return; }
    const nextView = {...view,panel};
    writeView(nextView,Boolean(openPanel));
    setView(nextView);
  };
  const recordArrival = (id: string) => {
    if (backPending.current) return;
    const nextView = { panel: null, arrival: id };
    if (openPanel && view.arrival) {
      // Replace the previous arrival screen, not the current panel on top of it.
      afterBack.current = nextView;
      requestBack();
      return;
    }
    writeView(nextView,Boolean(openPanel || view.arrival));
    setView(nextView);
  };
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    const sheet = sheetRef.current;
    if (!node || !sheet) return;
    node.showModal();
    const syncSheetHeight = () => node.style.setProperty("--route-sheet-height", `${sheet.offsetHeight}px`);
    const observer = new ResizeObserver(syncSheetHeight);
    observer.observe(sheet);
    syncSheetHeight();
    return () => {
      observer.disconnect();
      node.close();
    };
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
  const [, expireLocalFix] = useState(0);
  useEffect(() => {
    if (!localFix) return;
    const remaining = gpsFreshnessRemaining(new Date(localFix.timestamp).toISOString());
    if (!remaining) return;
    const timer = window.setTimeout(() => expireLocalFix(n => n + 1), remaining + 1);
    return () => window.clearTimeout(timer);
  }, [localFix]);
  const localPoint = !gpsDenied && localFix && gpsFreshnessRemaining(new Date(localFix.timestamp).toISOString())
    ? localFix.position : null;
  const orderKey = useMemo(() => orders.map(order => order.id).sort().join("|"), [orders]);
  const { plan, refresh } = useCourierRoutePlan(orderKey);
  const byId = useMemo(() => new Map(orders.map(order => [order.id,order])),[orders]);
  const ready = !gpsDenied && plan?.status === "ready" && !!plan.origin && !!plan.geometry?.length;
  const stops = useMemo(() => ready ? (plan?.stops ?? []).filter(stop => byId.has(stop.orderId)) : [],
    [byId, plan, ready]);
  const next = stops[0];
  const selected = (selectedOrderId ? byId.get(selectedOrderId) : undefined) ??
    (next ? byId.get(next.orderId) : orders[0]);
  const arrived = !!selected && view.arrival === selected.id;
  useEffect(() => {
    // A removed or superseded stop must not leave a hidden Back step.
    if (!openPanel && view.arrival && !arrived) requestBack();
  }, [openPanel,view.arrival,arrived,requestBack]);
  const selectedStop = stops.find(stop => stop.orderId === selected?.id);
  const maneuver = ready && next?.orderId === selected?.id && !arrived ? nextCourierManeuver(plan?.steps) : null;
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
  const selectedIndex = rows.findIndex(row => row.id === selected?.id);
  useEffect(() => {
    const L = leaflet.current, target = path.current, instance = map.current;
    if (!mapReady || !target || !L || !instance) return;
    target.clearLayers();
    const line = ready ? plan?.geometry ?? [] : [];
    if (line.length) {
      L.polyline(line,{color:"#ffffff",weight:9,opacity:.9}).addTo(target);
      L.polyline(line,{color:"#006b65",weight:5,opacity:1}).addTo(target);
    }
    const here = localPoint ?? (ready && plan?.origin ? pair(plan.origin) : null);
    if (here) L.circleMarker(here,{className:"mazetto-courier-local-fix",radius:8,color:"#fff",weight:3,fillColor:"#008576",fillOpacity:1}).addTo(target);
    const markers: LatLngTuple[] = here ? [here] : [];
    rows.forEach((row,index)=>{
      if (!row.point) return;
      markers.push(row.point);
      const badge = L.divIcon({className:[styles.stopMarker, row.id === selected?.id ? styles.activeMarker : ""].filter(Boolean).join(" "),html:`<span aria-hidden="true">${index+1}</span>`,iconSize:[44,44],iconAnchor:[22,22]});
      L.marker(row.point,{icon:badge,title:"Manzil "+String(index+1)}).on("click", () => {
        selectOrder(row.id);
        closePanel();
      }).addTo(target);
    });
    bounds.current = line.length ? [...line,...markers] : markers;
    const fitId = routeKey+"|"+(line.length>0)+"|"+Boolean(here);
    if (bounds.current.length && viewKey.current !== fitId) {
      if (!manualViewport.current) {
        fittingViewport.current = true;
        instance.fitBounds(L.latLngBounds(bounds.current),{
          paddingTopLeft:[36,102], paddingBottomRight:[36,(sheetRef.current?.offsetHeight ?? 164)+20], maxZoom:16,animate:false,
        });
        fittingViewport.current = false;
      }
      viewKey.current=fitId;
    }
  }, [mapReady,plan,ready,routeKey,rows,selected?.id,selectOrder,localPoint,closePanel]);
  const reframe = () => {
    const instance = map.current;
    if (!instance || !leaflet.current || !bounds.current.length) return;
    manualViewport.current = true;
    fittingViewport.current = true;
    if (localPoint || (ready && plan?.origin)) instance.setView(localPoint ?? pair(plan!.origin!), instance.getZoom(), {animate:false});
    else instance.fitBounds(leaflet.current.latLngBounds(bounds.current),{padding:[42,62],maxZoom:16,animate:false});
    fittingViewport.current = false;
  };
  return <dialog ref={dialog} className={styles.dialog} aria-label="Kuryer marshruti" onCancel={(event)=>{event.preventDefault(); requestBack();}}>
    <div className={styles.stage}>
      <div ref={tileHost} className={styles.map} aria-label="Yetkazish yo‘li xaritasi" />
      <div className={styles.bar}>
        <button type="button" className={styles.control} onClick={requestBack} aria-label={openPanel ? "Xarita panelini yopish" : arrived ? "Kelganlik belgisini bekor qilish" : "Buyurtmalarga qaytish"}><ArrowLeft size={22}/></button>
        <span className={styles.heading}><Truck size={18}/> Yo‘lda <small>{rows.length}</small></span>
        <button type="button" className={styles.control} onClick={reframe} aria-label="Marshrutni markazlash" disabled={!mapReady||(!localPoint&&!rows.some(row=>row.point))}><LocateFixed size={22}/></button>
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
    <section ref={sheetRef} className={styles.sheet} data-expanded={openPanel !== null} aria-label="Yetkazish manzillari">
      <div className={styles.summary}>
        <div className={styles.summaryText}>
          {selected ? (
            <button type="button" className={styles.addressButton} aria-controls={openPanel === "details" ? "courier-map-details" : undefined}
              aria-expanded={openPanel === "details"} onClick={() => choosePanel("details")}>
              <MapPin size={17} aria-hidden="true" />
              <span>{selected.address || "Manzil kiritilmagan"}</span>
            </button>
          ) : <strong>Yo‘ldagi buyurtmalar</strong>}
          <div className={styles.meta}>
            <span className={styles.eyebrow}><Route size={14} aria-hidden="true"/> {arrived ? "Yetib keldingiz" : next && selected?.id === next.orderId ? "Keyingi manzil" : selected ? "Tanlangan manzil" : "Yetkazish marshruti"}</span>
            {selected && <span className={styles.orderReference}>#{selected.number}</span>}
            {selectedStop && !arrived && <span className={styles.distance}>~{Math.max(1, Math.ceil(selectedStop.arrivalSeconds / 60))} daq.</span>}
          </div>
        </div>
        {rows.length > 1 && <button className={styles.queueButton} type="button"
          aria-expanded={openPanel === "stops"} aria-controls={openPanel === "stops" ? "courier-map-stops" : undefined}
          aria-label="Yetkazish navbati" onClick={() => choosePanel("stops")}>
          {selectedIndex + 1}/{rows.length}<ChevronDown size={16} aria-hidden="true" />
        </button>}
      </div>
      {paymentText && <p className={styles.payment} data-due={Boolean(collected && collected > 0)}>{paymentText}</p>}
      {!ready && <div className={styles.status} role="status">
        <span>{gpsDenied ? "GPS ruxsati yo‘q. Telefon sozlamasida joylashuvga ruxsat bering." : plan ? statusText[plan.status] ?? "Marshrut hozircha mavjud emas." : "Marshrut hisoblanmoqda…"}</span>
        {plan?.status === "offline" && <button type="button" className={styles.retry} onClick={refresh}>Qayta urinish</button>}
      </div>}
      {openPanel === "stops" && <ol className={styles.stops} id="courier-map-stops">
        {rows.map((row,index)=><li key={row.id}>
          <span className={styles.number}>{row.point ? index+1 : <MapPin size={14}/>}</span>
          <button type="button" className={styles.stopChoice} aria-pressed={selected?.id === row.id}
            aria-label={"#" + row.order.number + " manzilini tanlash"} onClick={() => { selectOrder(row.id); closePanel(); }}>
            <strong>{"#" + row.order.number}</strong>
            <small>{row.order.address || "Yetkazish manzili"}{!row.point ? " · Xarita nuqtasi yo‘q" : ""}</small>
          </button>
          {row.stop && <small>{Math.max(1,Math.ceil(row.stop.arrivalSeconds/60))} daq.</small>}
        </li>)}
      </ol>}
      {selected && openPanel === "details" && <section className={styles.orderTools} id="courier-map-details" aria-label="Manzil tafsilotlari">
        {!selected.point && <p>Bu manzilning xarita nuqtasi yo‘q.</p>}
        <div className={styles.toolActions}>
          {external && <a href={external} target="_blank" rel="noopener noreferrer"
            aria-label="Google Maps’da tanlangan manzilni ochish; manzil koordinatasi uzatiladi">
            <ExternalLink size={15} aria-hidden="true"/> Google Maps
          </a>}
        </div>
      </section>}
      {selected && <div className={styles.currentActions}>
        {call && <a className={styles.secondary} href={call} aria-label="Mijozga qo‘ng‘iroq"><Phone size={18} aria-hidden="true"/></a>}
        <button type="button" className={styles.primary} disabled={busy}
          onClick={() => { if (arrived) handover(selected.id); else recordArrival(selected.id); }}>
          {arrived ? <PackageCheck size={18} aria-hidden="true"/> : <MapPin size={18} aria-hidden="true"/>}
          {arrived ? "#" + selected.number + " topshirish" : "Yetib keldim"}
        </button>
      </div>}
    </section>
  </dialog>;
}
