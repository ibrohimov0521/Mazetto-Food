"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import DeliveryMap from "@/components/delivery-map";
import type { DeliveryMapCenter, DeliveryMapTier } from "@/lib/delivery-radius.mjs";
import { LiveCourierTracking } from "@/components/live-courier-tracking";
import { apiFetch } from "@/lib/api";
import { resolveCheckoutBranch } from "@/lib/checkout-branch.mjs";
import {
  orderTypeLabel,
  paymentMethodLabel,
  trackingLabel,
  trackingStatus,
  trackingSteps,
  trackingTone,
} from "@/lib/order-tracking";
import { orderStatusIcon } from "@/components/order-status-icon";
import {
  deliveryFieldErrors,
  missingDeliveryField,
  type DeliveryPoint,
} from "@/lib/delivery-location";
import styles from "./telegram-menu.module.css";
import checkoutStyles from "./telegram-checkout.module.css";

type CheckoutRequest = <T>(action: string, body?: object, signal?: AbortSignal) => Promise<T>;
type Options = {
  branches: {
    id: string; name: string; pickup: boolean; delivery: boolean;
    coordinates?: DeliveryMapCenter | null;
    deliveryTiers?: DeliveryMapTier[] | null;
    deliveryMaxKm?: number | null;
  }[];
  addresses: { id: string; label: string }[];
  delivery: boolean;
};
type OrderLine = {
  name: string;
  variant?: string | null;
  quantity: number;
  unitPrice?: string;
  lineTotal?: string;
  modifiers?: { name: string; quantity: number; price?: string }[];
};
type Quote = {
  ref: string;
  total: string;
  subtotal?: string;
  deliveryFee: string;
  address: string | null;
  items?: OrderLine[];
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
  branchName?: string;
  address?: string | null;
  paymentMethod?: string | null;
  supportPhone?: string | null;
  deliveryFee?: string;
  subtotal?: string;
  items?: OrderLine[];
};
const money = (value: string) =>
  new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 2 }).format(Number(value)) + " so‘m";
const dateFormat = new Intl.DateTimeFormat("uz-UZ", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Tashkent",
});
function formattedDate(value?: string) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : null;
}
function trackStatus(order: TrackedOrder) {
  return order.statusCode
    ? trackingStatus({ status: order.statusCode, type: order.type ?? "PICKUP" })
    : "";
}
function isHistoryOrder(order: TrackedOrder) {
  const status = trackStatus(order);
  return status === "COMPLETED" || status === "CANCELLED";
}
function OrderLines({ items }: { items: OrderLine[] }) {
  if (!items.length) return null;
  return (
    <ul className={checkoutStyles.lines}>
      {items.map((item, index) => (
        <li key={index}>
          <div className={checkoutStyles.line}>
            <div>
              <strong>{item.quantity} × {item.name}</strong>
              {item.variant && <span>{item.variant}</span>}
              {item.modifiers?.length ? (
                <small>{item.modifiers.map((modifier) =>
                  modifier.name + (modifier.quantity > 1 ? " × " + modifier.quantity : ""),
                ).join(" · ")}</small>
              ) : null}
            </div>
            {item.lineTotal !== undefined && <strong>{money(item.lineTotal)}</strong>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function TelegramCheckout({
  request,
  locateDevice,
  onComplete,
  onBack,
}: {
  request: CheckoutRequest;
  locateDevice: () => Promise<DeliveryPoint | null | undefined>;
  onComplete: (order: TrackedOrder) => void;
  onBack: () => void;
}) {
  const [options, setOptions] = useState<Options | null>(null);
  const [type, setType] = useState<OrderType>("pickup");
  const [chosenBranch, setChosenBranch] = useState("");
  const [saved, setSaved] = useState("");
  const [point, setPoint] = useState<DeliveryPoint | null>(null);
  const [address, setAddress] = useState("");
  const [house, setHouse] = useState("");
  const [apartment, setApartment] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const quoteHeading = useRef<HTMLHeadingElement>(null);
  const branchField = useRef<HTMLSelectElement>(null);
  const mapField = useRef<HTMLDivElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const houseField = useRef<HTMLInputElement>(null);
  const [invalidField, setInvalidField] = useState<CheckoutField | null>(null);

  const branches =
    options?.branches.filter((item) =>
      type === "pickup" ? item.pickup : item.delivery,
    ) ?? [];
  const selectedBranch = resolveCheckoutBranch(branches, chosenBranch);
  const branch = selectedBranch?.id ?? "";
  const missing: CheckoutField | null = !branch
    ? "branch"
    : type === "delivery" && !saved
      ? missingDeliveryField(point, address, house)
      : null;
  const shownError = missing === invalidField ? invalidField : null;

  function fieldError(field: CheckoutField) {
    if (shownError !== field) return null;
    const message =
      field === "branch"
        ? branches.length
          ? "Filialni tanlang."
          : "Bu usul uchun hozir ochiq filial yo‘q."
        : deliveryFieldErrors[field];
    return (
      <span id={field + "-error"} className={styles.fieldError} role="alert">
        {message}
      </span>
    );
  }

  const load = useCallback(async () => {
    setError("");
    try {
      const next = await request<Options>("options");
      setOptions(next);
      setType((current) => next.branches.some((entry) => entry[current])
        ? current
        : next.branches.some((entry) => entry.delivery) ? "delivery" : "pickup");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Filiallar yuklanmadi.",
      );
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (quote) quoteHeading.current?.focus();
  }, [quote]);

  const goBack = useCallback(() => {
    if (pending.current) return;
    setError("");
    if (quote) setQuote(null);
    else onBack();
  }, [onBack, quote]);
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
    setError("");
  }

  const addressEdited = useRef(false);
  const houseEdited = useRef(false);

  useEffect(() => {
    if (!point || type !== "delivery" || saved || quote) return;
    const requestController = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({
        lat: String(point.latitude),
        lng: String(point.longitude),
        lang: "uz",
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
  }, [point, type, saved, quote]);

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

  async function submit() {
    if (pending.current) return;
    setError("");
    if (!quote && missing) {
      setInvalidField(missing);
      requestAnimationFrame(() => {
        const target = {
          branch: branchField.current,
          point: mapField.current,
          address: addressField.current,
          house: houseField.current,
        }[missing];
        target?.scrollIntoView({ block: "center", behavior: "instant" });
        target?.focus({ preventScroll: true });
      });
      return;
    }
    setInvalidField(null);
    pending.current = true;
    setBusy(true);
    try {
      if (quote) {
        onComplete(await request<TrackedOrder>("confirm", { ref: quote.ref }));
        return;
      }
      if (type === "pickup") {
        setQuote(await request<Quote>("quote", { branchId: branch }));
      } else if (saved) {
        setQuote(
          await request<Quote>("quote", { branchId: branch, addressId: saved }),
        );
      } else if (point) {
        setQuote(
          await request<Quote>("quote", {
            branchId: branch,
            location: { ...point, address, house, apartment },
          }),
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Buyurtmani tekshirib, qayta urinib ko‘ring.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.panel} ${styles.actionPanel}`} data-action-docked={Boolean(options)}>
      <div className={checkoutStyles.headingRow}>
        <button
          className={styles.secondary}
          type="button"
          disabled={busy}
          aria-label="Orqaga"
          onClick={goBack}
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m14 6-6 6 6 6" />
          </svg>
        </button>
        <h1 ref={quoteHeading} tabIndex={-1}>{quote ? "Yakuniy hisob" : "Buyurtma berish"}</h1>
      </div>
      {error && <p role="alert" className={checkoutStyles.error}>{error}</p>}
      {!options &&
        (error ? (
          <button className={styles.secondary} type="button" onClick={load}>
            Yangilash
          </button>
        ) : (
          <p>Filiallar yuklanmoqda…</p>
        ))}
      {options && (
        <fieldset className={styles.checkoutFields} disabled={busy}>
          {quote ? (
            <>
              <div className={checkoutStyles.summary}>
                <p><strong>{type === "pickup" ? "Olib ketish" : "Yetkazib berish"}</strong>
                  {" · "}{selectedBranch?.name}</p>
                {type === "delivery" && quote.address && <p>{quote.address}</p>}
                {quote.items && quote.items.length > 0 ? <OrderLines items={quote.items} /> : null}
                <dl className={checkoutStyles.amounts}>
                  {quote.subtotal !== undefined && <div><dt>Taomlar</dt><dd>{money(quote.subtotal)}</dd></div>}
                  {type === "delivery" && <div><dt>Yetkazish</dt><dd>{money(quote.deliveryFee)}</dd></div>}
                  <div><dt>To‘lov turi</dt><dd>Naqd</dd></div>
                  <div className={checkoutStyles.grandTotal}><dt>Jami</dt><dd>{money(quote.total)}</dd></div>
                </dl>
              </div>
            </>
          ) : (
            <>
              <div className={`${styles.options} ${checkoutStyles.typeOptions}`} aria-label="Buyurtma turi">
                <button
                  type="button"
                  aria-pressed={type === "pickup"}
                  onClick={() => selectType("pickup")}
                >
                  Olib ketish
                </button>
                {options.delivery && (
                  <button
                    type="button"
                    aria-pressed={type === "delivery"}
                    onClick={() => selectType("delivery")}
                  >
                    Yetkazib berish
                  </button>
                )}
              </div>
              {branches.length === 1 ? (
                <p className={checkoutStyles.singleBranch}>
                  <span>Filial</span><strong>{selectedBranch?.name}</strong>
                </p>
              ) : branches.length > 1 ? (
                <label>
                  Filial
                  <select
                    ref={branchField}
                    aria-label="Filial"
                    aria-invalid={shownError === "branch"}
                    aria-describedby={shownError === "branch" ? "branch-error" : undefined}
                    value={branch}
                    onChange={(event) => setChosenBranch(event.target.value)}
                  >
                    <option value="">Filialni tanlang</option>
                    {branches.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  {fieldError("branch")}
                </label>
              ) : (
                <p className={checkoutStyles.error} role="status">Bu usul uchun hozir ochiq filial yo‘q.</p>
              )}
              <p className={checkoutStyles.paymentNote}>
                <strong>To‘lov: naqd</strong>
                <span>{type === "pickup" ? "Filialda to‘laysiz." : "Buyurtmani olganda to‘laysiz."}</span>
              </p>
              {type === "delivery" && (
                <>
                  <label>
                    Yetkazish manzili
                    <select
                      aria-label="Yetkazish manzili"
                      value={saved}
                      onChange={(event) => setSaved(event.target.value)}
                    >
                      <option value="">Yangi manzil</option>
                      {options.addresses.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!saved && (
                    <>
                      <p className={checkoutStyles.hint}>Xaritada yetkazish nuqtasini belgilang. Joylashuvga ruxsat bermasangiz, xaritada qo‘lda belgilashingiz mumkin.</p>
                      <div
                        ref={mapField}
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
                        {fieldError("point")}
                      </div>
                      <label>
                        Ko‘cha
                        <input
                          ref={addressField}
                          autoComplete="address-line1"
                          aria-label="Ko‘cha"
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
                        Uy
                        <input
                          ref={houseField}
                          aria-label="Uy"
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
                        Xonadon (ixtiyoriy)
                        <input
                          value={apartment}
                          maxLength={20}
                          onChange={(event) => setApartment(event.target.value)}
                        />
                      </label>
                    </>
                  )}
                </>
              )}
            </>
          )}
          <div className={styles.actionDock}>
            <button
              className={styles.primary}
              type="button"
              disabled={busy || branches.length === 0}
              onClick={submit}
            >
              {busy ? "Yuklanmoqda…" : quote ? "Buyurtmani tasdiqlash" : "Jami hisobni ko‘rish"}
            </button>
          </div>
        </fieldset>
      )}
    </section>
  );
}

export function TelegramOrders({
  request,
  newest,
  onBrowse,
}: {
  request: CheckoutRequest;
  newest: TrackedOrder | null;
  onBrowse?: () => void;
}) {
  const [orders, setOrders] = useState<TrackedOrder[] | null>(null);
  const [view, setView] = useState<"active" | "history">("active");
  const [detailsId, setDetailsId] = useState<string | null>(newest?.id ?? null);
  const [details, setDetails] = useState<{ id: string; result?: OrderDetails; error?: string } | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [trackingOrderId, setTrackingOrderId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const result = await request<TrackedOrder[]>("orders", undefined, controller.signal);
      if (!controller.signal.aborted) {
        setOrders(result);
        setError("");
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Buyurtmalar yuklanmadi.");
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
    }
  }, [request]);
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      inFlight.current?.abort();
      inFlight.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  const listed = orders ?? [];
  const allOrders = newest && !listed.some((order) => order.id && newest.id ? order.id === newest.id : order.number === newest.number)
    ? [newest, ...listed] : listed;
  const active = allOrders.filter((order) => !isHistoryOrder(order));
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
        else if (!controller.signal.aborted) setDetails({ id: detailOrderId, error: "Buyurtma tafsilotlari yuklanmadi." });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setDetails({
          id: detailOrderId,
          error: cause instanceof Error ? cause.message : "Buyurtma tafsilotlari yuklanmadi.",
        });
      });
    return () => controller.abort();
  }, [detailOrderId, detailAttempt, statusInDetail, request]);

  const trackable = active.filter((order) => order.id && order.type === "DELIVERY" && trackStatus(order) === "SERVED");
  const current = view !== "active" || trackingOrderId === null ? undefined
    : trackable.find((order) => order.id === trackingOrderId) ?? trackable[0];
  const currentOrderId = current?.id;
  const loadCourierTracking = useCallback(
    (signal: AbortSignal) => request("tracking", { orderId: currentOrderId }, signal),
    [request, currentOrderId],
  );

  return (
    <section className={styles.panel}>
      <h1>Buyurtmalar</h1>
      {newest && <div className={checkoutStyles.confirmed} role="status">
        <strong>Buyurtma yuborildi</strong>
        <span>{newest.number} · Holatini shu bo‘limda ko‘rib turasiz.</span>
      </div>}
      <div className={checkoutStyles.switcher} role="group" aria-label="Buyurtmalar bo‘limi">
        <button type="button" aria-pressed={view === "active"} onClick={() => setView("active")}>Faol</button>
        <button type="button" aria-pressed={view === "history"} onClick={() => setView("history")}>Tarix</button>
      </div>
      {error && <p className={checkoutStyles.error} role="alert">{error}</p>}
      {!orders && !error && <p role="status">Buyurtmalar yuklanmoqda…</p>}
      {orders && visible.length === 0 && (
        <div className={checkoutStyles.empty}>
          <strong>{view === "active" ? "Faol buyurtma yo‘q" : "Buyurtmalar tarixi bo‘sh"}</strong>
          <p>{view === "active" ? "Yangi buyurtma bersangiz, holati shu yerda ko‘rinadi." : "Yakunlangan va bekor qilingan buyurtmalar shu yerda ko‘rinadi."}</p>
          {view === "active" && onBrowse && <button className={styles.secondary} type="button" onClick={onBrowse}>Menyuni ochish</button>}
        </div>
      )}
      {currentOrderId && (
        <div className={styles.deliveryTracking}>
          <p className={styles.trackingOrderNumber}>Yetkazilayotgan buyurtma: <strong>{current?.number}</strong></p>
          <LiveCourierTracking key={currentOrderId} scope={currentOrderId} locale="uz" load={loadCourierTracking} />
        </div>
      )}
      {visible.length > 0 && <ul className={checkoutStyles.orderCards}>
        {visible.map((order) => {
          const type = order.type ?? "PICKUP";
          const Icon = order.statusCode ? orderStatusIcon(order.statusCode, type) : null;
          const selected = order.id !== undefined && order.id === detailOrderId;
          const receipt = selected && details?.id === order.id ? details : null;
          const date = formattedDate(order.createdAt);
          return (
            <li key={order.id ?? order.number} className={checkoutStyles.orderCard}>
              <div className={checkoutStyles.cardHeader}>
                <div>
                  <strong>{order.number}</strong>
                  {date && <time dateTime={order.createdAt}>{date}</time>}
                </div>
                <span className={checkoutStyles.status} data-tone={trackingTone(trackStatus(order))}>
                  {Icon && <Icon size={16} aria-hidden="true" />}
                  {order.statusCode ? trackingLabel(order.statusCode, type) : order.status}
                </span>
              </div>
              <div className={checkoutStyles.cardMeta}>
                {order.type && <span>{orderTypeLabel(type)}</span>}
                {order.total !== undefined && <strong>{money(order.total)}</strong>}
              </div>
              {(order.id || trackable.includes(order)) && <div className={checkoutStyles.actions}>
                {order.id && (
                  <button className={styles.secondary} type="button" aria-expanded={selected} onClick={() => {
                    setDetails(null);
                    setDetailsId(selected ? null : order.id ?? null);
                  }}>
                    {selected ? "Tafsilotlarni yopish" : "Tafsilotlar"}
                  </button>
                )}
                {trackable.includes(order) && order.id && (
                  <button className={styles.secondary} type="button" aria-expanded={currentOrderId === order.id}
                    onClick={() => setTrackingOrderId(currentOrderId === order.id ? null : order.id ?? null)}>
                    {currentOrderId === order.id ? "Xaritani yopish" : "Kuryerni kuzatish"}
                  </button>
                )}
              </div>}
              {selected && (!receipt ? <p role="status">Tafsilotlar yuklanmoqda…</p>
                : receipt.result ? <CustomerOrderReceipt order={{ ...receipt.result, ...order }} />
                : <div role="alert" className={checkoutStyles.error}>
                    <p>{receipt.error}</p>
                    <button className={styles.secondary} type="button" onClick={() => { setDetails(null); setDetailAttempt((value) => value + 1); }}>Qayta urinish</button>
                  </div>)}
            </li>
          );
        })}
      </ul>}
      <button className={styles.secondary} type="button" onClick={load}>
        Holatini yangilash
      </button>
    </section>
  );
}

function CustomerOrderReceipt({ order }: { order: OrderDetails }) {
  const phone = order.supportPhone?.replace(/[\s()-]/g, "");
  const callable = phone && /^\+?[0-9]{7,15}$/.test(phone) ? phone : null;
  const step = trackStatus(order);
  const steps = trackingSteps(order.type ?? "PICKUP");
  const currentStep = steps.findIndex((value) => value === step);
  return <div className={checkoutStyles.orderReceipt}>
    {currentStep >= 0 && <ol aria-label="Buyurtma bosqichlari" className={checkoutStyles.timeline}>
      {steps.map((value, index) => <li key={value} data-done={index < currentStep} aria-current={index === currentStep ? "step" : undefined}>
        {trackingLabel(value, order.type ?? "PICKUP")}
      </li>)}
    </ol>}
    {order.branchName && <p><b>Filial:</b> {order.branchName}</p>}
    {order.address && <p><b>Manzil:</b> {order.address}</p>}
    {order.items && order.items.length > 0 ? <OrderLines items={order.items} /> : null}
    <dl className={checkoutStyles.amounts}>
      {order.subtotal !== undefined && <div><dt>Taomlar</dt><dd>{money(order.subtotal)}</dd></div>}
      {order.type === "DELIVERY" && order.deliveryFee !== undefined && <div><dt>Yetkazish</dt><dd>{money(order.deliveryFee)}</dd></div>}
      {order.paymentMethod && <div><dt>To‘lov turi</dt><dd>{paymentMethodLabel(order.paymentMethod)}</dd></div>}
      {order.total !== undefined && <div className={checkoutStyles.grandTotal}><dt>Jami</dt><dd>{money(order.total)}</dd></div>}
    </dl>
    {callable && <a className={styles.secondary} href={"tel:" + callable}>Filialga qo‘ng‘iroq</a>}
  </div>;
}
