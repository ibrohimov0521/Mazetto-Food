import {
  KitchenTicketStatus,
  OrderStatus,
  OrderType,
  Prisma,
} from "@prisma/client";

export function orderStatusAfterKitchenHandoff(type: OrderType): OrderStatus {
  return type === OrderType.DELIVERY ? OrderStatus.READY : OrderStatus.COMPLETED;
}

export function kitchenStatusForOrder(
  status: OrderStatus,
): KitchenTicketStatus | null {
  switch (status) {
    case OrderStatus.CONFIRMED:
      return KitchenTicketStatus.ACCEPTED;
    case OrderStatus.PREPARING:
      return KitchenTicketStatus.COOKING;
    case OrderStatus.READY:
      return KitchenTicketStatus.READY;
    case OrderStatus.SERVED:
    case OrderStatus.COMPLETED:
      return KitchenTicketStatus.COMPLETED;
    case OrderStatus.CANCELLED:
      return KitchenTicketStatus.CANCELLED;
    default:
      return null;
  }
}

export async function syncKitchenTickets(
  tx: Prisma.TransactionClient,
  orderId: string,
  status: OrderStatus,
  correction?: { actorId: string; reason: string },
) {
  const next = correction && status === OrderStatus.NEW
    ? KitchenTicketStatus.NEW
    : kitchenStatusForOrder(status);
  if (!next) return;
  // An explicit admin correction may reopen completed tickets. Cancelled
  // tickets are never resurrected (their items/stock may have been reversed).
  if (correction) {
    const terminal = next === KitchenTicketStatus.COMPLETED || next === KitchenTicketStatus.CANCELLED;
    const tickets = await tx.kitchenTicket.findMany({
      where: {
        orderId,
        status: { not: KitchenTicketStatus.CANCELLED },
        ...(terminal ? {} : { items: { some: { status: "ACTIVE", orderItem: { status: "ACTIVE" } } } }),
      },
      select: { id: true, status: true, version: true, acceptedAt: true },
    });
    for (const ticket of tickets) {
      if (ticket.status === next) continue;
      const updated = await tx.kitchenTicket.update({
        where: { id: ticket.id },
        data: {
          status: next,
          version: { increment: 1 },
          completedAt: terminal ? new Date() : null,
          ...(next !== KitchenTicketStatus.NEW && !terminal ? { acceptedAt: ticket.acceptedAt ?? new Date() } : {}),
        },
      });
      await tx.kitchenTicketEvent.create({ data: {
        ticketId: ticket.id,
        eventType: "KitchenTicketAdminCorrected",
        previousStatus: ticket.status,
        newStatus: next,
        actorId: correction.actorId,
        reason: correction.reason,
        version: updated.version,
      } });
    }
    return;
  }
  await tx.kitchenTicket.updateMany({
    where: {
      orderId,
      status: {
        notIn: [KitchenTicketStatus.COMPLETED, KitchenTicketStatus.CANCELLED],
      },
    },
    data: {
      status: next,
      ...([
        KitchenTicketStatus.COMPLETED,
        KitchenTicketStatus.CANCELLED,
      ].includes(next as "COMPLETED" | "CANCELLED")
        ? { completedAt: new Date() }
        : {}),
    },
  });
}
