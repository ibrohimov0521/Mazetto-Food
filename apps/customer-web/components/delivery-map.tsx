"use client";
import { useLocale, useTranslations } from "next-intl";

import { useEffect, useMemo, useRef, useState } from "react";
import { LocateFixed, MapPin, Minus, Plus, RotateCw } from "lucide-react";
import type { Map as LeafletMap } from "leaflet";
import { deliveryPointCoverage, normalizeDeliveryRadius, type DeliveryMapTier } from "../lib/delivery-radius.mjs";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";
import type { DeliveryPoint } from "../lib/delivery-location";
import {
  OUTSIDE_TASHKENT_MESSAGE,
  TASHKENT_CENTER,
  TASHKENT_LEAFLET_BOUNDS,
  isWithinTashkent,
} from "../lib/tashkent-bounds";

type Props = {
  point: DeliveryPoint | null;
  center?: { latitude: number; longitude: number } | null | undefined;
  deliveryTiers?: DeliveryMapTier[] | null | undefined;
  deliveryMaxKm?: number | null | undefined;
  onChange: (point: DeliveryPoint) => void;
  locateDevice?: (() => Promise<DeliveryPoint | null | undefined>) | undefined;
};

export default function DeliveryMap({
  point,
  center,
  deliveryTiers,
  deliveryMaxKm,
  onChange,
  locateDevice,
}: Props) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const emit = useRef<(next: DeliveryPoint) => void>(() => {});
  const currentPoint = useRef(point);
  const initialCenter = useRef(point ?? center ?? TASHKENT_CENTER);
  const gpsRequest = useRef(0);
  const gpsTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [mapApi, setMapApi] = useState<typeof import("leaflet") | null>(null);
  const centerLatitude = center?.latitude;
  const centerLongitude = center?.longitude;
  const coverage = useMemo(
    () => normalizeDeliveryRadius(centerLatitude === undefined || centerLongitude === undefined
      ? null : { latitude: centerLatitude, longitude: centerLongitude }, deliveryTiers, deliveryMaxKm),
    [centerLatitude, centerLongitude, deliveryTiers, deliveryMaxKm],
  );
  const maxRadiusKm = coverage?.extentKm;
  const pointCoverage = deliveryPointCoverage(point, center, deliveryTiers, deliveryMaxKm);
  const distance = new Intl.NumberFormat(locale === "ru" ? "ru-RU" : "uz-UZ", { maximumFractionDigits: 2 });
  const ringColor = (fee: number | null) => fee === 0 ? "#087c66" : fee === null ? "#486174" : "#99500c";
  const [mapError, setMapError] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  /*
   * Nuqta uch yo'l bilan tanlanadi: bosish, xaritani surish va GPS. Zona
   * tekshiruvi UCHALASI uchun ham shu yagona joyda — aks holda yangi manba
   * qo'shilganda tekshiruvni ulashni unutish oson bo'lardi.
   *
   * `maxBounds` surishni to'sadi, lekin GPS boshqa shahardan kelishi mumkin
   * va chekkadagi bosish ham chegaradan chiqib ketishi mumkin.
   */
  emit.current = (next: DeliveryPoint) => {
    if (!isWithinTashkent(next.latitude, next.longitude)) {
      setZoneError(OUTSIDE_TASHKENT_MESSAGE);
      return;
    }
    setZoneError(null);
    onChange(next);
  };
  currentPoint.current = point;
  if (!point && center) initialCenter.current = center;

  useEffect(() => {
    let disposed = false;
    let resize: ResizeObserver | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let instance: LeafletMap | undefined;
    let keyboard: ((event: KeyboardEvent) => void) | undefined;
    const element = container.current;
    setLocating(false);
    setReady(false);
    setMapApi(null);
    setMapError(null);
    void import("leaflet")
      .then((L) => {
        if (disposed || !container.current) return;
        const initial = currentPoint.current ?? initialCenter.current;
        instance = L.map(container.current, {
          zoomControl: false,
          scrollWheelZoom: false,
          attributionControl: true,
          zoomAnimation: false,
          fadeAnimation: false,
          markerZoomAnimation: false,
          // Yetkazish zonasidan tashqariga surib bo'lmaydi. Viskozitet 1.0 —
          // chekkaga yopishadi, "cho'zilib qaytish" effektisiz.
          maxBounds: TASHKENT_LEAFLET_BOUNDS,
          maxBoundsViscosity: 1,
          minZoom: 11,
        }).setView(
          [initial.latitude, initial.longitude],
          currentPoint.current ? 17 : 14,
        );
        map.current = instance;
        setMapApi(L);
        const tiles = L.tileLayer(
          process.env.NEXT_PUBLIC_MAP_TILE_URL ||
            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
          {
            maxZoom: 19,
            keepBuffer: 1,
            attribution:
              process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ||
              '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
          },
        ).addTo(instance);
        let loaded = 0;
        timeout = setTimeout(() => {
          if (!disposed && !loaded)
            setMapError("Xarita yuklanishi kechikmoqda.");
        }, 10000);
        tiles.on("tileload", () => {
          loaded++;
          if (!disposed) {
            setMapError(null);
            setReady(true);
          }
          clearTimeout(timeout);
        });
        tiles.on("tileerror", () => {
          if (!disposed && !loaded)
            setMapError("Xarita yuklanmadi. Internet aloqasini tekshiring.");
        });
        instance.on(
          "click",
          (event: { latlng: { lat: number; lng: number } }) => {
            gpsRequest.current++;
            clearTimeout(gpsTimeout.current);
            setGpsError(null);
            setLocating(false);
            const position = L.latLng(
              event.latlng.lat,
              event.latlng.lng,
            ).wrap();
            const next = {
              latitude: position.lat,
              longitude: position.lng,
              source: "map" as const,
            };
            emit.current(next);
            instance?.panTo(event.latlng, { animate: false });
          },
        );
        let userMove = false;
        const beginMove = () => {
          userMove = true;
          gpsRequest.current++;
          clearTimeout(gpsTimeout.current);
          setGpsError(null);
          setLocating(false);
        };
        instance.on("dragstart", beginMove);
        keyboard = (event) => {
          if (
            ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
              event.key,
            )
          )
            beginMove();
        };
        element?.addEventListener("keydown", keyboard, true);
        instance.on("moveend", () => {
          if (!instance || !userMove) return;
          userMove = false;
          const position = instance.getCenter().wrap();
          const previous = currentPoint.current;
          if (
            previous &&
            Math.abs(position.lat - previous.latitude) < 0.000001 &&
            Math.abs(position.lng - previous.longitude) < 0.000001
          )
            return;
          gpsRequest.current++;
          setLocating(false);
          emit.current({
            latitude: position.lat,
            longitude: position.lng,
            source: "map",
          });
        });
        resize = new ResizeObserver(() =>
          instance?.invalidateSize({ pan: false }),
        );
        resize.observe(container.current);
      })
      .catch(() => {
        if (!disposed) setMapError("Xarita ochilmadi. Qayta urinib ko'ring.");
      });
    return () => {
      disposed = true;
      gpsRequest.current++;
      clearTimeout(gpsTimeout.current);
      clearTimeout(timeout);
      resize?.disconnect();
      if (keyboard) element?.removeEventListener("keydown", keyboard, true);
      instance?.remove();
      map.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    const instance = map.current;
    if (!mapApi || !instance || !coverage || centerLatitude === undefined || centerLongitude === undefined) return;
    const origin: [number, number] = [centerLatitude, centerLongitude];
    const group = mapApi.layerGroup().addTo(instance);
    for (const { maxKm, fee } of [...coverage.rings].reverse()) {
      mapApi.circle(origin, {
        radius: maxKm * 1000,
        color: fee === 0 ? "#087c66" : fee === null ? "#486174" : "#99500c",
        weight: 2,
        ...(maxKm === coverage.maxKm ? { dashArray: "6 5" } : {}),
        fillOpacity: fee === 0 ? 0.08 : 0,
        interactive: false,
      }).addTo(group);
    }
    mapApi.circleMarker(origin, {
      radius: 5, color: "#fff", weight: 2, fillColor: "#133f38", fillOpacity: 1,
      interactive: false,
    }).addTo(group);
    return () => { group.remove(); };
  }, [centerLatitude, centerLongitude, coverage, mapApi]);

  useEffect(() => {
    const instance = map.current;
    if (point || !mapApi || !instance || centerLatitude === undefined || centerLongitude === undefined ||
        !Number.isFinite(centerLatitude) || !Number.isFinite(centerLongitude)) return;
    const origin: [number, number] = [centerLatitude, centerLongitude];
    if (maxRadiusKm) {
      // Unmounted Leaflet circles have no map projection. Build bounds from the center and diameter.
      instance.fitBounds(mapApi.latLng(origin).toBounds(maxRadiusKm * 2000),
        { padding: [20, 20], maxZoom: 15, animate: false });
    } else {
      instance.setView(origin, 14, { animate: false });
    }
  }, [centerLatitude, centerLongitude, maxRadiusKm, mapApi, point]);

  useEffect(() => {
    if (!point || !map.current) return;
    const current = map.current.getCenter();
    if (
      Math.abs(current.lat - point.latitude) > 0.000001 ||
      Math.abs(current.lng - point.longitude) > 0.000001
    ) {
      map.current.setView([point.latitude, point.longitude], 17, {
        animate: false,
      });
    }
  }, [point]);

  async function locate() {
    if (!window.isSecureContext) {
      setGpsError(
        "Joylashuv uchun saytni xavfsiz HTTPS manzilidan oching. Xaritadan ham tanlashingiz mumkin.",
      );
      return;
    }
    const request = ++gpsRequest.current;
    clearTimeout(gpsTimeout.current);
    setLocating(true);
    setGpsError(null);
    const fail = (message: string) => {
      if (request !== gpsRequest.current) return;
      gpsRequest.current++;
      clearTimeout(gpsTimeout.current);
      setLocating(false);
      setGpsError(message);
    };
    // Some devices keep waiting for a permission prompt beyond the native timeout.
    gpsTimeout.current = setTimeout(
      () =>
        fail(
          "Joylashuv aniqlash vaqti tugadi. Ruxsatni tekshiring yoki xaritadan tanlang.",
        ),
      12000,
    );
    function accept(position: DeliveryPoint) {
      if (request !== gpsRequest.current) return;
      if (
        !Number.isFinite(position.latitude) ||
        !Number.isFinite(position.longitude)
      ) {
        fail("Joylashuv aniqlanmadi. Xaritadan manzilni belgilang.");
        return;
      }
      clearTimeout(gpsTimeout.current);
      setLocating(false);
      emit.current(position);
    }
    try {
      const nativePoint = locateDevice ? await locateDevice() : undefined;
      if (request !== gpsRequest.current) return;
      if (nativePoint === null) {
        fail(
          "Telegram’da joylashuvga ruxsat bering yoki xaritadan manzilni tanlang.",
        );
        return;
      }
      if (nativePoint) {
        accept(nativePoint);
        return;
      }
      if (!navigator.geolocation) {
        fail("Bu qurilmada joylashuv aniqlanmadi. Xaritadan manzil tanlang.");
        return;
      }
      navigator.geolocation.getCurrentPosition(
        ({ coords }) =>
          accept({
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracyMeters: Math.min(coords.accuracy, 100000),
            source: "gps",
          }),
        (error) => {
          fail(
            error.code === 1
              ? "Joylashuvga ruxsat berilmadi. Xaritadan manzilni belgilang."
              : "Joylashuv aniqlanmadi. Qayta urining yoki xaritadan tanlang.",
          );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
      );
    } catch {
      fail("Joylashuvni aniqlab bo'lmadi. Xaritadan manzilni belgilang.");
    }
  }

  return (
    <div className="mf-delivery-map">
      {coverage ? (
        <div className="mf-map-coverage" aria-label={locale === "ru" ? "Зоны доставки" : "Yetkazish hududlari"}>
          {coverage.maxKm !== null ? <strong>{locale === "ru" ? "Максимум" : "Eng uzoq masofa"}: {distance.format(coverage.maxKm)} {locale === "ru" ? "км" : "km"}</strong> : null}
          <ul>
            {coverage.rings.filter(({ fee }) => fee !== null).map(({ maxKm, fee }) => (
              <li key={maxKm}>
                <span aria-hidden="true" className="mf-map-coverage-swatch" style={{ backgroundColor: ringColor(fee) }} />
                {locale === "ru" ? "До" : ""} {distance.format(maxKm)} {locale === "ru" ? "км" : "km gacha"}:{" "}
                {fee === 0 ? (locale === "ru" ? "бесплатно" : "bepul")
                  : `${distance.format(fee ?? 0)} ${locale === "ru" ? "сум" : "so‘m"}`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mf-map-surface">
        <div
          className="mf-map-canvas"
          ref={container}
          aria-label={t("yetkazish_manzili_xaritasi_90bc6c05")}
        />
        {!ready && !mapError ? (
          <div className="mf-map-loading" role="status">
            {t("xarita_yuklanmoqda_096f31db")}</div>
        ) : null}
        <MapPin
          className={"mf-map-pin" + (point ? " is-selected" : "")}
          size={38}
          strokeWidth={2.5}
          aria-hidden="true"
        />
        <div className="mf-map-zoom">
          <button
            type="button"
            className="mf-icon-control"
            aria-label={t("xaritani_yaqinlashtirish_bf6b9d84")}
            title={t("yaqinlashtirish_a033e83a")}
            onClick={() => map.current?.zoomIn()}
          >
            <Plus size={20} />
          </button>
          <button
            type="button"
            className="mf-icon-control"
            aria-label={t("xaritani_uzoqlashtirish_6f408cd7")}
            title={t("uzoqlashtirish_ce9f9381")}
            onClick={() => map.current?.zoomOut()}
          >
            <Minus size={20} />
          </button>
        </div>
      </div>
      <div className="mf-map-actions">
        <button
          type="button"
          className="mf-location-button is-primary"
          onClick={locate}
          disabled={locating}
        >
          <LocateFixed size={18} />
          <span>{locating ? t("aniqlanmoqda_619e2559") : t("joylashuvimni_aniqlash_374e3e6b")}</span>
        </button>
        <span
          className={"mf-point-status" + (point ? " is-selected" : "")}
          role="status"
        >
          <MapPin size={15} />
          {pointCoverage?.inside === false ? t("deliveryOutsideZone") :
            pointCoverage?.inside ? t("deliveryAvailable") :
              point ? t("nuqta_belgilandi_4b0cbd7d") : t("nuqta_tanlanmagan_dd2c1006")}
        </span>
      </div>
      {pointCoverage?.fee != null && (
        <p className="mf-location-notice" role="status">
          {t("deliveryZonePrice", { price: distance.format(pointCoverage.fee) })}
        </p>
      )}
      {point?.source === "gps" && (point.accuracyMeters ?? 0) > 100 ? (
        <p className="mf-location-notice">
          {t("gps_aniqligi_past_bino_joyini_xaritada_d617e0fe")}</p>
      ) : null}
      {zoneError ? (
        <p className="mf-location-notice" role="alert">
          {localizeCustomerCopy(zoneError, locale)}
        </p>
      ) : null}
      {gpsError ? (
        <p className="mf-location-notice" role="alert">
          {localizeCustomerCopy(gpsError, locale)}
        </p>
      ) : null}
      {mapError ? (
        <div className="mf-location-notice" role="alert">
          <span>{localizeCustomerCopy(mapError, locale)}</span>
          <button
            type="button"
            className="mf-text-command"
            onClick={() => setAttempt((value) => value + 1)}
          >
            <RotateCw size={16} />
            {t("qayta_yuklash_16bddda2")}</button>
        </div>
      ) : null}
    </div>
  );
}
