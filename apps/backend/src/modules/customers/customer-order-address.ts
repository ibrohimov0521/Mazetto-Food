import { BadRequestException, NotFoundException } from "@nestjs/common";
import { OrderStatus, Prisma } from "@prisma/client";
import type { PrismaService } from "../../prisma/prisma.service";
import { recordOrderEvent, ORDER_EVENTS } from "../orders/order-events";
import { normalizeDeliveryLocation, deliveryAddressText } from "./delivery-location";
import { coordinateFromJson, haversineKm } from "./delivery-distance";
import { discardCustomerRoadEstimate } from "./courier-navigation";
import type { DeliveryLocationDto } from "./dto/delivery-location.dto";

export function originalAddressPoint(location: unknown) {
  if (!location || typeof location !== "object" || Array.isArray(location)) return null;
  const record = location as Record<string, unknown>;
  return "originalPoint" in record ? coordinateFromJson(record.originalPoint) : coordinateFromJson(location);
}
export function validateAddressMove(previous: unknown, target: DeliveryLocationDto) {
  const location = normalizeDeliveryLocation(target);
  const anchor = originalAddressPoint(previous);
  const distance = anchor ? haversineKm(anchor, location) : null;
  if (!anchor || distance === null || distance > 0.1)
    throw new BadRequestException("Manzilni faqat dastlabki nuqtadan 100 metr ichida o‘zgartirish mumkin.");
  return { location, anchor };
}

export async function updateCustomerOrderAddress(prisma: PrismaService, customerId: string, tenantId: string, customerOrderId: string, dto: DeliveryLocationDto, source: "CUSTOMER_WEB" | "TELEGRAM") {
  const result = await prisma.$transaction(async tx => {
    const scope: Prisma.CustomerOrderWhereInput = { id: customerOrderId, customerId, type: "DELIVERY", customer: { tenantId }, branch: { tenantId }, order: { tenantId, type: "DELIVERY" } };
    const found = await tx.customerOrder.findFirst({ where: scope, select: { orderId: true } });
    if (!found) throw new NotFoundException("Buyurtma topilmadi.");
    await tx.$executeRaw`SELECT id FROM "orders" WHERE id = ${found.orderId} FOR UPDATE`;
    const row = await tx.customerOrder.findFirst({ where: scope, select: { deliveryLocation: true, order: { select: { id: true, status: true, branchId: true, orderState: true, version: true } } } });
    if (!row) throw new NotFoundException("Buyurtma topilmadi.");
    if (row.order.orderState === "COMPLETED" || row.order.orderState === "CANCELLED" || ![OrderStatus.NEW, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.READY, OrderStatus.SERVED].some(status => status === row.order.status))
      throw new BadRequestException("Yakunlangan buyurtma manzilini o‘zgartirib bo‘lmaydi.");
    const { location, anchor } = validateAddressMove(row.deliveryLocation, dto);
    const address = deliveryAddressText(location);
    // Preserve confirmed pricing and persist the original coordinate against repeated moves.
    const current = coordinateFromJson(row.deliveryLocation);
    if (current?.latitude === location.latitude && current.longitude === location.longitude &&
        row.deliveryLocation && typeof row.deliveryLocation === "object" &&
        !Array.isArray(row.deliveryLocation) && Object.entries(location).every(([key, value]) => (row.deliveryLocation as Record<string, unknown>)[key] === value)) return { address, deliveryLocation: { ...location, originalPoint: anchor } };
    await tx.customerOrder.update({ where: { id: customerOrderId }, data: { deliveryAddress: address, deliveryLocation: { ...location, originalPoint: anchor } } });
    const updated = await tx.order.update({ where: { id: row.order.id }, data: { deliveryAddress: address, deliveryLocation: location, version: { increment: 1 } } });
    await recordOrderEvent(tx, { orderId: row.order.id, branchId: row.order.branchId, aggregateVersion: updated.version, eventType: ORDER_EVENTS.DELIVERY_ADDRESS_UPDATED, actorType: "CUSTOMER", actorId: customerId, source, previousState: row.order.orderState, newState: row.order.orderState, reasonCode: "CUSTOMER_ADDRESS_UPDATED", payload: { addressUpdated: true } });
    return { address, deliveryLocation: { ...location, originalPoint: anchor } };
  });
  discardCustomerRoadEstimate(customerOrderId);
  return result;
}
