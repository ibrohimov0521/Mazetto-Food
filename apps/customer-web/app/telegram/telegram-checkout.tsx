"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import DeliveryMap from "@/components/delivery-map";
import { apiFetch } from "@/lib/api";
import type { DeliveryPoint } from "@/lib/delivery-location";
import styles from "./telegram-menu.module.css";

type CheckoutRequest = <T>(action: string, body?: object) => Promise<T>;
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
export type TrackedOrder = { number: string; status: string };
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
    pending.current = true;
    setBusy(true);
    setError("");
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
      } else if (point && address.trim() && house.trim()) {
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

  const branches =
    options?.branches.filter((item) =>
      type === "pickup" ? item.pickup : item.delivery,
    ) ?? [];
  const valid = Boolean(
    branch &&
      (type === "pickup" ||
        saved ||
        (point && address.trim().length >= 3 && house.trim())),
  );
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
                    }}
                  >
                    Yetkazib berish
                  </button>
                )}
              </div>
              <label>
                Filial
                <select
                  aria-label="Filial"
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
                      <DeliveryMap
                        point={point}
                        locateDevice={locateDevice}
                        onChange={choosePoint}
                      />
                      <label>
                        Ko‘cha
                        <input
                          autoComplete="address-line1"
                          value={address}
                          maxLength={200}
                          onChange={(event) => {
                            addressEdited.current = Boolean(
                              event.target.value.trim(),
                            );
                            setAddress(event.target.value);
                          }}
                        />
                      </label>
                      <label>
                        Uy
                        <input
                          value={house}
                          maxLength={40}
                          onChange={(event) => {
                            houseEdited.current = Boolean(
                              event.target.value.trim(),
                            );
                            setHouse(event.target.value);
                          }}
                        />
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
          <button
            className={styles.primary}
            type="button"
            disabled={!quote && !valid}
            onClick={submit}
          >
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
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      setOrders(await request<TrackedOrder[]>("orders"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Buyurtmalar yuklanmadi.",
      );
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);
  const visible = orders ?? (newest ? [newest] : []);
  return (
    <section className={styles.panel}>
      <h1>Buyurtmalar</h1>
      {newest && <p role="status">{newest.number} buyurtmasi qabul qilindi.</p>}
      {error && <p role="alert">{error}</p>}
      {!orders && !error && <p>Buyurtmalar yuklanmoqda…</p>}
      {orders?.length === 0 && <p>Hali buyurtma yo‘q.</p>}
      <ul className={styles.cartList}>
        {visible.map((order) => (
          <li key={order.number}>
            <strong>{order.number}</strong>
            <span>{order.status}</span>
          </li>
        ))}
      </ul>
      <button className={styles.secondary} type="button" onClick={load}>
        Holatini yangilash
      </button>
    </section>
  );
}
