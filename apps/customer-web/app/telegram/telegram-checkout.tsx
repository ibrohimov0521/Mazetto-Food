"use client";

import { ArrowLeft, Banknote, ChevronDown, ChevronRight, PackageCheck, RotateCw, DoorOpen, House, List, MapPin, Phone, Truck } from "lucide-react";
import { useLocale as useOrderLocale, useTranslations } from "next-intl";
import {
  formatStorefrontMoney as orderMoney,
  formatStorefrontTimestamp,
  formatStorefrontProductCount,
  formatStorefrontShortTimestamp,
} from "@/lib/storefront-format.mjs";
import { useCallback, useEffect, useRef, useState } from "react";
import DeliveryMap from "@/components/delivery-map";
import { MapStage } from "@/components/map-stage";
import type { DeliveryMapCenter, DeliveryMapTier } from "@/lib/delivery-radius.mjs";
import { OrderAddressEditor } from "@/components/order-address-editor";
import { LiveCourierTracking } from "@/components/live-courier-tracking";
import { apiFetch } from "@/lib/api";
import { verifiedQuoteSetOffer } from "@/lib/cart-review.mjs";
import { resolveCheckoutBranch } from "@/lib/checkout-branch.mjs";
import {
  paymentMethodLabel,
  trackingLabel,
  trackingStatus,
  trackingSteps,
} from "@/lib/order-tracking";
import { orderStatusIcon } from "@/components/order-status-icon";
import {
  deliveryFieldErrors,
  missingDeliveryField,
  type DeliveryPoint,
  isDeliveryLocation,
} from "@/lib/delivery-location";
import styles from "./telegram-menu.module.css";
import checkoutStyles from "./telegram-checkout.module.css";
import orderStyles from "./telegram-orders.module.css";
import { useTelegramCheckoutCopy } from "./telegram-checkout-copy";
import { OrderLines, type OrderLine } from "./telegram-order-lines";

type CheckoutRequest = <T>(action: string, body?: object, signal?: AbortSignal) => Promise<T>;
type Options = {
  branches: {
    id: string; name: string; pickup: boolean; delivery: boolean;
    coordinates?: DeliveryMapCenter | null;
    deliveryTiers?: DeliveryMapTier[] | null;
    deliveryMaxKm?: number | null;
  }[];
  addresses: { id: string; label: string; location?: unknown }[];
  delivery: boolean;
  recipientPhone?: string;
};
type Quote = {
  ref: string;
  total: string;
  subtotal?: string;
  deliveryFee: string;
  address: string | null;
  items?: OrderLine[];
  setComparisonStatus?: "VARIANT_SELECTION_REQUIRED";
  setComparison?: { productId: string; name: string; subtotal: string; savings: string } | null;
};
type CheckoutField = "branch" | keyof typeof deliveryFieldErrors;
type OrderType = "pickup" | "delivery";
type NativeBackButton = {
  show(): void;
  hide(): void;
  onClick(listener: () => void): void;
  offClick(listener: () => void): void;
};
export type TrackedOrder = {
  id?: string;
  number: string;
  status: string;
  statusCode?: string;
  type?: "DELIVERY" | "PICKUP";
  createdAt?: string;
  total?: string;
};
type OrderDetails = TrackedOrder & {
  statusUpdatedAt?: string;
  branchName?: string;
  address?: string | null;
  deliveryLocation?: unknown;
  paymentMethod?: string | null;
  supportPhone?: string | null;
  deliveryFee?: string;
  subtotal?: string;
  items?: OrderLine[];
};
function trackStatus(order: TrackedOrder) {
  return order.statusCode
    ? trackingStatus({ status: order.statusCode, type: order.type ?? "PICKUP" })
    : "";
}
function isHistoryOrder(order: TrackedOrder) {
  const status = trackStatus(order);
  return status === "COMPLETED" || status === "CANCELLED";
}

export function TelegramCheckout({
  request,
  locateDevice,
  allowSetComparison = false,
  onComplete,
  onBack,
}: {
  request: CheckoutRequest;
  locateDevice: () => Promise<DeliveryPoint | null | undefined>;
  allowSetComparison?: boolean;
  onComplete: (order: TrackedOrder) => void;
  onBack: () => void;
}) {
  const { locale, copy } = useTelegramCheckoutCopy();
  const t = useTranslations("Customer");
  const [compareSet, setCompareSet] = useState(false);
  const [options, setOptions] = useState<Options | null>(null);
  const [type, setType] = useState<OrderType>("pickup");
  const [chosenBranch, setChosenBranch] = useState("");
  const [saved, setSaved] = useState("");
  const [savedEdited,setSavedEdited] = useState(false);
  const [point, setPoint] = useState<DeliveryPoint | null>(null);
  const [address, setAddress] = useState("");
  const [house, setHouse] = useState("");
  const [apartment, setApartment] = useState("");
  const [entrance,setEntrance] = useState("");
  const [floor,setFloor] = useState("");
  const [landmark,setLandmark] = useState("");
  const [quoted, setQuoted] = useState<{ key: string; quote: Quote } | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const quoteKey = JSON.stringify([type, chosenBranch, saved, savedEdited, point, address, house, apartment, entrance, floor, landmark, compareSet]);
  const quote = quoted?.key === quoteKey ? quoted.quote : null;
  const [quoteRetry, setQuoteRetry] = useState(0);
  const verifiedSetOffer = verifiedQuoteSetOffer(quote?.subtotal, quote?.setComparison);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ kind: "branches" | "quote" | "confirm"; message?: string } | null>(null);
  const shownErrorMessage = error && (locale === "uz" && error.message ? error.message
    : error.kind === "branches" ? copy.branchesFailed
    : error.kind === "quote" && (error.message === copy.outsideZone || error.message?.includes("yetkazib berish hududidan tashqarida")) ? copy.outsideZone
    : error.kind === "quote" ? copy.quoteFailed : copy.submitFailed);
  const pending = useRef(false);
  const quoteHeading = useRef<HTMLHeadingElement>(null);
  const [invalidField, setInvalidField] = useState<CheckoutField | null>(null);

  const branches =
    options?.branches.filter((item) =>
      type === "pickup" ? item.pickup : item.delivery,
    ) ?? [];
  const selectedBranch = resolveCheckoutBranch(branches, chosenBranch);
  const branch = selectedBranch?.id ?? "";
  const savedLocation = options?.addresses.find(item=>item.id===saved)?.location;
  const savedAddress = isDeliveryLocation(savedLocation) ? savedLocation : null;
  const missing: CheckoutField | null = !branch
    ? "branch"
    : type === "delivery" && (!saved || savedEdited)
      ? missingDeliveryField(point, address, house)
      : null;
  const shownError = missing === invalidField ? invalidField : null;
  const missingAction = missing === "branch" ? copy.missingBranchAction : missing === "point" ? copy.missingPointAction : missing === "address" ? copy.missingStreetAction : copy.missingHouseAction;

  function fieldError(field: CheckoutField) {
    if (shownError !== field) return null;
    const message = field === "branch"
      ? branches.length ? copy.branchRequired : copy.noBranch
      : field === "point" ? copy.pointRequired : field === "address" ? copy.streetRequired : copy.houseRequired;
    return (
      <span id={field + "-error"} className={styles.fieldError} role="alert">
        {message}
      </span>
    );
  }

  const load = useCallback(async () => {
    setError(null);
    try {
      const next = await request<Options>("options");
      setOptions(next);
      setType((current) => next.branches.some((entry) => entry[current])
        ? current
        : next.branches.some((entry) => entry.delivery) ? "delivery" : "pickup");
    } catch (cause) {
      setError({ kind: "branches", message: cause instanceof Error ? cause.message : "" });
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);


  const goBack = useCallback(() => {
    if (pending.current) return;
    const addressMap = document.querySelector<HTMLDialogElement>("dialog[data-address-map][open]");
    if (addressMap) {
      addressMap.dispatchEvent(new Event("cancel",{cancelable:true}));
      return;
    }
    setError(null);
    onBack();
  }, [onBack]);
  useEffect(() => {
    const app = (window as Window & { Telegram?: { WebApp?: { BackButton?: NativeBackButton } } }).Telegram?.WebApp;
    const button = app?.BackButton;
    if (!button) return;
    button.onClick(goBack);
    button.show();
    return () => {
      button.offClick(goBack);
      button.hide();
    };
  }, [goBack]);

  function selectType(next: OrderType) {
    if (next === type) return;
    setType(next);
    setChosenBranch(options?.branches.some((entry) => entry.id === branch && entry[next]) ? branch : "");
    setInvalidField(null);
    setError(null);
  }

  const addressEdited = useRef(false);
  const houseEdited = useRef(false);

  useEffect(() => {
    if (!point || type !== "delivery" || saved) return;
    const requestController = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({
        lat: String(point.latitude),
        lng: String(point.longitude),
        lang: locale,
      });
      void apiFetch<{ label: string; inCity: boolean; houseNumber?: string }>(
        "/geocoding/reverse?" + query,
        { signal: requestController.signal },
      )
        .then((result) => {
          if (!result?.inCity || requestController.signal.aborted) return;
          const parts = result.label
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean);
          if (result.houseNumber && parts[0] === result.houseNumber)
            parts.shift();
          if (!addressEdited.current)
            setAddress(parts.slice(0, 3).join(", ").slice(0, 200));
          if (!houseEdited.current)
            setHouse(result.houseNumber?.slice(0, 40) ?? "");
        })
        .catch(() => {
          // Map and manual address entry remain available.
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      requestController.abort();
    };
  }, [point, type, saved, locale]);

  function choosePoint(next: DeliveryPoint) {
    if (
      point?.latitude !== next.latitude ||
      point?.longitude !== next.longitude
    ) {
      if (!addressEdited.current) setAddress("");
      if (!houseEdited.current) setHouse("");
    }
    setPoint(next);
  }

  // Quote is bound to every input and expires on any edit. It is never an order.
  useEffect(() => {
    if (!options || missing) { setQuoteLoading(false); return; }
    const controller = new AbortController();
    setQuoteLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      const compare = allowSetComparison && compareSet ? { compareSet: true } : {};
      const payload = type === "pickup" ? { branchId: branch, ...compare }
        : saved && !savedEdited ? { branchId: branch, addressId: saved, ...compare }
        : { branchId: branch, location: { ...point, address, house, apartment, entrance, floor, landmark }, ...compare };
      void request<Quote>("quote", payload, controller.signal)
        .then(result => { if (!controller.signal.aborted) setQuoted({ key: quoteKey, quote: result }); })
        .catch(cause => { if (!controller.signal.aborted) { setQuoted(null); setError({ kind: "quote", message: cause instanceof Error ? cause.message : "" }); } })
        .finally(() => { if (!controller.signal.aborted) setQuoteLoading(false); });
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [options, missing, branch, type, saved, savedEdited, point, address, house, apartment, entrance, floor, landmark, compareSet, allowSetComparison, quoteKey, request, quoteRetry]);

  async function submit() {
    if (pending.current || quoteLoading) return;
    setError(null);
    if (missing) { setInvalidField(missing); return; }
    if (!quote) { setQuoteRetry(value => value + 1); return; }
    setInvalidField(null);
    pending.current = true;
    setBusy(true);
    try {
      onComplete(await request<TrackedOrder>("confirm", { ref: quote.ref }));
    } catch (cause) {
      setError({ kind: "confirm", message: cause instanceof Error ? cause.message : "" });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.panel} ${styles.actionPanel}`} data-action-docked={Boolean(options)} data-form-error-scope>
      <div className={checkoutStyles.headingRow}>
        <button
          className={styles.secondary}
          type="button"
          disabled={busy}
          aria-label={copy.back}
          onClick={goBack}
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m14 6-6 6 6 6" />
          </svg>
        </button>
        <h1 ref={quoteHeading} tabIndex={-1}>{copy.details}</h1>
      </div>
      {shownErrorMessage && <p role="alert" className={checkoutStyles.error}>{shownErrorMessage}</p>}
      {!options &&
        (error ? (
          <button className={styles.secondary} type="button" onClick={load}>
            {copy.refresh}
          </button>
        ) : (
          <p role="status">{copy.loadingBranches}</p>
        ))}
      {options && (
        <fieldset className={styles.checkoutFields} disabled={busy}>
          <div className={checkoutStyles.formSections}>
              <div className={`${styles.options} ${checkoutStyles.typeOptions}`} role="group" aria-label={copy.orderType}>
                <button
                  type="button"
                  aria-pressed={type === "pickup"}
                  onClick={() => selectType("pickup")}
                >
                  <House size={18} aria-hidden="true" />{copy.pickup}
                </button>
                {options.delivery && (
                  <button
                    type="button"
                    aria-pressed={type === "delivery"}
                    onClick={() => selectType("delivery")}
                  >
                    <Truck size={18} aria-hidden="true" />{copy.delivery}
                  </button>
                )}
              </div>
              {branches.length === 1 ? (
                <p className={checkoutStyles.singleBranch}>
                  <span>{copy.branch}</span><strong>{selectedBranch?.name}</strong>
                </p>
              ) : branches.length > 1 ? (
                <label className={checkoutStyles.branchSelect}>
                  {copy.branch}
                  <select
                    aria-label={copy.branch}
                    aria-invalid={shownError === "branch"}
                    aria-describedby={shownError === "branch" ? "branch-error" : undefined}
                    value={branch}
                    onChange={(event) => setChosenBranch(event.target.value)}
                  >
                    <option value="">{copy.chooseBranch}</option>
                    {branches.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  {fieldError("branch")}
                </label>
              ) : (
                <p className={checkoutStyles.error} role="status">{copy.noBranch}</p>
              )}
              {type === "delivery" && (
                <section className={checkoutStyles.addressCard} data-compact-address-form aria-label={copy.deliveryAddress}>
                  <h2>{copy.deliveryAddress}</h2>
                  <label className={checkoutStyles.addressSelect}>
                    <MapPin size={21} aria-hidden="true" />
                    <select
                      aria-label={copy.deliveryAddress}
                      value={saved}
                      onChange={(event) => {
                        const id=event.target.value;
                        setSaved(id);setSavedEdited(false);
                        const loc=options.addresses.find(item=>item.id===id)?.location;
                        if(isDeliveryLocation(loc)){
                          setPoint(loc);setAddress(loc.address);setHouse(loc.house);setApartment(loc.apartment);setEntrance(loc.entrance);setFloor(loc.floor);setLandmark(loc.landmark);
                          addressEdited.current=true;houseEdited.current=true;
                        } else if (!id) { setPoint(null);setAddress("");setHouse("");setApartment("");setEntrance("");setFloor("");setLandmark("");addressEdited.current=false;houseEdited.current=false; }
                      }}
                    >
                      <option value="">{copy.newAddress}</option>
                      {options.addresses.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={17} aria-hidden="true" />
                  </label>
                  {saved && savedAddress && <div className={checkoutStyles.savedAddressFields}>
                    <p>{savedAddress.address} {savedAddress.house}</p>
                    {([[locale==="ru"?"Подъезд":"Kirish",entrance,setEntrance,20],[locale==="ru"?"Этаж":"Qavat",floor,setFloor,20],[locale==="ru"?"Квартира / офис":"Xonadon / ofis",apartment,setApartment,20],[locale==="ru"?"Домофон / ориентир":"Domofon / mo‘ljal",landmark,setLandmark,120]] as const).map(([label,value,change,max])=><label key={label}>{label}<input maxLength={max} value={value} onChange={event=>{setSavedEdited(true);change(event.target.value);}}/></label>)}
                  </div>}
                  {!saved && (
                    <>
                      <MapStage addressPicker locale={locale} title={copy.deliveryAddress}
                        addressSummary={point ? [address, house].filter(Boolean).join(", ") || copy.deliveryAddress : copy.mapHint}
                        addressInvalid={shownError === "point"}
                        onConfirm={()=>{
                          const invalid=missingDeliveryField(point,address,house);
                          setInvalidField(invalid);
                          return !invalid;
                        }}
                        map={
                      <div
                        tabIndex={-1}
                        aria-describedby={
                          shownError === "point" ? "point-error" : undefined
                        }
                      >
                        <DeliveryMap
                          point={point}
                          center={selectedBranch?.coordinates}
                          deliveryTiers={selectedBranch?.deliveryTiers}
                          deliveryMaxKm={selectedBranch?.deliveryMaxKm}
                          locateDevice={locateDevice}
                          onChange={choosePoint}
                        />
                      </div>
                        }
                        sheet={<div className={checkoutStyles.mapAddressFields}>
                          {fieldError("point")}
                      <label>
                        <span><MapPin size={15} aria-hidden="true" />{copy.street}</span>
                        <input
                          autoComplete="address-line1"
                          aria-label={copy.street}
                          aria-invalid={shownError === "address"}
                          aria-describedby={
                            shownError === "address"
                              ? "address-error"
                              : undefined
                          }
                          value={address}
                          maxLength={200}
                          onChange={(event) => {
                            addressEdited.current = Boolean(
                              event.target.value.trim(),
                            );
                            setAddress(event.target.value);
                          }}
                        />
                        {fieldError("address")}
                      </label>
                      <label>
                        <span><House size={15} aria-hidden="true" />{copy.house}</span>
                        <input
                          aria-label={copy.house}
                          aria-invalid={shownError === "house"}
                          aria-describedby={
                            shownError === "house" ? "house-error" : undefined
                          }
                          value={house}
                          maxLength={40}
                          onChange={(event) => {
                            houseEdited.current = Boolean(
                              event.target.value.trim(),
                            );
                            setHouse(event.target.value);
                          }}
                        />
                        {fieldError("house")}
                      </label>
                      <label>
                        <span><DoorOpen size={15} aria-hidden="true" />{copy.apartment}</span>
                        <input
                          value={apartment}
                          maxLength={20}
                          onChange={(event) => setApartment(event.target.value)}
                        />
                      </label>
                      {([[locale==="ru"?"Подъезд":"Kirish",entrance,setEntrance,20],[locale==="ru"?"Этаж":"Qavat",floor,setFloor,20],[locale==="ru"?"Домофон / комментарий":"Domofon / mo‘ljal",landmark,setLandmark,120]] as const).map(([label,value,change,max])=><label key={label}><span>{label}</span><input maxLength={max} value={value} onChange={event=>change(event.target.value)}/></label>)}
                        </div>}
                      />
                    </>
                  )}
                </section>
              )}
              {options.recipientPhone && <p className={checkoutStyles.singleBranch}><span>{locale==="ru"?"Телефон получателя":"Qabul qiluvchi telefoni"}</span><strong>{options.recipientPhone}</strong></p>}
              <section className={checkoutStyles.paymentCard} aria-label={copy.paymentMethod}>
                <h2>{copy.paymentMethod}</h2>
                <div className={checkoutStyles.paymentNote}>
                  <Banknote size={21} aria-hidden="true" />
                  <div><strong>{copy.cashPayment}</strong>
                    <span>{type === "pickup" ? copy.payAtBranch : copy.payOnDelivery}</span></div>
                </div>
              </section>
          </div>
          {quote && (              <details className={checkoutStyles.summary}><summary aria-label={locale === "ru" ? "Состав и стоимость" : "Tarkib va narx"}><span><span>{locale === "ru" ? "Состав и стоимость" : "Tarkib va narx"}</span>{quote.items?.length ? <small>{formatStorefrontProductCount(quote.items.reduce((sum,item)=>sum+item.quantity,0),locale)}</small> : null}</span><ChevronDown size={20} aria-hidden="true" /></summary>
                <p><strong>{type === "pickup" ? copy.pickup : copy.delivery}</strong>
                  {" · "}{selectedBranch?.name}</p>
                {type === "delivery" && quote.address && <p>{quote.address}</p>}
                {quote.items && quote.items.length > 0 ? <OrderLines items={quote.items} /> : null}
                <dl className={checkoutStyles.amounts}>
                  {quote.subtotal !== undefined && <div><dt>{copy.meals}</dt><dd>{orderMoney(quote.subtotal, locale)}</dd></div>}
                  {type === "delivery" && <div><dt>{copy.shipping}</dt><dd>{orderMoney(quote.deliveryFee, locale)}</dd></div>}
                  <div><dt>{copy.paymentMethod}</dt><dd>{copy.cash}</dd></div>
                  <div className={checkoutStyles.grandTotal}><dt>{copy.total}</dt><dd>{orderMoney(quote.total, locale)}</dd></div>
                </dl>
                {allowSetComparison && compareSet ? (
                  <aside className={checkoutStyles.setComparison} aria-label={t("cart_set_title")}>
                    {quote.setComparisonStatus === "VARIANT_SELECTION_REQUIRED" ? (
                      <span>{t("cart_set_choose_variant")}</span>
                    ) : verifiedSetOffer ? (
                      <>
                        <strong>{t("cart_set_savings", { name: verifiedSetOffer.name, amount: orderMoney(verifiedSetOffer.savings, locale) })}</strong>
                        <small>{t("cart_set_shipping_note")}</small>
                      </>
                    ) : <span>{t(quote.setComparison === null ? "cart_set_none" : "cart_set_error")}</span>}
                  </aside>
                ) : null}
              </details>
          )}
          {allowSetComparison && (
            <label className={checkoutStyles.compareSetOption}>
              <input type="checkbox" checked={compareSet} onChange={(event) => setCompareSet(event.target.checked)} />
              <span>{t("cart_set_compare")}</span>
            </label>
          )}
          <div className={styles.actionDock}>
            {quote && type === "delivery" && <p className={checkoutStyles.dockTotal}><span>{copy.shipping}</span><strong>{orderMoney(quote.deliveryFee, locale)}</strong></p>}
            <button
              className={styles.primary}
              type="button"
              disabled={busy || quoteLoading || branches.length === 0}
              aria-busy={busy || quoteLoading || undefined}
              data-form-error-trigger
              onClick={submit}
            >
              {busy ? copy.sending : missing ? missingAction : quoteLoading ? copy.calculating : quote ? (
                <>{copy.placeOrder}{" · "}<span className={checkoutStyles.money}>{orderMoney(quote.total, locale)}</span></>
              ) : copy.showQuote}
            </button>
          </div>
        </fieldset>
      )}
    </section>
  );
}

const orderCopy = {
  uz: {
    orders: "Buyurtmalar",
    submitted: "Buyurtma yuborildi",
    submittedHint: "Holatini shu bo‘limda ko‘rib turasiz.",
    orderSection: "Buyurtmalar bo‘limi",
    active: "Faol",
    history: "Tarix",
    loadOrders: "Buyurtmalar yuklanmoqda…",
    noActive: "Faol buyurtma yo‘q",
    noHistory: "Buyurtmalar tarixi bo‘sh",
    activeHint: "Yangi buyurtma bersangiz, holati shu yerda ko‘rinadi.",
    historyHint: "Yakunlangan va bekor qilingan buyurtmalar shu yerda ko‘rinadi.",
    openMenu: "Menyuni ochish",
    updated: "Oxirgi tekshiruv:",
    updating: "Tekshirilmoqda…",
    detailsHeading: "Buyurtma tafsilotlari",
    orderHelp: "Buyurtma bo‘yicha yordam",
    helpUnavailable: "Filialning telefon raqami ko‘rsatilmagan.",
    closeDetails: "Tafsilotlarni yopish",
    details: "Tafsilotlar",
    closeMap: "Xaritani yopish",
    trackCourier: "Kuryerni kuzatish",
    loadDetails: "Tafsilotlar yuklanmoqda…",
    retry: "Qayta urinish",
    refresh: "Holatini yangilash",
    timeline: "Buyurtma bosqichlari",
    statusUpdated: "Holat o‘zgargan vaqt:",
    branch: "Filial:",
    address: "Manzil:",
    food: "Taomlar",
    delivery: "Yetkazish",
    payment: "To‘lov turi",
    total: "Jami",
    callBranch: "Filialga qo‘ng‘iroq",
  },
  ru: {
    orders: "Заказы",
    submitted: "Заказ отправлен",
    submittedHint: "Статус можно посмотреть в этом разделе.",
    orderSection: "Раздел заказов",
    active: "Активные",
    history: "История",
    loadOrders: "Загружаем заказы…",
    noActive: "Нет активных заказов",
    noHistory: "История заказов пуста",
    activeHint: "Здесь появится статус нового заказа.",
    historyHint: "Здесь будут завершённые и отменённые заказы.",
    openMenu: "Открыть меню",
    updated: "Последняя проверка:",
    updating: "Проверяем…",
    detailsHeading: "Детали заказа",
    orderHelp: "Помощь с заказом",
    helpUnavailable: "Номер телефона филиала не указан.",
    closeDetails: "Скрыть детали",
    details: "Детали",
    closeMap: "Скрыть карту",
    trackCourier: "Отследить курьера",
    loadDetails: "Загружаем детали…",
    retry: "Попробовать снова",
    refresh: "Обновить статус",
    timeline: "Этапы заказа",
    statusUpdated: "Время изменения статуса:",
    branch: "Филиал:",
    address: "Адрес:",
    food: "Блюда",
    delivery: "Доставка",
    payment: "Способ оплаты",
    total: "Итого",
    callBranch: "Позвонить в филиал",
  },
};

function activeOrderPriority(order: TrackedOrder) {
  const status = trackStatus(order);
  if (status === "READY") return 0;
  if (status === "SERVED") return 1;
  return 2;
}

function revealOrderPanel(heading: HTMLElement | null) {
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start", behavior: "instant" });
}

export function TelegramOrders({
  request,
  newest,
  focusOrder,
  onBrowse,
  onActiveOrderChange,
}: {
  request: CheckoutRequest;
  newest: TrackedOrder | null;
  focusOrder?: TrackedOrder | null;
  onBrowse?: () => void;
  onActiveOrderChange?: (order: TrackedOrder | null) => void;
}) {
  const locale = useOrderLocale();
  const copy = orderCopy[locale === "ru" ? "ru" : "uz"];
  const [orders, setOrders] = useState<TrackedOrder[] | null>(null);
  const [view, setView] = useState<"active" | "history">("active");
  const [detailsId, setDetailsId] = useState<string | null>(focusOrder?.type === "DELIVERY" ? null : focusOrder?.id ?? null);
  const [details, setDetails] = useState<{ id: string; result?: OrderDetails; error?: string } | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [trackingOrderId, setTrackingOrderId] = useState<string | null | undefined>(focusOrder?.type === "DELIVERY" ? focusOrder.id : undefined);
  const [editAddressId, setEditAddressId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const revealDetails = useRef(false);
  const addressFromMap = useRef(false);
  const detailsTrigger = useRef<HTMLButtonElement>(null);
  const mapTrigger = useRef<HTMLButtonElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const cadence = useRef(5000);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    if (document.visibilityState !== "visible" || !navigator.onLine) {
      setRefreshing(false);
      if (!navigator.onLine) setError(null);
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const result = await request<TrackedOrder[]>("orders", undefined, controller.signal);
      if (!controller.signal.aborted) {
        cadence.current = result.some((order) => !isHistoryOrder(order)) ? 5000 : 30_000;
        setOrders(result);
        setUpdatedAt(new Date().toISOString());
        setError("");
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        cadence.current = 15_000;
        setError(cause instanceof Error ? cause.message : null);
      }
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setRefreshing(false);
      }
    }
  }, [request]);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    const visible = () => !disposed && document.visibilityState === "visible" && navigator.onLine;
    async function refresh() {
      if (!visible()) return;
      const current = ++generation;
      clearTimeout(timer);
      await load();
      if (current === generation && visible()) timer = setTimeout(() => void refresh(), cadence.current);
    }
    function availability() {
      generation++;
      clearTimeout(timer);
      if (visible()) void refresh();
      else {
        inFlight.current?.abort();
        inFlight.current = null;
        setRefreshing(false);
        if (!navigator.onLine) setError(null);
      }
    }
    availability();
    document.addEventListener("visibilitychange", availability);
    window.addEventListener("online", availability);
    window.addEventListener("offline", availability);
    return () => {
      disposed = true;
      clearTimeout(timer);
      inFlight.current?.abort();
      inFlight.current = null;
      document.removeEventListener("visibilitychange", availability);
      window.removeEventListener("online", availability);
      window.removeEventListener("offline", availability);
    };
  }, [load]);

  useEffect(() => {
    if (orders) onActiveOrderChange?.(orders.find((order) => !isHistoryOrder(order)) ?? null);
  }, [orders, onActiveOrderChange]);

  const listed = orders ?? [];
  const provisional=focusOrder ?? newest;
  const allOrders = provisional && orders === null && !listed.some((order) => order.id && provisional.id ? order.id === provisional.id : order.number === provisional.number)
    ? [provisional, ...listed] : listed;
  const active = allOrders.filter((order) => !isHistoryOrder(order)).sort((a, b) => activeOrderPriority(a) - activeOrderPriority(b));
  const history = allOrders.filter(isHistoryOrder);
  const visible = view === "active" ? active : history;
  const detailOrder = visible.find((order) => order.id === detailsId);
  const statusInDetail = detailOrder?.statusCode;
  const detailOrderId = detailOrder?.id;
  useEffect(() => {
    if (!detailOrderId) return;
    // The latest status refreshes the open receipt, but not every list poll.
    const controller = new AbortController();
    void request<OrderDetails>("order", { orderId: detailOrderId }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted && result.id === detailOrderId) setDetails({ id: detailOrderId, result });
        else if (!controller.signal.aborted) setDetails({ id: detailOrderId });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setDetails({
          id: detailOrderId,
          ...(cause instanceof Error ? { error: cause.message } : {}),
        });
      });
    return () => controller.abort();
  }, [detailOrderId, detailAttempt, statusInDetail, request]);

  const trackable = active.filter((order) => order.id && order.type === "DELIVERY" && ["NEW","PREPARING","READY","SERVED"].includes(trackStatus(order)));
  const current = view === "active" ? trackable.find((order) => order.id === trackingOrderId) : undefined;
  const currentOrderId = current?.id;
  const loadCourierTracking = useCallback(
    (signal: AbortSignal) => request("tracking", { orderId: currentOrderId }, signal),
    [request, currentOrderId],
  );

  useEffect(() => {
    if (detailOrderId && revealDetails.current) {
      revealDetails.current = false;
      revealOrderPanel(detailsHeading.current);
    }
  }, [detailOrderId]);

  const detailOnly = Boolean(detailOrderId && !currentOrderId && !addressFromMap.current);
  const displayed = detailOnly ? visible.filter(order=>order.id===detailOrderId) : visible;
  function closeOrderDetails() {
    setDetailsId(null); setDetails(null); setEditAddressId(null); addressFromMap.current=false;
  }

  return (
    <section className={styles.panel}>
      <div className={checkoutStyles.headingRow}>{(onBrowse || detailOnly) && <button className={styles.secondary} type="button" data-order-detail-back={detailOnly || undefined} onClick={detailOnly ? closeOrderDetails : onBrowse} aria-label={locale==="ru"?"Назад":"Orqaga"}><ArrowLeft size={20} aria-hidden="true"/></button>}<h1>{detailOnly ? copy.detailsHeading : copy.orders}</h1>
        <button className={orderStyles.listRefresh} type="button" aria-disabled={refreshing} aria-label={refreshing ? copy.updating : copy.refresh} title={updatedAt ? copy.updated + " " + formatStorefrontTimestamp(updatedAt, locale) : copy.refresh} onClick={() => { if (!refreshing) { setRefreshSignal(value => value + 1); void load(); } }}><RotateCw size={20} aria-hidden="true"/></button>
      </div>
      {!detailOnly && newest && <div className={checkoutStyles.confirmed} role="status">
        <strong>{copy.submitted}</strong>
        <span>{newest.number} · {copy.submittedHint}</span>
      </div>}
      {!detailOnly && <div className={checkoutStyles.switcher} role="group" aria-label={copy.orderSection}>
        <button type="button" aria-pressed={view === "active"} onClick={() => {setView("active");setDetailsId(null);setTrackingOrderId(null);setEditAddressId(null);addressFromMap.current=false;}}>{copy.active}</button>
        <button type="button" aria-pressed={view === "history"} onClick={() => {setView("history");setDetailsId(null);setTrackingOrderId(null);setEditAddressId(null);addressFromMap.current=false;}}>{copy.history}</button>
      </div>}
      {error !== "" && <p className={checkoutStyles.error} role="alert">{error ?? (locale === "ru" ? "Не удалось загрузить заказы." : "Buyurtmalar yuklanmadi.")}</p>}
      {!orders && error === "" && <p role="status">{copy.loadOrders}</p>}
      {orders && visible.length === 0 && (
        <div className={checkoutStyles.empty}>
          <strong>{view === "active" ? copy.noActive : copy.noHistory}</strong>
          <p>{view === "active" ? copy.activeHint : copy.historyHint}</p>
          {view === "active" && onBrowse && <button className={styles.secondary} type="button" onClick={onBrowse}>{copy.openMenu}</button>}
        </div>
      )}
      {displayed.length > 0 && <ul className={checkoutStyles.orderCards}>
        {displayed.map((order) => {
          const type = order.type ?? "PICKUP";
          const Icon = orderStatusIcon(trackStatus(order), type) ?? PackageCheck;
          const selected = order.id !== undefined && order.id === detailOrderId;
          const receipt = selected && details?.id === order.id ? details : null;
          const changeTime = receipt?.result?.statusCode === order.statusCode ? receipt?.result?.statusUpdatedAt : undefined;
          const validChangeTime = changeTime && Number.isFinite(Date.parse(changeTime)) ? changeTime : undefined;
          const displayTime = validChangeTime ?? (order.createdAt && Number.isFinite(Date.parse(order.createdAt)) ? order.createdAt : undefined);
          return (
            <li key={order.id ?? order.number} className={orderStyles.compactOrder}>
              {!detailOnly && <button type="button" className={styles.liveOrderCard} disabled={!order.id}
                ref={trackable.includes(order) && currentOrderId === order.id ? mapTrigger : selected ? detailsTrigger : undefined}
                aria-expanded={selected || currentOrderId === order.id}
                onClick={() => {
                  if (!order.id) return;
                  if (trackable.includes(order)) {
                    setDetailsId(null); setDetails(null); setEditAddressId(null); setTrackingOrderId(order.id);
                  } else {
                    setTrackingOrderId(null); setDetails(null); setEditAddressId(null);
                    if (!selected) revealDetails.current = true;
                    setDetailsId(selected ? null : order.id);
                  }
                }}>
                <span className={styles.liveOrderIcon}><Icon size={23} aria-hidden="true" /></span>
                <span className={orderStyles.orderCardText}><strong>{order.statusCode ? trackingLabel(order.statusCode, type, locale) : locale === "ru" ? trackingLabel(order.status, type, locale) : order.status}</strong>
                  <small>{locale === "ru" ? "Заказ" : "Buyurtma"} · <span>{order.number}</span>{(view==="history"||visible.length>1) && order.createdAt && Number.isFinite(Date.parse(order.createdAt)) && <time dateTime={order.createdAt}> · {formatStorefrontShortTimestamp(order.createdAt)}</time>}</small>
                  {order.total !== undefined && Number.isFinite(Number(order.total)) && <span className={orderStyles.cardAmount}>{orderMoney(order.total, locale)}</span>}</span>
                <ChevronRight size={18} aria-hidden="true"/>
              </button>}
              {currentOrderId && currentOrderId === order.id && (
                  <LiveCourierTracking key={currentOrderId} scope={currentOrderId} locale={locale} load={loadCourierTracking}
                    compact customerJourney hideRefresh initiallyExpanded refreshSignal={refreshSignal} onMapDismiss={() => { setTrackingOrderId(null); mapTrigger.current?.focus(); }}
                    orderStatusLabel={trackingLabel(trackStatus(order), type, locale)}
                    contactFallback={<button type="button" data-close-map-stage onClick={() => { setDetailsId(order.id ?? null); revealDetails.current = true; requestAnimationFrame(()=>document.getElementById("telegram-order-details")?.scrollIntoView({block:"start"})); }}><Phone aria-hidden="true" />{locale==="ru"?"Связь с рестораном":"Restoran bilan aloqa"}</button>}
                    overlayInfo={<>
                      <button type="button" data-close-map-stage onClick={()=>{addressFromMap.current=true;setDetailsId(order.id??null);setEditAddressId(order.id??null);}}><MapPin aria-hidden="true" />{locale==="ru"?"Детали адреса":"Manzil tafsilotlari"}</button>
                      <button type="button" data-close-map-stage onClick={()=>{setDetailsId(order.id??null);revealDetails.current=true;requestAnimationFrame(()=>document.getElementById("telegram-order-details")?.scrollIntoView({block:"start"}));}}><List aria-hidden="true" />{copy.details}</button>
                    </>} />
              )}
              {editAddressId === order.id && receipt?.result && <OrderAddressEditor value={receipt.result.deliveryLocation} onClose={()=>{setEditAddressId(null);if(addressFromMap.current){addressFromMap.current=false;setDetailsId(null);setDetails(null);}}} onSave={async location=>{
                await request("address",{orderId:order.id,location});
                setDetails(null);setDetailAttempt(value=>value+1);setRefreshSignal(value=>value+1);void load();
              }}/>}
              {selected && (
                <section className={orderStyles.expanded} id="telegram-order-details" aria-labelledby="telegram-order-details-title"
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !event.defaultPrevented) {
                      closeOrderDetails();
                      detailsTrigger.current?.focus();
                    }
                  }}>
                  <div className={orderStyles.detailHeader}><h2 ref={detailsHeading} id="telegram-order-details-title" tabIndex={-1}>{detailOnly ? order.number : copy.detailsHeading}</h2>
                    {order.total !== undefined && Number.isFinite(Number(order.total)) && <strong>{orderMoney(order.total,locale)}</strong>}</div>
                  <div className={orderStyles.detailStatus}><strong>{trackingLabel(trackStatus(order),type,locale)}</strong>{displayTime && <time dateTime={displayTime}>{formatStorefrontTimestamp(displayTime,locale)}</time>}</div>
                  {!receipt ? <p role="status">{copy.loadDetails}</p>
                    : receipt.result ? <><CustomerOrderReceipt order={{ ...receipt.result, ...order }} onEditAddress={view==="active" && type==="DELIVERY" ? ()=>{addressFromMap.current=false;setEditAddressId(order.id??null);} : undefined}/></>
                    : <div role="alert" className={checkoutStyles.error}>
                        <p>{receipt.error ?? (locale === "ru" ? "Не удалось загрузить детали заказа." : "Buyurtma tafsilotlari yuklanmadi.")}</p>
                        <button className={styles.secondary} type="button" onClick={() => { setDetails(null); setDetailAttempt((value) => value + 1); }}>{copy.retry}</button>
                      </div>}
                  <details className={orderStyles.timelineDisclosure}><summary>{copy.timeline}<ChevronDown size={18} aria-hidden="true" /></summary><OrderTimeline order={order}/></details>
                </section>
              )}
            </li>
          );
        })}
      </ul>}
    </section>
  );
}

function OrderTimeline({ order }: { order: TrackedOrder }) {
  const locale = useOrderLocale();
  const copy = orderCopy[locale === "ru" ? "ru" : "uz"];
  const type = order.type ?? "PICKUP";
  const step = trackStatus(order);
  const steps: readonly string[] = step === "CANCELLED" ? ["CANCELLED"] : trackingSteps(type);
  const currentStep = steps.indexOf(step);
  if (currentStep < 0) return null;
  return <ol aria-label={copy.timeline} className={orderStyles.timeline}>
    {steps.map((value, index) => <li key={value} data-done={index < currentStep} aria-current={index === currentStep ? "step" : undefined}>
      <span aria-hidden="true">{index < currentStep ? "✓" : index + 1}</span>
      {trackingLabel(value, type, locale)}
    </li>)}
  </ol>;
}

function CustomerOrderReceipt({ order,onEditAddress }: { order: OrderDetails;onEditAddress?: (()=>void)|undefined }) {
  const locale = useOrderLocale();
  const copy = orderCopy[locale === "ru" ? "ru" : "uz"];
  const phone = order.supportPhone?.replace(/[\s()-]/g, "");
  const callable = phone && /^\+?[0-9]{7,15}$/.test(phone) ? phone : null;
  return <div className={checkoutStyles.orderReceipt}>
    {order.branchName && <p><b>{copy.branch}</b> {order.branchName}</p>}
    {order.address && <p><b>{copy.address}</b> {order.address}</p>}
    {order.items && order.items.length > 0 ? <OrderLines items={order.items} /> : null}
    <dl className={checkoutStyles.amounts}>
      {order.subtotal !== undefined && <div><dt>{copy.food}</dt><dd>{orderMoney(order.subtotal, locale)}</dd></div>}
      {order.type === "DELIVERY" && order.deliveryFee !== undefined && <div><dt>{copy.delivery}</dt><dd>{orderMoney(order.deliveryFee, locale)}</dd></div>}
      {order.paymentMethod && <div><dt>{copy.payment}</dt><dd>{paymentMethodLabel(order.paymentMethod, locale)}</dd></div>}
      {order.total !== undefined && <div className={checkoutStyles.grandTotal}><dt>{copy.total}</dt><dd>{orderMoney(order.total, locale)}</dd></div>}
    </dl>
    <div className={orderStyles.help}>
      <strong>{copy.orderHelp}</strong>
      <div className={orderStyles.receiptActions}>{callable ? <a className={styles.secondary} href={"tel:" + callable}><Phone size={18} aria-hidden="true"/>{copy.callBranch}</a> : <p>{copy.helpUnavailable}</p>}
      {onEditAddress && <button type="button" className={styles.secondary} onClick={onEditAddress}><MapPin size={18} aria-hidden="true"/>{locale==="ru"?"Изменить адрес":"Manzilni o‘zgartirish"}</button>}</div>
    </div>
  </div>;
}
