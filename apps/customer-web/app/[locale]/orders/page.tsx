"use client";
import { formatStorefrontTimestamp } from "@/lib/storefront-format.mjs";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OrderProgress } from "@/components/order-progress";
import {
  orderTypeLabel,
  trackingLabel,
  trackingStatus,
} from "@/lib/order-tracking";
import { useOrderUpdates } from "@/lib/use-order-updates";
import { CustomerAuthPanel } from "@/components/customer-auth-panel";
import { MotionDiv, AnimatedNumber, pageMotion, sectionMotion } from "@/components/motion-primitives";
import { MediaImage } from "@/components/media-image";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { localizeMenuName } from "@/lib/customer-display";
import { localizeCustomerCopy } from "@/lib/customer-copy.mjs";
import { formatMoney, useCart } from "@/lib/cart";

type Dashboard = {
  id: string;
  name: string;
  phone: string;
  bonusBalance: string;
  customerOrders: CustomerOrder[];
  favorites: { product: { id: string; name: string; imageUrl?: string | null; sellingPrice: string } }[];
};
type CustomerOrder = {
  id: string;
  status: string;
  type: string;
  paymentMethod?: string | null;
  deliveryAddress?: string | null;
  createdAt: string;
  branch?: { name: string; address?: string | null } | null;
  order: {
    id: string;
    orderNumber: string;
    displayOrderNumber?: string | null;
    total: string;
    status?: string;
    items: {
      id: string;
      productName: string;
      variantName?: string | null;
      quantity: string;
      totalPrice: string;
      modifierSnapshot?: { name: string }[] | null;
      notes?: string | null;
    }[];
  };
};
export default function OrdersPage() {
  return (
    <SiteShell>
      <OrdersDashboard />
    </SiteShell>
  );
}

function OrdersDashboard() {
  const locale = useLocale();
  const meta = useTranslations("CustomerMeta");
  const t = useTranslations("Customer");
  const { customer, refreshCustomer } = useCart();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ordersRef = useRef<CustomerOrder[]>([]);
  ordersRef.current = orders;

  const load = useCallback(async (silent = false) => {
    if (!customer?.accessToken) {
      setLoading(false);
      return;
    }

    if (!silent) setLoading(true);
    setError(null);
    try {
      const [nextDashboard, nextOrders] = await Promise.all([
        apiFetch<Dashboard>("/customer/me/dashboard", { accessToken: customer.accessToken }),
        apiFetch<CustomerOrder[]>("/customer/me/orders", { accessToken: customer.accessToken }),
      ]);
      setDashboard(nextDashboard);
      setOrders(nextOrders);
    } catch (caught) {
      if (!(caught instanceof Error && caught.message.includes("Sessiya muddati tugagan"))) {
        setError(caught instanceof Error ? caught.message : "Buyurtmalarni yuklab bo'lmadi.");
        return;
      }
      const refreshed = await refreshCustomer();
      if (!refreshed) {
        setError(caught instanceof Error ? caught.message : "Buyurtmalarni yuklab bo'lmadi.");
        return;
      }

      try {
        const [nextDashboard, nextOrders] = await Promise.all([
          apiFetch<Dashboard>("/customer/me/dashboard", { accessToken: refreshed.accessToken }),
          apiFetch<CustomerOrder[]>("/customer/me/orders", { accessToken: refreshed.accessToken }),
        ]);
        setDashboard(nextDashboard);
        setOrders(nextOrders);
      } catch (retryError) {
        setError(retryError instanceof Error ? retryError.message : "Buyurtmalarni yuklab bo'lmadi.");
      }
    } finally {
      setLoading(false);
    }
  }, [customer, refreshCustomer]);

  const refreshOrder = useCallback(async (silent = false, orderId?: string) => {
    if (!orderId) {
      await load(silent);
      return;
    }

    const existingOrder = ordersRef.current.find((order) => order.order.id === orderId);
    if (!existingOrder) {
      await load(silent);
      return;
    }
    if (!customer?.accessToken) return;

    const fetchOrder = async (accessToken: string) => {
      const updatedOrder = await apiFetch<CustomerOrder>(
        `/customer/me/orders/${encodeURIComponent(existingOrder.id)}`,
        { accessToken },
      );
      setOrders((current) =>
        current.map((order) => order.id === updatedOrder.id ? updatedOrder : order),
      );
    };

    setError(null);
    try {
      await fetchOrder(customer.accessToken);
    } catch (caught) {
      if (!(caught instanceof Error && caught.message.includes("Sessiya muddati tugagan"))) {
        await load(true);
        return;
      }

      const refreshed = await refreshCustomer();
      if (!refreshed) {
        setError(caught instanceof Error ? caught.message : "Buyurtmalarni yuklab bo'lmadi.");
        return;
      }

      try {
        await fetchOrder(refreshed.accessToken);
      } catch (retryError) {
        setError(retryError instanceof Error ? retryError.message : "Buyurtmani yangilab bo'lmadi.");
      }
    }
  }, [customer?.accessToken, load, refreshCustomer]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeOrder = useMemo(
    () => orders.find((order) => !["COMPLETED", "CANCELLED"].includes(trackingStatus(order))) ?? null,
    [orders],
  );
  const history = orders.filter((order) => order.id !== activeOrder?.id);

  useOrderUpdates(customer?.accessToken, refreshOrder);

  if (!customer?.accessToken) {
    return (
      <section className="mx-auto max-w-3xl px-4 py-10">
        <div className="mf-card p-8">
          <CustomerAuthPanel
            description={meta("verifyOrderHistory")}
            title={t("telefonni_tasdiqlang_517d50f6")}
          />
        </div>
      </section>
    );
  }

  return (
    <MotionDiv {...pageMotion} className="mf-page-gutter grid w-full gap-5 py-5 sm:py-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="grid min-w-0 gap-5">
        <div className="mf-checkout-card min-w-0 p-4 sm:p-5">
          <p className="text-sm font-black uppercase text-[color:var(--mf-ink-accent)]">{t("buyurtmani_kuzatish_909196a4")}</p>
          <h1 className="mt-1 text-[1.65rem] font-black leading-tight text-[color:var(--mf-text)] sm:text-3xl">{t("buyurtmalarim_44dff903")}</h1>
          {activeOrder ? (
            <div className="mf-active-order-card mt-4 min-w-0 pt-4">
              <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#0A7168]/10 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-[color:var(--mf-ink-accent)]">{t("faol_buyurtma_2f3192b0")}</span>
                  </div>
                  <Link className="mt-3 block break-words text-2xl font-black leading-tight text-[color:var(--mf-text)] transition hover:text-[color:var(--mf-ink-accent)] sm:text-3xl" href={`/orders/${activeOrder.id}`}>
                    {customerOrderNumber(activeOrder.order)}
                  </Link>
                  <div className="mt-3 flex min-w-0 flex-wrap gap-2">
                    <InfoChip label={orderTypeLabel(activeOrder.type, locale)} />
                    {activeOrder.branch ? <InfoChip label={activeOrder.branch.name} /> : null}
                  </div>
                </div>
                <div className="mf-active-order-total flex min-w-0 items-center justify-between gap-3 py-2 lg:block lg:text-right">
                  <p className="text-[10px] font-black uppercase tracking-wide text-[color:var(--mf-text)]">{t("jami_52cea6a5")}</p>
                  <p className="whitespace-nowrap text-xl font-black text-[color:var(--mf-text)]">{formatMoney(activeOrder.order.total, locale)}</p>
                </div>
              </div>
              <OrderProgress value={activeOrder} />
              <div className="mt-5 grid min-w-0 gap-2.5">
                {activeOrder.order.items.map((item) => (
                  <div className="mf-active-order-item grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-3 text-sm text-[color:var(--mf-text)]" key={item.id}>
                    <div className="min-w-0">
                      <p className="break-words font-black leading-snug">
                        <span className="text-[color:var(--mf-ink-accent)]">{Number(item.quantity)}{t("x_11f6ad8e")}</span> {localizeMenuName(item.productName, locale)}
                      </p>
                      {item.variantName || item.modifierSnapshot?.length ? (
                        <p className="mt-1 break-words text-xs font-semibold leading-5 text-[color:var(--mf-muted)]">
                          {[item.variantName, ...(item.modifierSnapshot?.map((modifier) => modifier.name) ?? [])].filter(Boolean).join(" · ")}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-right font-black text-[color:var(--mf-ink-accent)]">{formatMoney(item.totalPrice, locale)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : loading ? <div className="skeleton mt-4 h-28 rounded-xl" /> : !error ? (
            <div className="mf-cart-row mt-5 p-6 text-sm font-semibold text-[color:var(--mf-muted)]">{t("hozir_faol_buyurtma_yo_q_fc800e1f")}</div>
          ) : null}
        </div>

        <MotionDiv {...sectionMotion} className="mf-checkout-card min-w-0 p-4 sm:p-5">
          <h2 className="text-[1.35rem] font-black leading-tight text-[color:var(--mf-text)] sm:text-2xl">{t("buyurtmalar_tarixi_a538931b")}</h2>
          <div className="mt-4 grid gap-3">
            {error ? (
              <div className="mf-card-soft p-8 text-center">
                <h3 className="text-2xl font-black text-[color:var(--mf-text)]">{t("buyurtmalar_yuklanmadi_5dac6964")}</h3>
                <p className="mt-2 text-sm font-semibold text-[color:var(--mf-muted)]">{localizeCustomerCopy(error, locale)}</p>
                <button className="pressable ripple mf-button-primary mt-5 px-5 py-3 font-black" onClick={() => void load()} type="button">
                  {t("qayta_urinish_422d2790")}</button>
              </div>
            ) : loading ? (
              Array.from({ length: 3 }, (_, index) => <div className="skeleton h-24 rounded-2xl" key={index} />)
            ) : history.length ? history.map((order) => (
              <Link className="pressable mf-cart-row block min-w-0 p-4 transition hover:border-[#0B8F83]/36" href={`/orders/${order.id}`} key={order.id}>
                <div className="grid min-w-0 gap-2 sm:flex sm:justify-between sm:gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-black leading-tight text-[color:var(--mf-text)]">{customerOrderNumber(order.order)}</p>
                    <p className="mt-1 text-sm leading-5 text-[color:var(--mf-muted)]">
                      <time dateTime={order.createdAt}>{formatStorefrontTimestamp(order.createdAt, locale)}</time> · {trackingLabel(trackingStatus(order), order.type, locale)}
                      {order.branch ? ` · ${order.branch.name}` : ""}
                    </p>
                    <p className="mt-2 break-words text-sm font-semibold leading-5 text-[color:var(--mf-muted)]">{orderSummary(order, locale)}</p>
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-black text-[color:var(--mf-ink-accent)] sm:text-right">{formatMoney(order.order.total, locale)}</span>
                </div>
              </Link>
            )) : (
              <div className="mf-card-soft p-8 text-center">
                <h3 className="text-2xl font-black text-[color:var(--mf-text)]">{t("hali_buyurtmalaringiz_yo_q_6a76c94d")}</h3>
                <p className="mt-2 text-sm font-semibold text-[color:var(--mf-muted)]">{t("birinchi_buyurtmangiz_shu_yerda_tarixi_cb2f456d")}</p>
                <Link className="pressable ripple mf-button-primary mt-5 inline-flex px-5 py-3 font-black" href="/menu">
                  {t("menyuni_ko_rish_cdf1cbe5")}</Link>
              </div>
            )}
          </div>
        </MotionDiv>
      </div>

      <aside className="grid min-w-0 content-start gap-5">
        <div className="mf-checkout-card min-w-0 p-4 sm:p-5">
          <p className="text-sm font-bold text-[color:var(--mf-ink-accent)]">{t("bonuslar_27e9996e")}</p>
          <p className="mt-2 break-words text-3xl font-black text-[color:var(--mf-text)] sm:text-4xl"><AnimatedNumber value={Number(dashboard?.bonusBalance ?? 0)} /> {t("so_m_ea86286f")}</p>
        </div>
        <div className="mf-checkout-card min-w-0 p-4 sm:p-5">
          <h2 className="text-xl font-black text-[color:var(--mf-text)]">{t("sevimlilar_23030420")}</h2>
          <div className="mt-4 grid gap-3">
            {dashboard?.favorites.length ? dashboard.favorites.map(({ product }) => (
              <Link className="pressable grid min-w-0 grid-cols-[64px_minmax(0,1fr)] gap-3 rounded-2xl bg-[#0A7168]/7 p-2" href={`/product/${product.id}`} key={product.id}>
                <MediaImage
                  alt={product.name}
                  aspectClassName="h-16 w-16"
                  className="rounded-xl"
                  sizes="64px"
                  src={product.imageUrl}
                />
                <div className="min-w-0">
                  <p className="break-words font-bold leading-tight text-[color:var(--mf-text)]">{localizeMenuName(product.name, locale)}</p>
                  <p className="mt-1 whitespace-nowrap text-sm text-[color:var(--mf-ink-accent)]">{formatMoney(product.sellingPrice, locale)}</p>
                </div>
              </Link>
            )) : <p className="text-sm text-[color:var(--mf-muted)]">{t("saqlangan_mahsulotlar_shu_yerda_ko_rin_78242c01")}</p>}
          </div>
        </div>
      </aside>
    </MotionDiv>
  );
}

function orderSummary(order: CustomerOrder, locale: string): string {
  return order.order.items
    .slice(0, 3)
    .map((item) => `${Number(item.quantity)}x ${localizeMenuName(item.productName, locale)}`)
    .join(", ");
}

function InfoChip({ label }: { label: string }) {
  return (
    <span className="min-w-0 rounded-full border border-[#0A7168]/12 bg-white/64 px-3 py-1.5 text-xs font-black text-[#0A4F55] shadow-[0_8px_18px_rgba(0,79,85,0.07)]">
      {label}
    </span>
  );
}

function customerOrderNumber(order: { displayOrderNumber?: string | null; orderNumber: string }): string {
  return order.displayOrderNumber ?? order.orderNumber;
}
