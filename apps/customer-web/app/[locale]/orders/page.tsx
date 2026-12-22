"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompactCustomerOrderCard } from "@/components/active-customer-orders";
import {
  isFinishedOrder,
  type OrderStatusEvent,
} from "@/lib/order-tracking";
import { useOrderUpdates } from "@/lib/use-order-updates";
import { CustomerAuthPanel } from "@/components/customer-auth-panel";
import { MotionDiv, pageMotion } from "@/components/motion-primitives";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { localizeCustomerCopy } from "@/lib/customer-copy.mjs";
import { useCart } from "@/lib/cart";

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
    statusHistory?: OrderStatusEvent[];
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
  const [view, setView] = useState<"active"|"history">("active");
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
      const nextOrders = await apiFetch<CustomerOrder[]>("/customer/me/orders", { accessToken: customer.accessToken });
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
        const nextOrders = await apiFetch<CustomerOrder[]>("/customer/me/orders", { accessToken: refreshed.accessToken });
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

  const { activeOrders, history } = useMemo(() => ({
    activeOrders: orders.filter((order) => !isFinishedOrder(order)),
    history: orders.filter(isFinishedOrder),
  }), [orders]);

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

  const visible = view === "active" ? activeOrders : history;
  return (
    <MotionDiv {...pageMotion} className="mf-page-gutter mx-auto grid w-full max-w-3xl gap-4 py-5 sm:py-6">
      <section className="mf-checkout-card min-w-0 p-4 sm:p-5">
        <h1 className="text-[1.65rem] font-black leading-tight text-[color:var(--mf-text)]">{t("buyurtmalarim_44dff903")}</h1>
        <div className="mf-compact-order-tabs" role="group" aria-label={locale==="ru"?"Заказы":"Buyurtmalar"}>
          <button type="button" aria-pressed={view==="active"} onClick={()=>setView("active")}>{locale==="ru"?"Активные":"Faol"}</button>
          <button type="button" aria-pressed={view==="history"} onClick={()=>setView("history")}>{locale==="ru"?"История":"Tarix"}</button>
        </div>
        <div className="grid min-w-0 gap-2">
          {error ? <div className="mf-card-soft p-4" role="alert">
            <p>{localizeCustomerCopy(error, locale)}</p>
            <button type="button" className="mf-button-secondary mt-3 min-h-11 px-4" onClick={()=>void load()}>{t("qayta_urinish_422d2790")}</button>
          </div> : loading ? <div className="skeleton h-16 rounded-2xl" /> : visible.length ? visible.map(order=>
            <CompactCustomerOrderCard key={order.id} order={order} locale={locale} showTime={view==="history"||visible.length>1}/>
          ) : <div className="mf-card-soft p-4 text-sm">
            <p>{view==="active"?t("hozir_faol_buyurtma_yo_q_fc800e1f"):t("webOrderHistoryEmpty")}</p>
            <Link className="mf-button-primary mt-3 inline-flex min-h-11 items-center px-4" href="/menu">{t("menyuni_ko_rish_cdf1cbe5")}</Link>
          </div>}
        </div>
      </section>
    </MotionDiv>
  );
}
