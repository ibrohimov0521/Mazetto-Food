/*
 * TO'LOV HOLATI mijoz tilida, jumladan qisman qaytarilgan to'lovlar uchun.
 */
export { paymentStatusLabel } from "./payment-status-label.mjs";

export type TrackedOrder = {
  status: string;
  type: string;
  order?: { status?: string };
};

export function normalizeTrackingStatus(status: string, type: string): string {
  if (status === "CONFIRMED") return "NEW"; // Recorded at online checkout, before kitchen acceptance.
  if (status === "COOKING" || status === "ACCEPTED") return "PREPARING";
  if (status === "SERVED" && type !== "DELIVERY") return "COMPLETED";
  return status;
}

export function trackingStatus(value: TrackedOrder): string {
  return normalizeTrackingStatus(value.order?.status ?? value.status, value.type);
}

const pickupSteps = ["NEW", "PREPARING", "READY", "COMPLETED"] as const;
const deliverySteps = ["NEW", "PREPARING", "READY", "SERVED", "COMPLETED"] as const;

export function trackingSteps(type: string) {
  return type === "DELIVERY" ? deliverySteps : pickupSteps;
}

export function trackingLabel(rawStatus: string, type: string, locale = "uz"): string {
  const status = normalizeTrackingStatus(rawStatus, type);
  const delivery = type === "DELIVERY";
  const labels: Record<string, string> = locale === "ru"
    ? { NEW: "Новый заказ", PREPARING: "Готовится", READY: "Готов", SERVED: "Курьер в пути", COMPLETED: delivery ? "Доставлен" : "Выдан", CANCELLED: "Отменён" }
    : { NEW: "Yangi buyurtma", PREPARING: "Tayyorlanmoqda", READY: "Tayyor", SERVED: "Kuryer yo‘lda", COMPLETED: delivery ? "Yetkazildi" : "Topshirildi", CANCELLED: "Bekor qilindi" };
  return labels[status] ?? (locale === "ru" ? "Статус проверяется" : "Holat tekshirilmoqda");
}

export function orderTypeLabel(type: string, locale = "uz"): string {
  const ru = locale === "ru";
  if (type === "DELIVERY") return ru ? "Доставка" : "Yetkazib berish";
  if (type === "PICKUP") return ru ? "Самовывоз" : "Olib ketish";
  return type;
}

export function paymentMethodLabel(method: string | null | undefined, locale = "uz"): string {
  const ru = locale === "ru";
  if (!method) return ru ? "Не указано" : "Ko'rsatilmagan";
  if (method === "CASH") return ru ? "Наличные" : "Naqd";
  if (method === "CLICK") return "Click";
  if (method === "PAYME") return "Payme";
  if (method === "CARD") return ru ? "Карта" : "Karta";
  return method;
}

/*
 * HOLAT RANGI — bitta manba.
 *
 * Ilgari mijoz saytida bekor qilinmagan HAMMA holat bir xil sariq chip
 * bilan chizilardi: "Yangi" va "Yetkazildi" bir xil ko'rinardi, ya'ni
 * rang hech qanday ma'lumot bermasdi. Dizayn qoidasi esa sariqni
 * "kutilmoqda / e'tibor", yashilni "yakunlandi", qizilni "bekor" uchun
 * belgilaydi.
 *
 * `progress` uchun teal olinadi (sariq emas), chunki sariq asosiy
 * harakat va narx rangi — uni faol holatlarga ham berish CTA'ni
 * ko'rinmas qilib qo'yardi.
 */
export type TrackingTone = "pending" | "progress" | "done" | "cancelled";

export function trackingTone(status: string): TrackingTone {
  if (status === "CANCELLED") return "cancelled";
  if (status === "COMPLETED") return "done";
  if (status === "NEW") return "pending";
  return "progress";
}

export type OrderStatusEvent = {
  id: string;
  toStatus: string;
  createdAt: string;
  reason?: string | null;
  changedByEmployee?: { firstName: string; lastName: string } | null;
  changedByUser?: { displayName?: string | null } | null;
};

export type OrderTimelineRow = {
  key: string;
  status: string;
  state: "recorded" | "current" | "upcoming";
  event?: OrderStatusEvent;
};

export function isFinishedOrder(value: TrackedOrder): boolean {
  const status = trackingStatus(value);
  return status === "COMPLETED" || status === "CANCELLED";
}

function datedEvents(events: readonly OrderStatusEvent[]): OrderStatusEvent[] {
  return events
    .filter((event) => typeof event.createdAt === "string" && Number.isFinite(Date.parse(event.createdAt)))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Only show a time recorded for the actual current status, never the fetch time. */
export function lastStatusUpdate(value: TrackedOrder, events: readonly OrderStatusEvent[]): string | null {
  const current = trackingStatus(value);
  const latest = datedEvents(events).at(-1);
  return latest && normalizeTrackingStatus(latest.toStatus, value.type) === current
    ? latest.createdAt
    : null;
}

export function orderTimeline(value: TrackedOrder, events: readonly OrderStatusEvent[]): OrderTimelineRow[] {
  const current = trackingStatus(value);
  const rows: OrderTimelineRow[] = [];
  for (const event of datedEvents(events)) {
    const status = normalizeTrackingStatus(event.toStatus, value.type);
    if (rows.at(-1)?.status === status) continue;
    rows.push({ key: "event-" + event.id, status, state: "recorded", event });
  }

  const latest = rows.at(-1);
  if (latest?.status === current) latest.state = "current";
  else rows.push({ key: "current-" + current, status: current, state: "current" });

  const planned: readonly string[] = trackingSteps(value.type);
  const currentIndex = planned.indexOf(current);
  if (!isFinishedOrder(value) && currentIndex >= 0) {
    for (const step of planned.slice(currentIndex + 1)) {
      rows.push({ key: "planned-" + step, status: step, state: "upcoming" });
    }
  }
  return rows;
}
