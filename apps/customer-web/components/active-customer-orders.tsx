"use client";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, PackageCheck } from "lucide-react";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useCart } from "@/lib/cart";
import { apiFetch } from "@/lib/api";
import { formatStorefrontMoney, formatStorefrontShortTimestamp } from "@/lib/storefront-format.mjs";
import { isFinishedOrder, trackingLabel, trackingStatus } from "@/lib/order-tracking";
import { orderStatusIcon } from "./order-status-icon";

export type CompactCustomerOrder = { id: string; status: string; type: string; createdAt?: string; order: { total?: string | number; status?: string; orderNumber: string; displayOrderNumber?: string | null } };

export function ActiveCustomerOrders() {
  const { customer } = useCart();
  const locale = useLocale();
  const token = customer?.accessToken;
  const [snapshot, setSnapshot] = useState<{ token: string; orders: CompactCustomerOrder[] } | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!token) return;
    try {
      const orders = await apiFetch<CompactCustomerOrder[]>("/customer/me/orders/active", { accessToken: token, signal, cache: "no-store" });
      if (!signal.aborted) setSnapshot({ token, orders: orders.filter(order => !isFinishedOrder(order) && order.id) });
    } catch {
      // A failed refresh must not invent an order or leak it across accounts.
      if (!signal.aborted) setSnapshot(null);
    }
  }, [token]);
  useEffect(() => {
    if (!token) return;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    let stopped = false;
    function refresh() {
      clearTimeout(timer);
      controller?.abort();
      if (stopped || document.visibilityState !== "visible" || !navigator.onLine) return;
      const attempt = new AbortController();
      controller = attempt;
      void load(attempt.signal).finally(() => {
        if (!stopped && !attempt.signal.aborted) timer = setTimeout(refresh, 15_000);
      });
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => { stopped = true; clearTimeout(timer); controller?.abort(); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); window.removeEventListener("offline", refresh); };
  }, [load, token]);
  const current = snapshot?.token === token ? snapshot?.orders : undefined;
  if (!current?.length) return null;
  return <section className="mf-active-order-strip mf-page-gutter" aria-label={locale === "ru" ? "Активные заказы" : "Faol buyurtmalar"}>
    {current.map(order => <CompactCustomerOrderCard key={order.id} order={order} locale={locale} />)}
  </section>;
}

export function CompactCustomerOrderCard({order, locale, showTime=false}: {order:CompactCustomerOrder;locale:string;showTime?:boolean}) {
  const status = trackingStatus(order);
  const Icon = orderStatusIcon(status, order.type) ?? PackageCheck;
  return <Link href={"/orders/" + encodeURIComponent(order.id) + (order.type === "DELIVERY" && !isFinishedOrder(order) ? "?map=1" : "")} className="mf-active-order-card">
    <span className="mf-active-order-icon"><Icon size={22} aria-hidden="true" /></span>
    <span className="mf-compact-order-text"><strong>{trackingLabel(status, order.type, locale)}</strong><small>{locale === "ru" ? "Заказ" : "Buyurtma"} · <span>{order.order.displayOrderNumber ?? order.order.orderNumber}</span>{showTime && order.createdAt && Number.isFinite(Date.parse(order.createdAt)) && <time dateTime={order.createdAt}> · {formatStorefrontShortTimestamp(order.createdAt)}</time>}</small>{order.order.total !== undefined && Number.isFinite(Number(order.order.total)) && <b>{formatStorefrontMoney(order.order.total,locale)}</b>}</span>
    <ChevronRight size={18} aria-hidden="true" />
  </Link>;
}
