import { OrderSource, OrderType, Prisma } from "@prisma/client";

export function kitchenPosOrderVisibilityWhere(
  showPosOrders: boolean,
): Prisma.OrderWhereInput {
  return showPosOrders
    ? {}
    : {
        NOT: {
          source: OrderSource.POS,
          type: { not: OrderType.DELIVERY },
        },
      };
}

export function isKitchenPosOrder(order: { source: OrderSource; type?: OrderType }): boolean {
  return order.source === OrderSource.POS && order.type !== OrderType.DELIVERY;
}
