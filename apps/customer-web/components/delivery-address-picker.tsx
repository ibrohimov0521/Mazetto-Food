"use client";
import { useLocale, useTranslations } from "next-intl";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Home,
  MapPin,
  DoorOpen,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
} from "lucide-react";
import { MapStage } from "./map-stage";
import { useCheckoutRuntime } from "../lib/checkout-runtime";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";

import {
  deliveryAddressText,
  deliveryFieldErrors,
  isDeliveryLocation,
  missingDeliveryField,
  readLastAddressId,
  rememberAddressId,
} from "../lib/delivery-location";
import type {
  DeliveryLocation,
  DeliveryPoint,
  SavedAddress,
} from "../lib/delivery-location";

const DeliveryMap = dynamic(() => import("./delivery-map"), {
  ssr: false,
  loading: MapLoading,
});
function MapLoading() {
  const t = useTranslations("Customer");
  return <div className="mf-map-placeholder" role="status">{t("xarita_yuklanmoqda_096f31db")}</div>;
}

const emptyDetails = {
  address: "",
  house: "",
  apartment: "",
  entrance: "",
  floor: "",
  landmark: "",
};
type Details = typeof emptyDetails;
type InvalidField = "point" | "address" | "house" | "label" | null;

export function DeliveryAddressPicker({
  value,
  onChange,
  center,
  deliveryTiers,
  deliveryMaxKm,
  error,
  disabled = false,
  onBusyChange,
  onRemove,
}: {
  value: DeliveryLocation | null;
  onChange: (value: DeliveryLocation | null) => void;
  center?: { latitude: number; longitude: number } | null | undefined;
  deliveryTiers?: import("../lib/delivery-radius.mjs").DeliveryMapTier[] | null | undefined;
  deliveryMaxKm?: number | null | undefined;
  error?: string | undefined;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onRemove?: (location: DeliveryLocation) => void;
}) {
  const t = useTranslations("Customer");
  const locale = useLocale();
  const { customer, refreshCustomer, request: apiFetch } = useCheckoutRuntime();
  const [saved, setSaved] = useState<SavedAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<Details>(emptyDetails);
  const [point, setPoint] = useState<DeliveryPoint | null>(null);
  const [label, setLabel] = useState(locale === "ru" ? "Дом" : "Uy");
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<InvalidField>(null);
  /*
   * Ko'cha nomi geokoderdan avtomatik to'ldirilganini eslab qolamiz.
   * Foydalanuvchi maydonni O'ZI tahrirlagan bo'lsa, keyingi nuqta tanlash
   * uning yozganini ALMASHTIRMASLIGI kerak — bu eng bezovta qiladigan xato.
   */
  const autoFilledAddress = useRef<string | null>(null);
  const autoFilledHouse = useRef<string | null>(null);
  const [locatingAddress, setLocatingAddress] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const request = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const operation = useRef(false);
  const draftId = useRef<string | null>(null);
  const currentIsSaved =
    value &&
    saved.some(
      (entry) =>
        entry.location.latitude === value.latitude &&
        entry.location.longitude === value.longitude &&
        entry.location.address === value.address &&
        entry.location.house === value.house,
    );
  const entries: SavedAddress[] =
    value && !currentIsSaved
      ? [
          {
            id: "current-address",
            label: "Tanlangan manzil",
            location: value,
            updatedAt: "",
          },
          ...saved,
        ]
      : saved;
  const selected = entries.find((entry) => entry.id === selectedId);
  const customerId = customer?.id ?? "guest";
  const currentValue = useRef(value);
  currentValue.current = value;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  /*
   * Xaritada nuqta tanlanganda ko'cha nomini avtomatik to'ldiradi.
   *
   * Ilgari foydalanuvchi ko'chani QO'LDA yozardi — bu checkout'dagi eng
   * ko'p tashlab ketiladigan qadam edi.
   *
   * FAIL-OPEN: geokoder javob bermasa hech narsa ko'rsatilmaydi va maydon
   * bo'sh qoladi — foydalanuvchi baribir qo'lda yoza oladi. Xato xabari
   * ATAYLAB yo'q: bu qulaylik, buyurtma uchun shart emas.
   */
  useEffect(() => {
    if (!editing || !point) return;

    let cancelled = false;
    // Sur-sur qilganda har bir oraliq nuqta uchun so'rov ketmasligi uchun.
    const timer = setTimeout(() => {
      setLocatingAddress(true);
      const query = new URLSearchParams({
        lat: String(point.latitude),
        lng: String(point.longitude),
        lang: "uz",
      });
      apiFetch<{ label: string; inCity: boolean; houseNumber?: string }>(
        "/geocoding/reverse?" + query.toString(),
      )
        .then((result) => {
          if (cancelled) return;
          const geocodedLabel = result?.label?.trim() ?? "";
          const houseNumber = result?.houseNumber?.trim() ?? "";
          if (!geocodedLabel && !houseNumber) return;
          /*
           * Nominatim to'liq zanjir qaytaradi ("uy, ko'cha, tuman, shahar,
           * viloyat, mamlakat, indeks"). Maydon uzunligi 200 ta belgi va
           * foydalanuvchiga ko'cha darajasi yetarli — boshidagi uch bo'lak
           * olinadi.
           */
          const labelParts = geocodedLabel
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean);
          if (houseNumber && labelParts[0] === houseNumber) {
            labelParts.shift();
          }
          const short = labelParts.slice(0, 3).join(", ");
          const previousAutoAddress = autoFilledAddress.current;
          const previousAutoHouse = autoFilledHouse.current;

          setDetails((previous) => {
            const addressWasEdited =
              Boolean(previous.address.trim()) &&
              previous.address.trim() !== previousAutoAddress;
            const houseWasEdited =
              Boolean(previous.house.trim()) &&
              previous.house.trim() !== previousAutoHouse;
            const nextAddress =
              short && !addressWasEdited ? short : previous.address;
            const nextHouse =
              houseNumber && !houseWasEdited ? houseNumber : previous.house;

            return nextAddress === previous.address &&
              nextHouse === previous.house
              ? previous
              : { ...previous, address: nextAddress, house: nextHouse };
          });

          if (short) autoFilledAddress.current = short;
          if (houseNumber) {
            autoFilledHouse.current = houseNumber;
            setInvalidField((current) =>
              current === "house" ? null : current,
            );
            setFormError((current) =>
              current === "Uy yoki bino raqamini kiriting." ? null : current,
            );
          }
        })
        .catch(() => {
          /* Fail-open: qo'lda kiritish har doim ochiq. */
        })
        .finally(() => {
          if (!cancelled) setLocatingAddress(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    /*
     * `details.address` ATAYLAB bog'liqlikda emas: har bir harf yozilganda
     * effekt qayta ishga tushib, so'rov toshqiniga aylanardi. Yozuvning
     * o'zi `setDetails` ning funksional shaklida qayta tekshiriladi, ya'ni
     * eskirgan qiymat ustiga yozilmaydi.
     */
  }, [editing, point?.latitude, point?.longitude, apiFetch]);

  const addressRequest = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (!customer?.accessToken) return apiFetch<T>(path, init);
      try {
        return await apiFetch<T>(path, {
          ...init,
          accessToken: customer.accessToken,
        });
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !error.message.includes("Sessiya muddati tugagan")
        )
          throw error;
        const refreshed = await refreshCustomer();
        if (!refreshed) throw error;
        return apiFetch<T>(path, {
          ...init,
          accessToken: refreshed.accessToken,
        });
      }
    },
    [customer?.accessToken, refreshCustomer, apiFetch],
  );

  const load = useCallback(async () => {
    if (!customerId) return;
    const version = ++request.current;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await addressRequest<SavedAddress[]>(
        "/customer/me/addresses",
      );
      if (version !== request.current) return;
      const valid = result.filter(
        (entry) =>
          typeof entry.id === "string" && isDeliveryLocation(entry.location),
      );
      setSaved(valid);
      const preferred =
        valid.find((entry) => entry.id === readLastAddressId(customerId)) ??
        valid[0];
      const active = currentValue.current;
      const matching = active
        ? valid.find(
            (entry) =>
              entry.location.latitude === active.latitude &&
              entry.location.longitude === active.longitude &&
              entry.location.address === active.address &&
              entry.location.house === active.house,
          )
        : null;
      setSelectedId((current) =>
        active
          ? (matching?.id ?? "current-address")
          : valid.some((entry) => entry.id === current)
            ? current
            : (preferred?.id ?? null),
      );
      if (!valid.length && !currentValue.current) setEditing(true);
    } catch (error) {
      if (version === request.current) {
        setLoadError(
          error instanceof Error ? error.message : "Manzillar yuklanmadi.",
        );
        setEditing(!currentValue.current);
      }
    } finally {
      if (version === request.current) setLoading(false);
    }
  }, [addressRequest, customerId]);

  useEffect(() => {
    void load();
    return () => {
      request.current++;
    };
  }, [load]);

  function edit(entry?: SavedAddress) {
    setFormError(null);
    setInvalidField(null);
    autoFilledAddress.current = null;
    autoFilledHouse.current = null;
    const id = entry?.id === "current-address" ? null : (entry?.id ?? null);
    setEditingId(id);
    draftId.current = id;
    setDetails(
      entry
        ? {
            address: entry.location.address,
            house: entry.location.house,
            apartment: entry.location.apartment,
            entrance: entry.location.entrance,
            floor: entry.location.floor,
            landmark: entry.location.landmark,
          }
        : emptyDetails,
    );
    setPoint(entry?.location ?? null);
    setLabel(entry?.label ?? "Uy");
    setSave(true);
    setEditing(true);
  }

  async function confirm() {
    if (operation.current || disabled) return;
    const missing = missingDeliveryField(point, details.address, details.house);
    const field = missing ?? (save && !label.trim() ? "label" : null);
    if (field) {
      setInvalidField(field);
      setFormError(
        field === "label" ? "Manzil nomini kiriting." : deliveryFieldErrors[field],
      );
      return;
    }
    if (!point) return;
    const next: DeliveryLocation = {
      ...point,
      ...(Object.fromEntries(
        Object.entries(details).map(([key, text]) => [key, text.trim()]),
      ) as Details),
    };
    operation.current = true;
    setBusy(true);
    setFormError(null);
    setInvalidField(null);
    try {
      if (save && customerId) {
        const id = editingId ?? draftId.current ?? crypto.randomUUID();
        draftId.current = id;
        const result = await addressRequest<SavedAddress>(
          "/customer/me/addresses/" + encodeURIComponent(id),
          {
            method: "PUT",
            body: JSON.stringify({ label: label.trim(), location: next }),
          },
        );
        if (!mounted.current) return;
        request.current++;
        setLoading(false);
        setLoadError(null);
        setSaved((previous) => [
          result,
          ...previous.filter((entry) => entry.id !== result.id),
        ]);
        setSelectedId(result.id);
        rememberAddressId(customerId, result.id);
      } else {
        setSelectedId(null);
      }
      onChange(next);
      setEditing(false);
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : "Manzil saqlanmadi. Qayta urinib ko'ring.",
      );
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setFormError(null);
    try {
      const removed = entries.find((entry) => entry.id === id);
      if (id !== "current-address") {
        await addressRequest(
          "/customer/me/addresses/" + encodeURIComponent(id),
          {
            method: "DELETE",
          },
        );
      }
      if (!mounted.current) return;
      request.current++;
      setLoading(false);
      setLoadError(null);
      const remaining = saved.filter((entry) => entry.id !== id);
      setSaved(remaining);
      setDeleteId(null);
      if (removed) onRemove?.(removed.location);
      if (selectedId === id) {
        setSelectedId(remaining[0]?.id ?? null);
        onChange(null);
      }
      if (!remaining.length) edit();
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Manzil o'chirilmadi.",
      );
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return (
    <fieldset
      className="mf-address-picker"
      data-form-error-scope
      disabled={disabled || busy}
      id="delivery-address"
      tabIndex={-1}
    >
      {loadError ? (
        <div className="mf-location-notice" role="alert">
          {localizeCustomerCopy(loadError, locale)}
          <button
            type="button"
            className="mf-text-command"
            onClick={() => void load()}
          >
            <RotateCw size={16} />
            {t("qayta_urinish_422d2790")}</button>
        </div>
      ) : null}
      {loading ? (
        <div className="mf-address-loading" role="status">
          {t("manzillar_yuklanmoqda_3a8dd281")}</div>
      ) : null}
      {!loading && !editing && entries.length > 0 ? (
        <div className="mf-saved-addresses">
          <p className="mf-address-question">{t("yetkazish_manzili_1de1c8d6")}</p>
          <div
            role="radiogroup"
            aria-label={t("saqlangan_manzillar_68b720a3")}
            className="mf-saved-list"
          >
            {entries.map((entry) => (
              <div
                className={
                  "mf-saved-row" +
                  (entry.id === selectedId ? " is-selected" : "")
                }
                key={entry.id}
              >
                <label className="mf-saved-select">
                  <input
                    type="radio"
                    name="saved-address"
                    value={entry.id}
                    checked={selectedId === entry.id}
                    onChange={() => {
                      setSelectedId(entry.id);
                      setDeleteId(null);
                    }}
                  />
                  <div>
                    <strong>{entry.label}</strong>
                    <p>{deliveryAddressText(entry.location)}</p>
                  </div>
                </label>
                <div className="mf-saved-tools">
                  <button
                    type="button"
                    className="mf-icon-control"
                    aria-label={localizeCustomerCopy(entry.label + " manzilini tahrirlash", locale)}
                    title={t("tahrirlash_d68b026b")}
                    onClick={() => edit(entry)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    className="mf-icon-control"
                    aria-label={localizeCustomerCopy(entry.label + " manzilini o'chirish", locale)}
                    title={t("o_chirish_85f07602")}
                    onClick={() => setDeleteId(entry.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {deleteId === entry.id ? (
                  <div className="mf-address-delete" role="alert">
                    <span>{t("savedAddressDeletePrompt", { address: entry.label || entry.location.address })}</span>
                    <button
                      type="button"
                      className="mf-text-command"
                      data-form-error-trigger
                      onClick={() => void remove(entry.id)}
                    >
                      {t("o_chirish_85f07602")}</button>
                    <button
                      type="button"
                      className="mf-text-command"
                      onClick={() => setDeleteId(null)}
                    >
                      {t("bekor_qilish_7e0b9a83")}</button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <div className="mf-address-bottom">
            <button
              type="button"
              className="mf-location-button is-primary"
              disabled={!selected}
              onClick={() => {
                if (!selected || !customerId) return;
                onChange(selected.location);
                rememberAddressId(customerId, selected.id);
              }}
            >
              <Check size={18} />
              {t("shu_manzilga_c7f850c2")}</button>
            <button
              type="button"
              className="mf-location-button"
              onClick={() => edit()}
            >
              <Plus size={18} />
              {t("yangi_manzil_00542a18")}</button>
          </div>
        </div>
      ) : null}
      {editing ? (
        <div className="mf-address-editor">
          <MapStage addressPicker locale={locale} title={t("manzilni_tasdiqlash_a5ab403c")}
            addressSummary={point ? [details.address, details.house].filter(Boolean).join(", ") || (locale === "ru" ? "Указать на карте" : "Xaritada belgilash") : locale === "ru" ? "Указать на карте" : "Xaritada belgilash"}
            addressInvalid={invalidField === "point"}
            map={
          <div
            className="mf-address-map-field"
            tabIndex={-1}
            aria-describedby={
              invalidField === "point" ? "delivery-point-error" : undefined
            }
          >
            <DeliveryMap
              point={point}
              center={center}
              deliveryTiers={deliveryTiers}
              deliveryMaxKm={deliveryMaxKm}
              onChange={(next) => {
                setPoint(next);
                setFormError(null);
                setInvalidField(null);
              }}
            />
          </div>
            }
            sheet={<>
            {invalidField === "point" ? (
              <p
                id="delivery-point-error"
                className="mf-field-error"
                role="alert"
              >
                {localizeCustomerCopy(formError, locale)}
              </p>
            ) : null}
          {locatingAddress ? (
            <p className="mf-location-notice" role="status">
              {t("manzil_aniqlanmoqda_0e9fa3cc")}</p>
          ) : null}
          <div className="mf-address-fields">
            <label className="mf-checkout-field mf-field-wide">
              <span className="mf-address-field-label"><MapPin size={15} aria-hidden="true" />{t("ko_cha_yoki_mahalla_605c9fea")}</span><input
                className="mf-input"
                aria-label={t("ko_cha_yoki_mahalla_605c9fea")}
                aria-invalid={invalidField === "address"}
                aria-describedby={
                  invalidField === "address"
                    ? "delivery-address-error"
                    : undefined
                }
                autoComplete="address-line1"
                placeholder={t("masalan_amir_temur_ko_chasi_037f2a14")}
                maxLength={200}
                value={details.address}
                onChange={(event) => {
                  autoFilledAddress.current = null;
                  setDetails({ ...details, address: event.target.value });
                  if (invalidField === "address") {
                    setInvalidField(null);
                    setFormError(null);
                  }
                }}
              />
              {invalidField === "address" ? (
                <span
                  id="delivery-address-error"
                  className="mf-field-error"
                  role="alert"
                >
                  {localizeCustomerCopy(formError, locale)}
                </span>
              ) : null}
            </label>
            <label className="mf-checkout-field">
              <span className="mf-address-field-label"><Home size={15} aria-hidden="true" />{t("uy_bino_34635c72")}</span><input
                className="mf-input"
                aria-label={t("uy_bino_34635c72")}
                aria-invalid={invalidField === "house"}
                aria-describedby={
                  invalidField === "house" ? "delivery-house-error" : undefined
                }
                autoComplete="address-line2"
                placeholder={t("12a_46a548c4")}
                maxLength={40}
                value={details.house}
                onChange={(event) => {
                  autoFilledHouse.current = null;
                  setDetails({ ...details, house: event.target.value });
                  if (invalidField === "house") {
                    setInvalidField(null);
                    setFormError(null);
                  }
                }}
              />
              {invalidField === "house" ? (
                <span
                  id="delivery-house-error"
                  className="mf-field-error"
                  role="alert"
                >
                  {localizeCustomerCopy(formError, locale)}
                </span>
              ) : null}
            </label>
            <label className="mf-checkout-field">
              <span className="mf-address-field-label"><DoorOpen size={15} aria-hidden="true" />{t("xonadon_8a4bbf1f")}</span><input
                className="mf-input"
                placeholder={t("ixtiyoriy_df2dc5bc")}
                maxLength={20}
                value={details.apartment}
                onChange={(event) =>
                  setDetails({ ...details, apartment: event.target.value })
                }
              />
            </label>
          </div>
          <details className="mf-address-extra">
            <summary>
              {t("mo_ljal_va_kirish_tafsilotlari_8492ceef")}<ChevronDown size={17} />
            </summary>
            <div className="mf-address-fields">
              <label className="mf-checkout-field">
                {t("kirish_yo_lagi_79a62381")}<input
                  className="mf-input"
                  placeholder="2"
                  maxLength={20}
                  value={details.entrance}
                  onChange={(event) =>
                    setDetails({ ...details, entrance: event.target.value })
                  }
                />
              </label>
              <label className="mf-checkout-field">
                {t("qavat_1a1772dd")}<input
                  className="mf-input"
                  placeholder="3"
                  maxLength={20}
                  value={details.floor}
                  onChange={(event) =>
                    setDetails({ ...details, floor: event.target.value })
                  }
                />
              </label>
              <label className="mf-checkout-field mf-field-wide">
                {t("mo_ljal_4700a7dc")}<input
                  className="mf-input"
                  placeholder={t("masalan_dorixona_yonidagi_kirish_08a3cf60")}
                  maxLength={120}
                  value={details.landmark}
                  onChange={(event) =>
                    setDetails({ ...details, landmark: event.target.value })
                  }
                />
              </label>
            </div>
          </details>
          <label className="mf-save-address">
            <input
              type="checkbox"
              checked={save}
              onChange={(event) => setSave(event.target.checked)}
            />
            <span>{t("keyingi_buyurtmalar_uchun_saqlash_8f0944c2")}</span>
          </label>
          {save ? (
            <div className="mf-address-labels">
              {["Uy", "Ish"].map((name) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={label === name}
                  className="mf-location-button"
                  onClick={() => setLabel(name)}
                >
                  <Home size={16} />
                  {name}
                </button>
              ))}
              <div className="mf-address-custom-label">
                <input
                  className="mf-input"
                  aria-label={t("manzil_nomi_0ef85300")}
                  aria-invalid={invalidField === "label"}
                  aria-describedby={
                    invalidField === "label"
                      ? "delivery-label-error"
                      : undefined
                  }
                  maxLength={40}
                  value={label}
                  onChange={(event) => {
                    setLabel(event.target.value);
                    if (invalidField === "label") {
                      setInvalidField(null);
                      setFormError(null);
                    }
                  }}
                  placeholder={t("manzil_nomi_0ef85300")}
                />
                {invalidField === "label" ? (
                  <span
                    id="delivery-label-error"
                    className="mf-field-error"
                    role="alert"
                  >
                    {localizeCustomerCopy(formError, locale)}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
          {formError && invalidField === null ? (
            <p
              className="mf-checkout-error mf-address-action-error"
              role="alert"
            >
              {localizeCustomerCopy(formError, locale)}
            </p>
          ) : null}
          <div className="mf-address-bottom">
            <button
              type="button"
              className="mf-location-button is-primary"
              data-form-error-trigger
              onClick={() => void confirm()}
            >
              <Check size={18} />
              {busy ? t("saqlanmoqda_b3818694") : t("manzilni_tasdiqlash_a5ab403c")}
            </button>
            {entries.length ? (
              <button
                type="button"
                className="mf-text-command"
                onClick={() => {
                  setEditing(false);
                  setFormError(null);
                }}
              >
                {t("saqlangan_manzillar_68b720a3")}</button>
            ) : null}
          </div>
            </>}
          />
        </div>
      ) : null}
      {(!editing && formError) || error ? (
        <p className="mf-checkout-error" role="alert">
          {localizeCustomerCopy((!editing && formError) || error, locale)}
        </p>
      ) : null}
    </fieldset>
  );
}
