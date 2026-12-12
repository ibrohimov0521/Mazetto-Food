import type { BadgeTone } from "../admin-ui/badge";
import type { OrderStatus, OrderType } from "../../lib/order-display";

type Status = { label: string; tone: BadgeTone };

export type KitchenTicketStatus = "NEW" | "ACCEPTED" | "COOKING" | "READY" | "COMPLETED" | "CANCELLED";

const kitchenStatuses: Record<KitchenTicketStatus, Status> = {
  NEW: { label: "Yangi", tone: "warning" },
  ACCEPTED: { label: "Tayyorlanmoqda", tone: "info" },
  COOKING: { label: "Tayyorlanmoqda", tone: "info" },
  READY: { label: "Tayyor", tone: "success" },
  COMPLETED: { label: "Yakunlangan", tone: "success" },
  CANCELLED: { label: "Bekor qilingan", tone: "danger" },
};

export function kitchenTicketStatus(status: KitchenTicketStatus): Status {
  return kitchenStatuses[status] ?? { label: "Holat mavjud emas", tone: "neutral" };
}

export function orderDocumentLabel(type: string | undefined): string {
  if (!type) return "Chek";
  if (type === "ORDER_SLIP") return "To‘lanmagan buyurtma cheki";
  if (type === "RECEIPT") return "Mijoz cheki";
  if (type === "KITCHEN") return "Oshxona cheki";
  if (type === "CANCELLATION") return "Bekor qilish cheki";
  if (type.startsWith("REFUND")) return "Pul qaytarish cheki";
  return "Hujjat";
}

export function courierStage(type: OrderType, status: OrderStatus): Status {
  if (type !== "DELIVERY") return { label: "Yetkazish talab qilinmaydi", tone: "neutral" };

  switch (status) {
    case "SERVED": return { label: "Yo‘lda", tone: "info" };
    case "COMPLETED": return { label: "Yetkazildi", tone: "success" };
    case "CANCELLED": return { label: "Bekor qilingan", tone: "danger" };
    default: return { label: "Yetkazish boshlanmagan", tone: "neutral" };
  }
}

const orderListQueryKeys = [
  "status", "statusGroup", "type", "paymentStatus", "branchId", "search", "from", "to", "offset",
] as const;

export function orderListHref(query: string): string {
  const incoming = new URLSearchParams(query);
  const params = new URLSearchParams();
  for (const key of orderListQueryKeys) {
    const value = incoming.get(key);
    if (value) params.set(key, value);
  }
  return params.size ? `/admin/orders?${params}` : "/admin/orders";
}
