import { MAX_POS_DELIVERY_FEE, POS_DELIVERY_FEE_LIMIT_MESSAGE } from "./pos-delivery-limit";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { OrderSource, OrderStatus, OrderType, PaymentStatus, Prisma } from "@prisma/client";

export function correctedOrderAmounts(
  order: { source: OrderSource; type: OrderType; subtotal: Prisma.Decimal; discountTotal: Prisma.Decimal; serviceFeeTotal: Prisma.Decimal; deliveryFeeTotal: Prisma.Decimal },
  requested: number,
) {
  if (order.source !== OrderSource.POS) throw new BadRequestException("Faqat kassada yaratilgan buyurtmani shu usulda tuzatish mumkin.");
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 999_999_999) throw new BadRequestException("Jami summa noto‘g‘ri.");
  const total = new Prisma.Decimal(requested);
  const base = order.subtotal.add(order.serviceFeeTotal);
  // Keep product prices and quantities unchanged.
  if (order.type === OrderType.DELIVERY) {
    const deliveryFeeTotal = total.sub(base).add(order.discountTotal);
    if (deliveryFeeTotal.isNegative()) throw new BadRequestException("Jami mahsulotlar va xizmat summasidan kam bo‘lmasligi kerak.");
    if (deliveryFeeTotal.greaterThan(MAX_POS_DELIVERY_FEE)) throw new BadRequestException(POS_DELIVERY_FEE_LIMIT_MESSAGE);
    return { total, deliveryFeeTotal, discountTotal: order.discountTotal };
  }
  const discountTotal = base.add(order.deliveryFeeTotal).sub(total);
  if (discountTotal.isNegative() || discountTotal.greaterThan(order.subtotal)) throw new BadRequestException("Jami summa mavjud mahsulotlar narxi doirasida bo‘lishi kerak.");
  return { total, discountTotal, deliveryFeeTotal: order.deliveryFeeTotal };
}

export function correctedCashStatus(actualCash: number, total: Prisma.Decimal, status: OrderStatus) {
  if (!Number.isSafeInteger(actualCash) || actualCash < 0 || total.lessThan(actualCash)) {
    throw new BadRequestException("Haqiqiy naqd tushum jami summadan oshmasligi kerak.");
  }
  if (status === OrderStatus.CANCELLED && actualCash > 0) {
    throw new BadRequestException("Bekor qilingan buyurtmada haqiqiy to‘lov oldin qaytarilishi kerak.");
  }
  return new Prisma.Decimal(actualCash).greaterThanOrEqualTo(total) && actualCash > 0 ? PaymentStatus.PAID : PaymentStatus.PENDING;
}

export async function lockCorrectionShifts(tx: Prisma.TransactionClient, branchId: string, ids: Array<string | null | undefined>) {
  for (const id of [...new Set(ids.filter((id): id is string => Boolean(id)))].sort()) {
    await tx.$queryRawUnsafe('SELECT id FROM "shifts" WHERE id = $1 FOR UPDATE', id);
    const shift = await tx.shift.findUnique({ where: { id }, select: { status: true, branchId: true } });
    if (!shift || shift.branchId !== branchId || shift.status !== "OPEN") {
      throw new ConflictException("Smena yopilgan yoki topilmadi. Hisobni o‘zgartirish mumkin emas.");
    }
  }
}
