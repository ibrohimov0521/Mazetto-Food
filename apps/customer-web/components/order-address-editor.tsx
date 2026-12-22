"use client";
import { useEffect, useRef, useState } from "react";
import { MapPin, X } from "lucide-react";
import DeliveryMap from "./delivery-map";
import { isDeliveryLocation, type DeliveryLocation, type DeliveryPoint } from "@/lib/delivery-location";
import { useLocale } from "next-intl";
import "./order-address-editor.css";

type Anchor = { latitude: number; longitude: number };
function meters(a: Anchor, b: Anchor) {
  const rad = Math.PI / 180;
  const x = Math.sin((b.latitude-a.latitude)*rad/2)**2 + Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((b.longitude-a.longitude)*rad/2)**2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(Math.min(1,x)),Math.sqrt(Math.max(0,1-x)));
}
export function OrderAddressEditor({ value, onClose, onSave }: { value: unknown; onClose: () => void; onSave: (location: DeliveryLocation) => Promise<unknown> }) {
  const locale = useLocale();
  const ru = locale === "ru";
  const dialog = useRef<HTMLDialogElement>(null);
  const valid = isDeliveryLocation(value) ? value : null;
  const [location,setLocation] = useState<DeliveryLocation | null>(valid);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const original = value && typeof value === "object" && "originalPoint" in value ? value.originalPoint : valid;
  const anchor = original && typeof original === "object" && "latitude" in original && "longitude" in original &&
    typeof original.latitude === "number" && typeof original.longitude === "number" ? { latitude: original.latitude, longitude: original.longitude } : null;
  const distance = anchor && location ? meters(anchor,location) : null;
  useEffect(() => { const node=dialog.current; if(node && !node.open) node.showModal(); return () => { if(node?.open) node.close(); }; },[]);
  function choose(point: DeliveryPoint) {
    setError("");
    setLocation(previous => previous ? { ...previous, ...point } : null);
  }
  async function save() {
    if (!location || distance === null || distance > 100 || busy || !location.address.trim() || !location.house.trim()) return;
    setBusy(true); setError("");
    // Send only schema-allowed fields; the server keeps the original anchor.
    const {latitude, longitude, source, accuracyMeters, address, house, apartment, entrance, floor, landmark} = location;
    try { await onSave({latitude,longitude,source,...(accuracyMeters===undefined?{}:{accuracyMeters}),address,house,apartment,entrance,floor,landmark}); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : ru ? "Не удалось сохранить адрес" : "Manzil saqlanmadi"); }
    finally { setBusy(false); }
  }
  const fields = [["address",ru?"Улица":"Ko‘cha",200],["house",ru?"Дом":"Uy",40],["apartment",ru?"Квартира":"Xonadon",20],["entrance",ru?"Подъезд":"Kirish",20],["floor",ru?"Этаж":"Qavat",20],["landmark",ru?"Комментарий":"Mo‘ljal",120]] as const;
  return <dialog ref={dialog} className="mf-edit-order-address" aria-label={ru?"Изменить адрес":"Manzilni o‘zgartirish"} onCancel={event=>{event.preventDefault();if(!busy)onClose();}}>
    <header><h2><MapPin size={20} />{ru?"Изменить адрес":"Manzilni o‘zgartirish"}</h2><button type="button" disabled={busy} onClick={onClose} aria-label={ru?"Закрыть":"Yopish"}><X size={20}/></button></header>
    {location && anchor ? <>
      <p role="status" data-over-limit={distance!==null&&distance>100}>{ru?"От исходной точки":"Dastlabki nuqtadan"}: {Math.round(distance??0)} / 100 m</p>
      <DeliveryMap point={location} center={anchor} onChange={choose}/>
      <div className="mf-edit-address-fields">{fields.map(([key,label,max])=><label key={key}>{label}<input maxLength={max} value={location[key]} onChange={event=>setLocation(previous=>previous?{...previous,[key]:event.target.value}:null)} disabled={busy}/></label>)}</div>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="mf-edit-address-confirm" onClick={()=>void save()} disabled={busy||distance===null||distance>100||location.address.trim().length<3||!location.house.trim()}>{busy?(ru?"Сохраняем…":"Saqlanmoqda…"):(ru?"Сохранить адрес":"Manzilni saqlash")}</button>
    </>:<p>{ru?"Для этого заказа нет исходной точки. Свяжитесь с рестораном.":"Dastlabki xarita nuqtasi yo‘q. Restoran bilan bog‘laning."}</p>}
  </dialog>;
}
