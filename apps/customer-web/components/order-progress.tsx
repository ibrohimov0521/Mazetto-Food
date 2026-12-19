"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { formatStorefrontTimestamp } from "@/lib/storefront-format.mjs";
import { orderStatusIcon } from "./order-status-icon";
import { lastStatusUpdate, orderTimeline, orderTypeLabel, trackingLabel, trackingStatus, type OrderStatusEvent, type TrackedOrder } from "../lib/order-tracking";
import styles from "./order-progress.module.css";

type TrackingCardOrder = TrackedOrder & {
  id: string;
  order: { status?: string; orderNumber: string; displayOrderNumber?: string | null; statusHistory?: OrderStatusEvent[] };
};

function getStatusNotes(locale: string, delivery: boolean): Record<string, string> {
  if (locale === "ru") return {
    NEW: "Заказ ожидает подтверждения.",
    PREPARING: "Повара готовят ваш заказ.",
    READY: delivery ? "Заказ готов и ожидает передачи курьеру." : "Заказ готов. Его можно забрать в филиале.",
    SERVED: "Курьер уже в пути с вашим заказом.",
    COMPLETED: "Приятного аппетита! Спасибо, что выбрали нас.",
    CANCELLED: "Этот заказ отменён.",
  };
  return {
    NEW: "Buyurtmangiz qabul qilinishini kutmoqda.",
    PREPARING: "Oshpazlar buyurtmangizni tayyorlashmoqda.",
    READY: delivery ? "Buyurtmangiz tayyor. Kuryerning yo‘lga chiqishi kutilmoqda." : "Buyurtmangiz tayyor. Uni filialdan olishingiz mumkin.",
    SERVED: "Kuryer buyurtmangiz bilan yo‘lga chiqdi.",
    COMPLETED: "Yoqimli ishtaha! Bizni tanlaganingiz uchun rahmat.",
    CANCELLED: "Bu buyurtma bekor qilingan.",
  };
}

function LastUpdated({ value, events }: { value: TrackedOrder; events: readonly OrderStatusEvent[] }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const updatedAt = lastStatusUpdate(value, events);
  return updatedAt ? (
    <p data-order-last-update>
      {t("webOrderUpdated")}: <time dateTime={updatedAt}>{formatStorefrontTimestamp(updatedAt, locale)}</time>
    </p>
  ) : null;
}

export function OrderProgress({ value, events = [] }: { value: TrackedOrder; events?: readonly OrderStatusEvent[] }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const status = trackingStatus(value);
  const Icon = orderStatusIcon(status, value.type);
  const descriptions = getStatusNotes(locale, value.type === "DELIVERY");

  return (
    <section className={styles.progress} aria-label={t("buyurtma_bosqichlari_93ff8b5e")} data-order-status={status}>
      <div className={styles.current} data-cancelled={status === "CANCELLED"} role="status" aria-live="polite" aria-atomic="true">
        <span className={styles.currentIcon}><Icon size={23} aria-hidden="true" /></span>
        <div className={styles.statusCopy}>
          <strong>{trackingLabel(status, value.type, locale)}</strong>
          <p>{descriptions[status] ?? t("buyurtma_holati_yangilanmoqda_b92fff76")}</p>
          <LastUpdated events={events} value={value} />
        </div>
      </div>
    </section>
  );
}

export function OrderTimeline({ value, events = [] }: { value: TrackedOrder; events?: readonly OrderStatusEvent[] }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const rows = orderTimeline(value, events);
  return (
    <section className="mf-checkout-card p-5" data-order-timeline>
      <h2 className="text-xl font-black">{t("holatlar_tarixi_3ccda5b8")}</h2>
      <ol className={styles.timeline}>
        {rows.map(({ key, status, state, event }) => {
          const Icon = orderStatusIcon(status, value.type);
          const employee = event?.changedByEmployee;
          const actor = employee
            ? [employee.firstName, employee.lastName].filter(Boolean).join(" ")
            : event?.changedByUser?.displayName;
          return (
            <li aria-current={state === "current" ? "step" : undefined} data-state={state} key={key}>
              <span className={styles.timelineIcon}><Icon size={17} aria-hidden="true" /></span>
              <div className={styles.timelineCopy}>
                <span data-order-step-label>{trackingLabel(status, value.type, locale)}</span>
                {state === "upcoming" ? <span className="sr-only">{t("webOrderUpcoming")}</span> : null}
                {event ? <time dateTime={event.createdAt}>{formatStorefrontTimestamp(event.createdAt, locale)}</time> : null}
                {actor ? <span className={styles.timelineNote}>{actor}</span> : null}
                {event?.reason ? <p className={styles.timelineNote}>{event.reason}</p> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ActiveOrderCard({ value }: { value: TrackingCardOrder }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const status = trackingStatus(value);
  const Icon = orderStatusIcon(status, value.type);
  return (
    <Link href={"/orders/" + encodeURIComponent(value.id)} className={styles.compact} data-active-order-card>
      <span className={styles.compactIcon}><Icon size={20} aria-hidden="true" /></span>
      <div className={styles.compactCopy}>
        <span>{t("faol_buyurtma_2f3192b0")} · {value.order.displayOrderNumber ?? value.order.orderNumber}</span>
        <strong>{trackingLabel(status, value.type, locale)}</strong>
        <span>{orderTypeLabel(value.type, locale)}</span>
        <LastUpdated events={value.order.statusHistory ?? []} value={value} />
      </div>
      <span className={styles.compactAction}>{t("buyurtmani_kuzatish_909196a4")}</span>
    </Link>
  );
}
