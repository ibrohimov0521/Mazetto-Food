"use client";
import { useLocale, useTranslations } from "next-intl";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, MapPin, RotateCw, ShoppingBag, Truck, X } from "lucide-react";
import { DeliveryAddressPicker } from "./delivery-address-picker";
import { deliveryPointCoverage } from "../lib/delivery-radius.mjs";
import { resolveCheckoutBranch } from "../lib/checkout-branch.mjs";
import { useCheckoutRuntime } from "../lib/checkout-runtime";
import type { Fulfillment } from "../lib/fulfillment";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";
import type { Branch } from "../lib/types";
import type { DeliveryLocation } from "../lib/delivery-location";
import "leaflet/dist/leaflet.css";
import "../app/[locale]/checkout/checkout.css";
import "./fulfillment-dialog.css";

export default function FulfillmentDialog({
  initial,
  onConfirm,
  onClose,
  onInvalidate,
}: {
  initial: Fulfillment | null;
  onConfirm: (value: Fulfillment) => void;
  onClose: () => void;
  onInvalidate?: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const { request: apiFetch, customer, preview } = useCheckoutRuntime();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [type, setType] = useState<"DELIVERY" | "PICKUP">(
    initial?.type ?? "DELIVERY",
  );
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState(() => {
    if (initial?.branchId) return initial.branchId;
    if (preview) return "";
    try {
      return localStorage.getItem("mazetto.customer.branchId") ?? "";
    } catch {
      return "";
    }
  });
  const [location, setLocation] = useState<DeliveryLocation | null>(
    initial?.location ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const version = useRef(0);
  const eligible = branches.filter((item) =>
    item.acceptsOrders !== false && item.isOpen !== false && item.temporarilyClosed !== true &&
    (type === "DELIVERY" ? item.deliveryEnabled !== false : item.pickupEnabled !== false),
  );
  const branch = resolveCheckoutBranch(eligible, branchId);
  const enabled = Boolean(branch && !loading && !error);
  const outside = type === "DELIVERY" && deliveryPointCoverage(
    location, branch?.coordinates, branch?.deliveryTiers, branch?.deliveryMaxKm,
  )?.inside === false;
  function selectType(next: "DELIVERY" | "PICKUP") {
    if (next === type) return;
    setBranchId(branch?.id ?? "");
    setType(next);
  }
  const load = useCallback(async () => {
    const current = ++version.current;
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<Branch[]>("/customer/branches");
      if (current !== version.current) return;
      setBranches(result);
    } catch (error) {
      if (current === version.current)
        setError(
          error instanceof Error ? error.message : "Filiallar yuklanmadi.",
        );
    } finally {
      if (current === version.current) setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
    return () => {
      version.current++;
    };
  }, [load]);
  useEffect(() => {
    const element = dialog.current;
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element?.showModal();
    return () => {
      element?.close();
      document.body.style.overflow = oldOverflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  function confirm(nextLocation: DeliveryLocation | null) {
    if (!branch || !enabled || (type === "DELIVERY" && !nextLocation)) return;
    if (type === "DELIVERY" && deliveryPointCoverage(
      nextLocation, branch.coordinates, branch.deliveryTiers, branch.deliveryMaxKm,
    )?.inside === false) return;
    onConfirm({
      type,
      branchId: branch.id,
      branchName: branch.name,
      branchAddress: branch.address ?? "",
      location: type === "DELIVERY" ? nextLocation : null,
    });
  }

  return (
    <dialog
      ref={dialog}
      className="mf-checkout-page mf-fulfillment-dialog"
      aria-labelledby="fulfillment-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) close.current();
      }}
    >
      <header className="mf-fulfillment-header">
        <div>
          <span>{t("buyurtma_manzili_eb056d0c")}</span>
          <h2 id="fulfillment-title">{t("qabul_qilish_turini_tanlang_66d88c82")}</h2>
        </div>
        <button
          type="button"
          className="mf-icon-control"
          aria-label={t("oynani_yopish_f73f6497")}
          title={t("yopish_483046a0")}
          disabled={saving}
          onClick={onClose}
        >
          <X size={22} />
        </button>
      </header>
      <div
        className="mf-delivery-segment mf-fulfillment-modes"
        role="group"
        aria-label={t("qabul_qilish_usuli_24c2e8dd")}
      >
        <button
          type="button"
          disabled={saving}
          aria-pressed={type === "DELIVERY"}
          onClick={() => selectType("DELIVERY")}
        >
          <Truck size={20} />
          <span>{t("yetkazib_berish_199c427a")}</span>
        </button>
        <button
          type="button"
          disabled={saving}
          aria-pressed={type === "PICKUP"}
          onClick={() => selectType("PICKUP")}
        >
          <ShoppingBag size={20} />
          <span>{t("olib_ketish_903d19bf")}</span>
        </button>
      </div>
      <div className="mf-fulfillment-body">
        {loading ? (
          <p className="mf-address-loading" role="status">
            {t("filiallar_yuklanmoqda_7a670325")}</p>
        ) : null}
        {error ? (
          <div className="mf-checkout-error" role="alert">
            {localizeCustomerCopy(error, locale)}
            <button
              type="button"
              className="mf-text-command"
              onClick={() => void load()}
            >
              <RotateCw size={16} />
              {t("qayta_urinish_422d2790")}</button>
          </div>
        ) : null}
        {!loading && !error && eligible.length === 0 ? (
          <p className="mf-checkout-error" role="status">
            {t("hozir_buyurtma_qabul_qiladigan_filial_d1d4aa45")}
          </p>
        ) : null}
        {enabled && eligible.length === 1 && type === "DELIVERY" ? (
          <p className="mf-fulfillment-single">
            <span>{t("filial_71af259b")}</span>
            <strong>{branch?.name}</strong>
          </p>
        ) : null}
        {!loading && !error && eligible.length > 1 ? (
          <fieldset className="mf-fulfillment-branches" disabled={saving}>
            <legend>
              {type === "PICKUP" ? t("qaysi_filialdan_olasiz_b366994a") : t("filial_71af259b")}
            </legend>
            {eligible.map((item) => (
              <label
                className={"mf-fulfillment-branch" + (item.id === branch?.id ? " is-selected" : "")}
                key={item.id}
              >
                <input
                  type="radio"
                  name="fulfillment-branch"
                  checked={item.id === branch?.id}
                  onChange={() => setBranchId(item.id)}
                />
                <MapPin size={20} />
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.address ?? ""}</small>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {type === "DELIVERY" && enabled ? (
          <DeliveryAddressPicker
            key={customer?.id ?? "guest"}
            value={location}
            center={branch?.coordinates}
            deliveryTiers={branch?.deliveryTiers}
            deliveryMaxKm={branch?.deliveryMaxKm}
            onBusyChange={setSaving}
            onRemove={(removed) => {
              if (
                location &&
                removed.latitude === location.latitude &&
                removed.longitude === location.longitude &&
                removed.address === location.address &&
                removed.house === location.house
              ) {
                setLocation(null);
                onInvalidate?.();
              }
            }}
            onChange={(value) => {
              setLocation(value);
              if (value) confirm(value);
            }}
          />
        ) : null}
        {outside && (
          <p className="mf-checkout-error" role="alert">{t("deliveryOutsideZone")}</p>
        )}
        {type === "PICKUP" && enabled && branch ? (
          <div className="mf-pickup-location">
            <ShoppingBag size={28} />
            <strong>{branch.name}</strong>
            <p>{branch.address}</p>
          </div>
        ) : null}
      </div>
      {type === "PICKUP" ? (
        <footer className="mf-fulfillment-footer">
          <button
            className="mf-checkout-submit"
            type="button"
            disabled={!enabled || loading}
            onClick={() => confirm(null)}
          >
            <Check size={18} />
            {t("shu_filialdan_olaman_94d66c59")}</button>
        </footer>
      ) : null}
    </dialog>
  );
}
