"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CustomerAuthPanel } from "@/components/customer-auth-panel";
import { ContactFooter } from "@/components/contact-footer";
import { ActiveOrderCard } from "@/components/order-progress";
import styles from "./profile.module.css";
import { MotionDiv, pageMotion, sectionMotion } from "@/components/motion-primitives";
import { RollingDigits } from "@/components/rolling-digits";
import { MediaImage } from "@/components/media-image";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { localizeMenuName } from "@/lib/customer-display";
import { localizeCustomerCopy } from "@/lib/customer-copy.mjs";
import { formatMoney, useCart } from "@/lib/cart";
import {
  isFinishedOrder,
  type OrderStatusEvent,
  orderTypeLabel,
  trackingLabel,
  trackingStatus,
  trackingTone,
} from "@/lib/order-tracking";
import { MapPin, Trash2 } from "lucide-react";
import {
  deliveryAddressText,
  isDeliveryLocation,
  type SavedAddress,
} from "@/lib/delivery-location";

type Dashboard = {
  id: string;
  name: string;
  phone: string;
  bonusBalance: string;
  customerOrders: {
    id: string;
    status: string;
    type: string;
    address?: string | null;
    deliveryAddress?: string | null;
    createdAt: string;
    /*
     * `status` ham keladi (server buyurtmaning barcha skalyar
     * maydonlarini qaytaradi) va `trackingStatus()` unga ustunlik
     * beradi — mijoz ko'rgan holat xodim panelidagi bilan bir xil
     * bo'lishi uchun.
     */
    order: {
      orderNumber: string;
      displayOrderNumber?: string | null;
      total: string;
      status?: string;
      statusHistory?: OrderStatusEvent[];
    };
  }[];
  favorites: { product: { id: string; name: string; imageUrl?: string | null; sellingPrice: string } }[];
};
export default function ProfilePage() {
  return (
    <SiteShell>
      <div className="mf-page-gutter bg-[var(--mf-ivory)]">
        <Profile />
        <div className="px-4 pb-4">
          <ContactFooter />
        </div>
      </div>
    </SiteShell>
  );
}

function Profile() {
  const meta = useTranslations("CustomerMeta");
  const t = useTranslations("Customer");
  const { customer, customerReady } = useCart();

  if (customerReady && customer?.accessToken) {
    return <AuthenticatedProfile key={customer.id} />;
  }

  return (
    <section className="mx-auto max-w-xl px-4 py-6">
      <div className="mf-card p-5 sm:p-6">
        <CustomerAuthPanel
          description={meta("verifyFavorites")}
          showWhileChecking
          title={t("telefon_orqali_profil_eadc1cfb")}
        />
      </div>
    </section>
  );
}

function AuthenticatedProfile() {
  const locale = useLocale();
  const meta = useTranslations("CustomerMeta");
  const t = useTranslations("Customer");
  const {
    customer,
    favoriteIds, favoriteCount, favoriteReady, favoriteError, retryFavorites,
    openFulfillment,
    setCustomer,
    showToast,
  } = useCart();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogFavorites, setCatalogFavorites] = useState<Dashboard["favorites"]>([]);

  const load = useCallback(async () => {
    if (!customer?.accessToken) {
      return;
    }

    setLoadError(null);
    try {
      const data = await apiFetch<Dashboard>("/customer/me/dashboard", { accessToken: customer.accessToken });
      setDashboard(data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Profilni yuklab bo'lmadi.");
    }
  }, [customer]);

  useEffect(() => {
    if (!favoriteReady || !favoriteIds.length) return;
    let alive=true;
    void apiFetch<Dashboard["favorites"][number]["product"][]>("/customer/menu/products").then(products=>{
      if(alive) setCatalogFavorites(products.map(product=>({product})));
    }).catch(()=>undefined);
    return ()=>{alive=false;};
  }, [favoriteReady, favoriteIds.length]);

  const favorites = [...new Map([...(dashboard?.favorites ?? []), ...catalogFavorites].filter(entry=>favoriteIds.includes(entry.product.id)).map((entry) => [entry.product.id, entry])).values()];

  useEffect(() => {
    void load();
  }, [load]);

  /*
   * HAQIQIY saqlangan manzillar.
   *
   * Ilgari bu ro'yxat o'tgan buyurtmalarning `deliveryAddress` MATNIDAN
   * yasalardi (eng ko'p 3 ta, tahrirlanmaydigan chip). Haqiqiy manzil
   * do'koni esa `/customer/me/addresses` — checkout dialogida
   * tahrirlanadigan o'sha ro'yxat. Natijada profil va checkout mijozga
   * IKKI XIL ro'yxat ko'rsatardi va profildan manzilni boshqarish
   * imkoni yo'q edi.
   */
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [pendingAddress, setPendingAddress] = useState<SavedAddress | null>(null);
  const [removingAddressId, setRemovingAddressId] = useState<string | null>(null);
  const removeInFlight = useRef(false);
  const addressDialog = useRef<HTMLDialogElement>(null);
  const cancelAddressButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = addressDialog.current;
    if (pendingAddress && dialog && !dialog.open) {
      dialog.showModal();
      cancelAddressButton.current?.focus();
    }
  }, [pendingAddress]);

  function closeAddressDialog() {
    if (!removeInFlight.current) {
      addressDialog.current?.close();
      setPendingAddress(null);
    }
  }

  const loadAddresses = useCallback(async () => {
    if (!customer?.accessToken) return;
    setAddressError(null);
    try {
      const saved = await apiFetch<SavedAddress[]>("/customer/me/addresses", {
        accessToken: customer.accessToken,
      });
      setAddresses(saved.filter((entry) => isDeliveryLocation(entry.location)));
    } catch {
      setAddressError("Manzillar yuklanmadi.");
    }
  }, [customer?.accessToken]);

  useEffect(() => {
    void loadAddresses();
  }, [loadAddresses]);

  async function removeAddress(id: string) {
    if (!customer?.accessToken || pendingAddress?.id !== id || removeInFlight.current) return;
    removeInFlight.current = true;
    setRemovingAddressId(id);
    setAddressError(null);
    try {
      await apiFetch(`/customer/me/addresses/${id}`, {
        method: "DELETE",
        ...(customer?.accessToken
          ? { accessToken: customer.accessToken }
          : {}),
      });
      setAddresses((current) => current.filter((entry) => entry.id !== id));
      addressDialog.current?.close();
      setPendingAddress(null);
      showToast(t("savedAddressDeleted"));
    } catch {
      setAddressError(t("savedAddressDeleteFailed"));
    } finally {
      removeInFlight.current = false;
      setRemovingAddressId(null);
    }
  }

  if (!customer?.accessToken) return null;

  const activeOrder = dashboard?.customerOrders.find((order) => !isFinishedOrder(order));
  const recentOrders = dashboard?.customerOrders.filter((order) => order.id !== activeOrder?.id);

  return (
    <MotionDiv {...pageMotion} className="mf-page-gutter py-5">
      {loadError ? (
        <div className="mf-card mb-4 p-4" role="alert">
          <p className="text-sm font-bold">{localizeCustomerCopy(loadError, locale)}</p>
          <button className="pressable mf-button-primary mt-3 px-4 py-2 text-sm font-black" onClick={() => void load()} type="button">{t("qayta_urinish_422d2790")}</button>
        </div>
      ) : null}
      {activeOrder ? <div className="mb-4"><ActiveOrderCard value={activeOrder} /></div> : null}
      <div className="grid w-full gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,320px)]">
        <div className={`${styles.identity} min-w-0 p-4 sm:p-5`}>
          <p className="text-xs font-black uppercase text-[color:var(--mf-ink-accent)]">{t("telefon_orqali_profil_eadc1cfb")}</p>
          <h1 className="mt-1 break-words text-2xl font-black text-[color:var(--mf-text)]">{dashboard?.name ?? customer.name}</h1>
          <p className="mt-1 text-sm font-bold text-[color:var(--mf-muted)]">{dashboard?.phone ?? customer.phone}</p>
          <div className="mt-3 inline-flex rounded-full bg-[#0A7168]/10 px-3 py-1 text-xs font-black text-[color:var(--mf-ink-accent)]">
            {t("profil_ulangan_817fff34")}</div>

          <div className="mt-4 grid grid-cols-3 gap-2">
            <Stat label={meta("orders")} value={`${dashboard?.customerOrders.length ?? 0}`} />
            <Stat label={meta("favorites")} value={favoriteReady ? String(favoriteCount) : "—"} rolling />
            <Stat label={meta("bonus")} value={formatMoney(dashboard?.bonusBalance ?? customer.bonusBalance ?? 0, locale)} />
          </div>
        </div>

        <div className={`${styles.actions} h-fit p-4 text-[color:var(--mf-text)]`}>
          <div className="grid gap-2">
            <Link className="pressable mf-button-primary px-4 py-3 text-center text-sm font-bold" href="/orders">
              {t("buyurtmalarim_44dff903")}</Link>
            <button
              className="pressable mf-button-secondary px-4 py-3 text-sm font-bold"
              onClick={() => {
                setCustomer(null);
                showToast("Profilingizdan chiqdingiz");
              }}
              type="button"
            >
              {t("chiqish_84f3032f")}</button>
          </div>
        </div>
      </div>

      <Panel title={t("saqlangan_manzillar_68b720a3")} errorScope>
        {addressError && !pendingAddress ? (
          <p role="alert" className="mb-3 text-sm font-bold text-[color:var(--mf-danger)]">
            {addressError}
          </p>
        ) : null}
        <div className="grid gap-3">
          {addresses.length ? (
            addresses.map((address) => (
              <div
                className="mf-cart-row flex min-w-0 items-start justify-between gap-3 p-4"
                key={address.id}
              >
                <div className="min-w-0">
                  <p className="break-words text-sm font-black text-[color:var(--mf-text)]">
                    {address.label || address.location.address}
                  </p>
                  <p className="mt-1 break-words text-xs font-semibold text-[color:var(--mf-muted)]">
                    {deliveryAddressText(address.location)}
                  </p>
                </div>
                <button
                  aria-label={t("savedAddressDeleteLabel", { address: address.label || address.location.address })}
                  className={styles.addressAction}
                  disabled={removingAddressId !== null}
                  onClick={() => {
                    setAddressError(null);
                    setPendingAddress(address);
                  }}
                  type="button"
                >
                  <Trash2 aria-hidden="true" size={17} />
                </button>
              </div>
            ))
          ) : (
            <p className="text-sm font-semibold text-[color:var(--mf-muted)]">
              {t("hali_saqlangan_manzil_yo_q_yetkazib_be_c1121169")}</p>
          )}
          <button
            className="mf-button-secondary inline-flex min-h-11 items-center gap-2 px-3 justify-self-start"
            onClick={openFulfillment}
            type="button"
          >
            <MapPin aria-hidden="true" size={17} />
            {t("manzil_qo_shish_yoki_o_zgartirish_beca1c6d")}</button>
        </div>
      </Panel>

      {pendingAddress ? (
        <dialog
          aria-labelledby="saved-address-delete-title"
          aria-describedby="saved-address-delete-description"
          className={styles.addressDialog}
          ref={addressDialog}
          onCancel={(event) => {
            event.preventDefault();
            closeAddressDialog();
          }}
        >
          <h2 id="saved-address-delete-title" className="text-lg font-black">
            {t("savedAddressDeleteTitle")}
          </h2>
          <p id="saved-address-delete-description" className="mt-2 break-words text-sm">
            {t("savedAddressDeletePrompt", { address: pendingAddress.label || pendingAddress.location.address })}
          </p>
          {addressError ? <p role="alert" className="mt-2 text-sm text-[color:var(--mf-danger)]">{addressError}</p> : null}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button ref={cancelAddressButton} className="mf-button-secondary min-h-11 px-3" disabled={removingAddressId !== null} onClick={closeAddressDialog} type="button">
              {t("bekor_qilish_7e0b9a83")}
            </button>
            <button className="mf-button-secondary min-h-11 px-3 font-bold text-[color:var(--mf-danger)]" disabled={removingAddressId !== null} onClick={() => void removeAddress(pendingAddress.id)} type="button">
              {t("o_chirish_85f07602")}
            </button>
          </div>
        </dialog>
      ) : null}

      <MotionDiv {...sectionMotion} className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title={t("so_nggi_buyurtmalar_d8239dae")}>
          <div className="grid gap-3">
            {recentOrders?.length ? (
              recentOrders.slice(0, 5).map((order) => (
                <Link className="pressable mf-cart-row block p-4 transition hover:border-[#22C55E]/36" href={`/orders/${order.id}`} key={order.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-black text-[color:var(--mf-text)]">{order.order.displayOrderNumber ?? order.order.orderNumber}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-semibold leading-5 text-[color:var(--mf-muted)]"><span className="mf-status-chip" data-tone={trackingTone(trackingStatus(order))}>{trackingLabel(trackingStatus(order), order.type, locale)}</span><span>{orderTypeLabel(order.type, locale)}</span></p>
                    </div>
                    <span className="shrink-0 font-black text-[color:var(--mf-ink-accent)]">{formatMoney(order.order.total, locale)}</span>
                  </div>
                </Link>
              ))
            ) : (
              <p className="text-sm font-semibold text-[color:var(--mf-muted)]">{t(activeOrder ? "webOrderHistoryEmpty" : "buyurtmalar_rasmiylashtirilgandan_keyi_eda360f4")}</p>
            )}
          </div>
        </Panel>

        <Panel title={t("sevimlilar_23030420")}>
          <div className="grid gap-3">
            {favoriteError ? <button type="button" className="mf-button-secondary min-h-11" onClick={retryFavorites}>{locale==="ru"?"Повторить загрузку избранного":"Sevimlilarni qayta yuklash"}</button> : !favoriteReady ? <p role="status">{locale==="ru"?"Загрузка…":"Yuklanmoqda…"}</p> : favorites.length ? favorites.map(({ product }) => (
              <Link className="pressable grid min-w-0 grid-cols-[72px_minmax(0,1fr)] gap-3 rounded-xl bg-[#0A7168]/7 p-2 transition hover:bg-[#0A7168]/10" href={`/product/${product.id}`} key={product.id}>
                <MediaImage
                  alt={product.name}
                  aspectClassName="h-[72px] w-[72px]"
                  className="rounded-xl"
                  sizes="72px"
                  src={product.imageUrl}
                />
                <div className="min-w-0">
                  <p className="break-words font-bold text-[color:var(--mf-text)]">{localizeMenuName(product.name, locale)}</p>
                  <p className="mt-1 text-sm font-bold text-[color:var(--mf-ink-accent)]">{formatMoney(product.sellingPrice, locale)}</p>
                </div>
              </Link>
            )) : <p className="text-sm font-semibold text-[color:var(--mf-muted)]">{t("mahsulot_kartasidagi_yurakchani_bosing_230fc4f3")}</p>}
          </div>
        </Panel>
      </MotionDiv>

    </MotionDiv>
  );
}



function Panel({ children, title, errorScope }: { children: React.ReactNode; title: string; errorScope?: boolean }) {
  return (
    <section data-form-error-scope={errorScope || undefined} className={`${styles.section} mt-4 py-4`}>
      <h2 className="mb-3 text-xl font-black text-[color:var(--mf-text)]">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ label, value, rolling=false }: { label: string; value: string; rolling?:boolean }) {
  return (
    <div className={`${styles.stat} min-w-0 p-2.5`}>
      <p className="text-[11px] font-bold text-[color:var(--mf-ink-accent)]">{label}</p>
      <p className="mt-1 break-words text-sm font-black text-[color:var(--mf-text)] sm:text-base">{rolling ? <RollingDigits value={value}/> : value}</p>
    </div>
  );
}
