import { OrderStatus, OrderType, PaymentStatus, type Prisma } from "@prisma/client";

const adminArchiveStatuses: OrderStatus[] = [OrderStatus.COMPLETED, OrderStatus.CANCELLED];
export const adminArchiveEligibility: Prisma.OrderWhereInput = {
  OR: [
    { status: { in: adminArchiveStatuses } },
    { status: OrderStatus.SERVED, type: { in: [OrderType.DINE_IN, OrderType.TAKEAWAY] }, paymentStatus: PaymentStatus.PAID },
  ],
};

export function isAdminArchiveEligible(order: { status: OrderStatus; type: OrderType; paymentStatus: PaymentStatus }): boolean {
  return adminArchiveStatuses.includes(order.status) ||
    (order.status === OrderStatus.SERVED &&
      (order.type === OrderType.DINE_IN || order.type === OrderType.TAKEAWAY) &&
      order.paymentStatus === PaymentStatus.PAID);
}
