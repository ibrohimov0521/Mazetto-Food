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
