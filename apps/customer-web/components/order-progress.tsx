"use client";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { orderStatusIcon } from "./order-status-icon";
import { trackingLabel, trackingStatus, trackingSteps, type TrackedOrder } from "../lib/order-tracking";
import styles from "./order-progress.module.css";

export function OrderProgress({ value, children }: { value: TrackedOrder; children?: ReactNode }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const status = trackingStatus(value);
  const delivery = value.type === "DELIVERY";
  const steps: readonly string[] = trackingSteps(value.type);
  const index = steps.indexOf(status);
  const Icon = orderStatusIcon(status, value.type);
  const descriptions: Record<string, string> = locale === "ru" ? {
    NEW: "Заказ ожидает подтверждения.",
    PREPARING: "Повара готовят ваш заказ.",
    READY: delivery ? "Заказ готов и ожидает передачи курьеру." : "Заказ готов. Его можно забрать в филиале.",
    SERVED: delivery ? "Курьер уже в пути с вашим заказом." : "Заказ выдан.",
    COMPLETED: "Приятного аппетита! Спасибо, что выбрали нас.",
    CANCELLED: "Этот заказ отменён.",
  } : {
    NEW: "Buyurtmangiz qabul qilinishini kutmoqda.",
    PREPARING: "Oshpazlar buyurtmangizni tayyorlashmoqda.",
    READY: delivery ? "Buyurtmangiz tayyor. Kuryerning yo‘lga chiqishi kutilmoqda." : "Buyurtmangiz tayyor. Uni filialdan olishingiz mumkin.",
    SERVED: delivery ? "Kuryer buyurtmangiz bilan yo'lga chiqdi." : "Buyurtmangiz topshirildi.",
    COMPLETED: "Yoqimli ishtaha! Bizni tanlaganingiz uchun rahmat.",
    CANCELLED: "Bu buyurtma bekor qilingan.",
  };
  return (
    <section className={styles.progress} data-with-map={!!children} aria-label={t("buyurtma_bosqichlari_93ff8b5e")} data-order-status={status}>
      <div className={styles.current} data-cancelled={status === "CANCELLED"} role="status" aria-live="polite" aria-atomic="true">
        <span className={styles.currentIcon}><Icon size={28} aria-hidden="true" /></span>
        <div><strong>{trackingLabel(status, value.type, locale)}</strong><p>{descriptions[status] ?? t("buyurtma_holati_yangilanmoqda_b92fff76")}</p></div>
      </div>
      {children && <div className={styles.map}>{children}</div>}
      {index >= 0 && (
        <ol className={styles.steps}>
          {steps.map((step, position) => {
            const StepIcon = orderStatusIcon(step, value.type);
            const label = trackingLabel(step, value.type, locale);
            return (
              <li key={step} aria-current={position === index ? "step" : undefined} data-complete={position < index}>
                <span className={styles.symbol}><StepIcon size={19} aria-hidden="true" /></span>
                <span>{label}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
