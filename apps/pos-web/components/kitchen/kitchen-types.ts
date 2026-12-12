/*
 * Oshxona ekrani (KDS) uchun umumiy tiplar va ustunlar.
 *
 * Backend `/kitchen/orders` javobi `kitchen.service.ts` dagi
 * `ticketInclude()` bilan bir xil: chipta maydonlari, buyurtma va
 * yuborilgan mahsulotlarning snapshotlari. Stansiya yo'nalishi snapshotda
 * bor, ammo haqiqiy stansiya xaritasi tayyor bo'lmaguncha filtr qo'llanmaydi.
 */

import { Flame, PackageCheck, ShoppingBag } from "lucide-react";

export type KitchenTicketStatus =
  | "NEW"
  | "ACCEPTED"
  | "COOKING"
  | "READY"
  | "COMPLETED"
  | "CANCELLED";

export type KitchenAction =
  | "accept"
  | "start"
  | "ready"
  | "complete"
  | "cancel";

export type KitchenQueueResponse = {
  items: KitchenTicket[];
  hasMore: boolean;
  limit: number;
  kitchenPosOrdersEnabled?: boolean;
};

export type KitchenTicket = {
  id: string;
  ticketNumber: string;
  status: KitchenTicketStatus;
  priority: number;
  version: number;
  revisionNumber?: number;
  isSupplement?: boolean;
  createdAt: string;
  acceptedAt?: string | null;
  pendingSync?: boolean;
  items: {
    id: string;
    orderItemId?: string | null;
    status?: string;
    productName: string;
    variantName?: string | null;
    quantity: string;
    notes?: string | null;
    modifierSnapshot?: unknown;
    stationRouting?: "KITCHEN" | "BAR" | "RECEIPT" | "NONE";
    printerIdSnapshot?: string | null;
    printerNameSnapshot?: string | null;
  }[];
  order: {
    id: string;
    branchId?: string;
    status?: string;
    orderNumber: string;
    displayOrderNumber?: string | null;
    source: "POS" | "WEB" | "TELEGRAM";
    type: "DINE_IN" | "TAKEAWAY" | "DELIVERY";
    total: string;
    paymentStatus?: string;
    payments?: {
      amount: string;
      status: string;
      refunds: { amount: string }[];
    }[];
    customerOrder?: {
      paymentMethod: string | null;
      customer?: { name: string } | null;
    } | null;
    statusHistory?: {
      toStatus: string;
      reason?: string | null;
      createdAt?: string;
      changedByEmployee?: {
        firstName: string;
        lastName?: string | null;
      } | null;
    }[];
    isSupplemental?: boolean;
    supplementNumber?: number | null;
    notes?: string | null;
    kitchenComment?: string | null;
    branch?: { id?: string; name?: string | null } | null;
    table?: { number?: number | null; name?: string | null } | null;
    items: {
      id: string;
      productId?: string | null;
      variantId?: string | null;
      productName: string;
      variantName?: string | null;
      quantity: string;
      notes?: string | null;
      modifierSnapshot?: unknown;
    }[];
  };
};

export const kitchenStatusLabels: Record<KitchenTicketStatus, string> = {
  NEW: "Yangi",
  ACCEPTED: "Qabul qilindi",
  COOKING: "Tayyorlanmoqda",
  READY: "Tayyor",
  COMPLETED: "Yopilgan",
  CANCELLED: "Bekor qilingan",
};

export const kitchenColumns = [
  {
    status: "NEW",
    title: "Yangi",
    short: "Yangi",
    tone: "new",
    icon: ShoppingBag,
  },
  {
    status: "COOKING",
    title: "Tayyorlanmoqda",
    short: "Tayyorlanmoqda",
    tone: "cooking",
    icon: Flame,
  },
  {
    status: "READY",
    title: "Tayyor buyurtmalar",
    short: "Tayyor",
    tone: "ready",
    icon: PackageCheck,
  },
] as const;

/**
 * Ustundagi asosiy amal.
 *
 * COOKING uchun matn FE'L ("Tayyor bo'ldi") — ustun sarlavhasi
 * "Tayyor" bilan adashmasligi uchun.
 */
export function kitchenColumnStatus(ticket: KitchenTicket) {
  if (ticket.status === "ACCEPTED" ||
      (ticket.status === "NEW" && ticket.order.source === "POS" &&
        ticket.order.status === "CONFIRMED")) return "COOKING";
  return ticket.status;
}

export function kitchenPrimaryAction(
  status: KitchenTicketStatus,
): { action: KitchenAction; label: string } | null {
  const actions: Partial<
    Record<KitchenTicketStatus, { action: KitchenAction; label: string }>
  > = {
    NEW: { action: "accept", label: "Qabul qilish" },
    ACCEPTED: { action: "ready", label: "Tayyor" },
    COOKING: { action: "ready", label: "Tayyor" },
    READY: { action: "complete", label: "Topshirish" },
  };

  return actions[status] ?? null;
}
