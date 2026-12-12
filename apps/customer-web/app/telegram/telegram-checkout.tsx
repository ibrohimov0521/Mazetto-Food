"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import DeliveryMap from "@/components/delivery-map";
import { LiveCourierTracking } from "@/components/live-courier-tracking";
import { apiFetch } from "@/lib/api";
import { trackingLabel, trackingStatus } from "@/lib/order-tracking";
import { orderStatusIcon } from "@/components/order-status-icon";
import {
  deliveryFieldErrors,
  missingDeliveryField,
  type DeliveryPoint,
} from "@/lib/delivery-location";
import styles from "./telegram-menu.module.css";

type CheckoutRequest = <T>(action: string, body?: object, signal?: AbortSignal) => Promise<T>;
type Options = {
  branches: { id: string; name: string; pickup: boolean; delivery: boolean }[];
  addresses: { id: string; label: string }[];
  delivery: boolean;
};
type Quote = {
  ref: string;
  total: string;
  deliveryFee: string;
  address: string | null;
};
type CheckoutField = "branch" | keyof typeof deliveryFieldErrors;
export type TrackedOrder = { id?: string; number: string; status: string; statusCode?: string; type?: "DELIVERY" | "PICKUP" };
const money = (value: string) =>
  new Intl.NumberFormat("uz-UZ").format(Number(value)) + " so‘m";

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
  const [type, setType] = useState<"pickup" | "delivery">("pickup");
  const [branch, setBranch] = useState("");
  const [saved, setSaved] = useState("");
  const [point, setPoint] = useState<DeliveryPoint | null>(null);
  const [address, setAddress] = useState("");
  const [house, setHouse] = useState("");
  const [apartment, setApartment] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const branchField = useRef<HTMLSelectElement>(null);
  const mapField = useRef<HTMLDivElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const houseField = useRef<HTMLInputElement>(null);
  const [invalidField, setInvalidField] = useState<CheckoutField | null>(null);

  const branches =
    options?.branches.filter((item) =>
      type === "pickup" ? item.pickup : item.delivery,
    ) ?? [];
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
      setOptions(await request<Options>("options"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Filiallar yuklanmadi.",
      );
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);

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
    <section className={styles.panel}>
      <button
        className={styles.secondary}
        type="button"
        disabled={busy}
        onClick={() => (quote ? setQuote(null) : onBack())}
      >
        ‹ Orqaga
      </button>
      <h1>Buyurtma berish</h1>
      {error && <p role="alert">{error}</p>}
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
              <p>
                {branches.find((item) => item.id === branch)?.name} ·{" "}
                {type === "pickup" ? "Olib ketish" : quote.address}
              </p>
              {type === "delivery" && (
                <p>Yetkazish · {money(quote.deliveryFee)}</p>
              )}
              <p>To‘lov · Naqd</p>
              <div className={styles.total}>
                <span>Jami</span>
                <strong>{money(quote.total)}</strong>
              </div>
            </>
          ) : (
            <>
              <div className={styles.options} aria-label="Buyurtma turi">
                <button
                  type="button"
                  aria-pressed={type === "pickup"}
                  onClick={() => {
                    setType("pickup");
                    setBranch("");
                    setInvalidField(null);
                  }}
                >
                  Olib ketish
                </button>
                {options.delivery && (
                  <button
                    type="button"
                    aria-pressed={type === "delivery"}
                    onClick={() => {
                      setType("delivery");
                      setBranch("");
                      setInvalidField(null);
                    }}
                  >
                    Yetkazib berish
                  </button>
                )}
              </div>
              <label>
                Filial
                <select
                  ref={branchField}
                  aria-label="Filial"
                  aria-invalid={shownError === "branch"}
                  aria-describedby={
                    shownError === "branch" ? "branch-error" : undefined
                  }
                  value={branch}
                  onChange={(event) => setBranch(event.target.value)}
                >
                  <option value="">
                    {branches.length
                      ? "Filialni tanlang"
                      : "Hozir ochiq filial yo‘q"}
                  </option>
                  {branches.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {fieldError("branch")}
              </label>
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
                      <div
                        ref={mapField}
                        tabIndex={-1}
                        aria-describedby={
                          shownError === "point" ? "point-error" : undefined
                        }
                      >
                        <DeliveryMap
                          point={point}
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
          <button className={styles.primary} type="button" onClick={submit}>
            {busy
              ? "Yuklanmoqda…"
              : quote
                ? "Buyurtmani tasdiqlash"
                : "Jami hisobni ko‘rish"}
          </button>
        </fieldset>
      )}
    </section>
  );
}

export function TelegramOrders({
  request,
  newest,
}: {
  request: CheckoutRequest;
  newest: TrackedOrder | null;
}) {
  const [orders, setOrders] = useState<TrackedOrder[] | null>(null);
  const [trackingOrderId, setTrackingOrderId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const result = await request<TrackedOrder[]>("orders", undefined, controller.signal);
      if (!controller.signal.aborted) { setOrders(result); setError(""); }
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
  const visible = orders ?? (newest ? [newest] : []);
  const trackable = visible.filter((order) => order.id && order.type === "DELIVERY" &&
    order.statusCode && trackingStatus({ status: order.statusCode, type: order.type }) === "SERVED");
  const current = trackingOrderId === null ? undefined
    : trackable.find((order) => order.id === trackingOrderId) ?? trackable[0];
  const currentOrderId = current?.id;
  const loadCourierTracking = useCallback(
    (signal: AbortSignal) => request("tracking", { orderId: currentOrderId }, signal),
    [request, currentOrderId],
  );
  return (
    <section className={styles.panel}>
      <h1>Buyurtmalar</h1>
      {newest && <p role="status">{newest.number} buyurtmasi yuborildi.</p>}
      {error && <p role="alert">{error}</p>}
      {!orders && !error && <p>Buyurtmalar yuklanmoqda…</p>}
      {orders?.length === 0 && <p>Hali buyurtma yo‘q.</p>}
      {currentOrderId ? (
        <div className={styles.deliveryTracking}>
          <p className={styles.trackingOrderNumber}>Yetkazilayotgan buyurtma: <strong>{current?.number}</strong></p>
          <LiveCourierTracking key={currentOrderId} scope={currentOrderId} locale="uz" load={loadCourierTracking} />
        </div>
      ) : null}
      <ul className={styles.orderList}>
        {visible.map((order) => {
          const type = order.type ?? "PICKUP";
          const Icon = order.statusCode ? orderStatusIcon(order.statusCode, type) : null;
          return (
          <li key={order.id ?? order.number}>
            <strong>{order.number}</strong>
            <span className={styles.trackedStatus}>
              {Icon && <Icon size={16} aria-hidden="true" />}
              {order.statusCode ? trackingLabel(order.statusCode, type) : order.status}
            </span>
            {trackable.includes(order) && order.id ? (
              <button className={styles.secondary} type="button"
                aria-expanded={currentOrderId === order.id}
                onClick={() => setTrackingOrderId(currentOrderId === order.id ? null : order.id ?? null)}>
                {currentOrderId === order.id ? "Xaritani yopish" : "Kuryerni kuzatish"}
              </button>
            ) : null}
          </li>
        ); })}
      </ul>
      <button className={styles.secondary} type="button" onClick={load}>
        Holatini yangilash
      </button>
    </section>
  );
}
