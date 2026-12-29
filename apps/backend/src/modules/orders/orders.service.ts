import { adminArchiveEligibility, isAdminArchiveEligible } from "./order-admin-archive";
import { withBranchCommerceWrite, withCommerceConflictRetry } from "./commerce-write-admission";
import { normalizeCustomerPhone } from "../customers/customer-phone";
import { syncKitchenTickets } from "../kitchen/kitchen-status-sync";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import {
  OrderItemStatus,
  OrderSource,
  OrderState,
  OrderStatus,
  OrderType,
  PaymentStatus,
  Prisma,
  CashTransactionType,
  RevenueRecordSource,
  StockMovementType,
} from "@prisma/client";
import { createHash } from "node:crypto";
import {
  resolveBranchScope,
  resolveRequiredBranchScope,
} from "../../common/auth/access-scope";
import { assertPermission, hasPermission } from "../../common/auth/authorization";
import type { OrderAccountingCorrectionDto } from "./dto/order-accounting-correction.dto";
import { correctedOrderAmounts, correctedCashStatus, lockCorrectionShifts } from "./order-accounting-correction";
import type { OrderArchiveDto } from "./dto/order-archive.dto";
import type { TenantFeatureCode } from "../../common/tenant/tenant-feature-catalog";
import { PERMISSIONS } from "../../common/auth/permissions";
import {
  assertBranchBelongsToActor,
  resolveRestaurantTenantId,
} from "../../common/auth/tenant-scope";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import {
  buildIdempotencyScope,
  hashCanonicalJson,
  normalizeIdempotencyKey,
} from "../../common/idempotency/idempotency-key";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { isCashierPaymentMethodCode } from "../settings/setting-rules";
import { buildOrderListWhere } from "./orders-list-filters";
import { tenantVisibleProductWhere } from "../customers/customer-catalog-visibility";
import { InventoryService } from "../inventory/inventory.service";
import {
  restoreUnstartedOrderItemStock,
  restoreUnstartedOrderStock,
} from "./order-stock-cancellation";
import { KitchenService } from "../kitchen/kitchen.service";
import { releaseTableIfNoActiveOrders } from "../tables/table-order-state";
import type { CreateOrderDto } from "./dto/create-order.dto";
import type { ListOrdersDto } from "./dto/list-orders.dto";
import type { AddOrderItemDto, UpdateOrderItemDto } from "./dto/order-item.dto";
import type {
  BulkUpdateOrderStatusDto,
  UpdateOrderStatusDto,
} from "./dto/order-status.dto";
import type { CreatePosCheckoutDto } from "./dto/pos-checkout.dto";
import {
  ensureCancellationReceipt,
  ensureKitchenReceipt,
  ensureCustomerAcceptanceReceipt,
  ensureOrderReceipt,
  ensureUnpaidPosOrderSlip,
} from "../receipts/receipt-writer";
import {
  allocateDisplayOrderNumber,
  parseDisplayOrderDate,
} from "./order-display-number";
import {
  assertOrderCanChange,
  assertPosCheckoutQuantities,
  assertPosCheckoutType,
  assertPosPriceOverrides,
  calculateItemTotal,
  createOrderNumber,
  createPosCheckoutRequestHash,
  createPosIdempotencyKey,
  isUniqueConstraintError,
  normalizePosCheckoutTenders,
  orderInclude,
  pendingStockDeductionWhere,
  requireEmployee,
  resolveEmployeeId,
  summarizePosPayment,
  toStoredStatus,
  unavailableProductWhere,
  withUniqueConstraintRetry,
  type ModifierSnapshot,
} from "./order-rules";
import {
  assertEmployeeInBranch,
  assertOpenCashierShift,
  assertTableInBranch,
  createModifierSnapshot,
  recalculateOrderTotals,
} from "./order-guards";
import {
  resolveBranchPaymentMethod,
  resolveEffectiveBranchPaymentMethods,
} from "../payments/payment-method-resolution";
import {
  ORDER_EVENTS,
  orderStateForLegacyStatus,
  recordOrderEvent,
  eventForLegacyStatus,
  type OrderEventName,
} from "./order-events";
import { TelegramOrderNotificationService } from "../telegram/telegram-order-notification.service";
import {
  planCashRefunds,
  recordCashRefund,
  sumNetCollectedPayments,
  type RefundablePayment,
} from "../payments/refund-ledger";

type TransactionClient = Prisma.TransactionClient;
type ConfirmOrderForPreparationOptions = {
  orderId: string;
  userId?: string | null | undefined;
  employeeId?: string | null | undefined;
  reason?: string | null | undefined;
  correlationId?: string | undefined;
  idempotencyKey?: string | null | undefined;
  source?: "POS" | "CUSTOMER_WEB" | "TELEGRAM" | "API" | "SYSTEM" | undefined;
  reasonCode?: string | null | undefined;
  startImmediately?: boolean;
};

export type OrderMutationContext = {
  expectedVersion?: number | undefined;
  shiftId?: string | undefined;
  correlationId?: string | undefined;
  idempotencyKey?: string | undefined;
  eventType?: OrderEventName | undefined;
  reasonCode?: string | undefined;
  source?: "POS" | "CUSTOMER_WEB" | "TELEGRAM" | "API" | "SYSTEM" | undefined;
};

type PosCheckoutOperation = {
  id: string;
  orderId: string;
  requestHash: string;
  status: string;
};

async function assertTenantFeatureEnabled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  code: TenantFeatureCode,
): Promise<void> {
  const feature = await tx.tenantFeature.findUnique({
    where: { tenantId_code: { tenantId, code } },
    select: { isEnabled: true },
  });
  if (!feature?.isEnabled) {
    throw new ForbiddenException("Bu restoran uchun tanlangan buyurtma turi o‘chirilgan.");
  }
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
    private readonly kitchenService: KitchenService,
    @Optional()
    private readonly telegramOrderNotificationService?: TelegramOrderNotificationService,
    @Optional() private readonly idempotency?: IdempotencyService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  private async enabledCashierPaymentMethods(
    tenantId: string,
    client?: Prisma.TransactionClient,
  ) {
    return new Set(
      this.settings
        ? await this.settings.getCsv(
            "cashier_payment_methods",
            tenantId,
            client,
          )
        : ["CASH"],
    );
  }

  async listPosCatalog(user: AuthenticatedUser, deviceHardwareId?: string) {
    const branchId = resolveRequiredBranchScope(user);

    const tenantId = await assertBranchBelongsToActor(this.prisma, user, branchId);

    const categories = await this.prisma.category.findMany({
      where: {
        tenantId,
        isActive: true,
        OR: [{ branchId }, { branchId: null }],
        products: {
          some: {
            tenantId,
            AND: [tenantVisibleProductWhere()],
            isAvailable: true,
            OR: [{ branchId }, { branchId: null }],
            ...unavailableProductWhere(branchId),
          },
        },
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        imageUrl: true,
        sortOrder: true,
        miniCategories: {
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true, icon: true },
        },
      },
    });

    const products = await this.prisma.product.findMany({
      where: {
        tenantId,
        category: { tenantId, isActive: true, OR: [{ branchId }, { branchId: null }] },
        AND: [tenantVisibleProductWhere()],
        isAvailable: true,
        OR: [{ branchId }, { branchId: null }],
        ...unavailableProductWhere(branchId),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        categoryId: true,
        miniCategoryId: true,
        code: true,
        name: true,
        description: true,
        imageUrl: true,
        preparationTime: true,
        sellingPrice: true,
        isCombo: true,
        category: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        variants: {
          where: { isAvailable: true },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            code: true,
            name: true,
            sellingPrice: true,
            isDefault: true,
            sortOrder: true,
          },
        },
        modifiers: {
          where: { modifier: { isActive: true } },
          orderBy: { sortOrder: "asc" },
          select: {
            isRequired: true,
            minSelect: true,
            maxSelect: true,
            sortOrder: true,
            modifier: {
              select: {
                id: true,
                code: true,
                name: true,
                imageUrl: true,
                price: true,
                sortOrder: true,
              },
            },
          },
        },
        bundleItems: {
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            componentCode: true,
            componentName: true,
            quantity: true,
            unitLabel: true,
            sortOrder: true,
          },
        },
      },
    });

    /*
     * To'lov usullari FILIAL SOZLAMASIDAN olinadi.
     *
     * Ilgari bu yerda `[{ code: "CASH" }]` qattiq yozilgan edi va kassa
     * ekrani shuning uchun faqat naqdni bilardi — karta bilan keladigan
     * mijozga xizmat ko'rsatib bo'lmasdi. Filialga xos usul umumiysidan
     * ustun. Natijalar kod bo'yicha aniq birlashtirilib, DB NULL tartibiga
     * tayanilmaydi.
     */
    const device = deviceHardwareId?.trim()
      ? await this.prisma.device.findFirst({
          where: {
            hardwareId: deviceHardwareId.trim(),
            branchId,
            isActive: true,
            enrolledAt: { not: null },
            branch: { tenantId },
          },
          select: { id: true },
        })
      : null;
    const orderDisplayNumberStart = this.settings
      ? await this.settings.getInt("order_display_number_start", tenantId)
      : 101;
    const enabledPaymentMethods =
      await this.enabledCashierPaymentMethods(tenantId);
    const branchPaymentMethods = await this.prisma.paymentMethod.findMany({
      where: { OR: [{ branchId }, { branchId: null }] },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        branchId: true,
        code: true,
        name: true,
        sortOrder: true,
        isActive: true,
      },
    });
    const paymentMethods = resolveEffectiveBranchPaymentMethods(
      branchPaymentMethods,
      branchId,
    )
      .filter((method) => {
        const code = method.code.trim().toUpperCase();
        if (
          !method.isActive ||
          !isCashierPaymentMethodCode(code) ||
          !enabledPaymentMethods.has(code)
        ) {
          return false;
        }
        return true;
      })
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .map((method) => ({
        code: method.code.trim().toUpperCase(),
        name: method.name,
        active: true,
      }));

    /*
     * Zal buyurtmasi uchun stollar. Faqat faol stollar, zal bo'yicha
     * guruhlash uchun `hall` bilan.
     */
    const tables = await this.prisma.restaurantTable.findMany({
      where: { branchId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        number: true,
        capacity: true,
        status: true,
        hall: { select: { id: true, name: true } },
      },
    });

    return {
      branchId,
      orderDisplayNumberStart,
      offlineDisplayNumberSuffix: device ? `D${device.id.toUpperCase()}` : null,
      categories,
      products,
      paymentMethods,
      tables,
      deliveryFee: await this.posDeliveryFee(this.prisma, tenantId, branchId),
    };
  }

  private async posDeliveryFee(tx: TransactionClient, tenantId: string, branchId: string) {
    if (!this.settings) return null;
    const [feature, branch] = await Promise.all([
      tx.tenantFeature.findUnique({
        where: { tenantId_code: { tenantId, code: "DELIVERY" } },
        select: { isEnabled: true },
      }),
      tx.branch.findFirst({
        where: { id: branchId, tenantId, isActive: true, deliveryEnabled: true },
        select: { id: true },
      }),
    ]);
    return feature?.isEnabled && branch
      ? await this.settings.getInt("customer_delivery_fee", tenantId, tx)
      : null;
  }

  async createPosCheckout(
    dto: CreatePosCheckoutDto,
    user: AuthenticatedUser,
    correlationId?: string,
    deviceHardwareId?: string,
  ) {
    const hasOverrides = assertPosPriceOverrides(dto, user);
    const branchId = resolveRequiredBranchScope(user);
    const employeeId = requireEmployee(user);
    const idempotencyKey = createPosIdempotencyKey(dto.idempotencyKey);
    let kitchenTicket: Awaited<
      ReturnType<KitchenService["createTicketForOrder"]>
    > | null = null;

    assertPosCheckoutQuantities(dto);
    const orderType = assertPosCheckoutType(dto);
    const requestHash = createPosCheckoutRequestHash(dto, branchId, employeeId);
    const delivery = orderType === OrderType.DELIVERY ? dto.delivery! : null;
    const requestedTenders = normalizePosCheckoutTenders(dto);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      kitchenTicket = null;
      let createdCheckout = false;

      try {
        const attemptTransaction = () => this.prisma.$transaction(
          async (tx) => {
            kitchenTicket = null;
            createdCheckout = false;
            const tenantId = await assertBranchBelongsToActor(
              tx,
              user,
              branchId,
            );
            await assertEmployeeInBranch(tx, employeeId, branchId);
            const existingOperation = await tx.paymentOperation.findUnique({
              where: { idempotencyKey },
            });

            if (existingOperation) {
              return this.resolveExistingPosCheckout(
                tx,
                existingOperation,
                requestHash,
              );
            }

            let deliveryFee = 0;
            if (orderType === OrderType.DINE_IN) {
              await assertTenantFeatureEnabled(tx, tenantId, "TABLE_SERVICE");
            } else if (delivery) {
              const tariff = await this.posDeliveryFee(tx, tenantId, branchId);
              if (tariff === null) throw new ForbiddenException("Filialda yetkazib berish o‘chirilgan.");
              if (delivery.manualFee === undefined && tariff !== delivery.expectedFee) {
                throw new ConflictException("Yetkazish tarifi o‘zgardi. Menyuni yangilang.");
              }
              deliveryFee = delivery.manualFee ?? tariff;
              if (dto.payLater) {
                const methods = await this.enabledCashierPaymentMethods(tenantId, tx);
                const configured = resolveEffectiveBranchPaymentMethods(
                  await tx.paymentMethod.findMany({ where: { OR: [{ branchId }, { branchId: null }] } }),
                  branchId,
                );
                if (!configured.some(({ code, isActive }) => isActive &&
                    (code === "CASH" || code === "CARD") && methods.has(code))) {
                  throw new BadRequestException("Yetkazilganda to‘lov olish uchun Naqd yoki Karta yoqilishi kerak.");
                }
              }
            }

            const offlineDisplayDate = dto.offlineDisplayOrderDate
              ? parseDisplayOrderDate(dto.offlineDisplayOrderDate.trim())
              : null;
            const offlineDisplayNumber = dto.offlineDisplayOrderNumber?.trim();
            const hasOfflineDisplaySequence =
              dto.offlineDisplayOrderSequence !== undefined;
            if (hasOfflineDisplaySequence || offlineDisplayNumber || dto.offlineDisplayOrderDate !== undefined) {
              const offlineSequence = dto.offlineDisplayOrderSequence;
              if (
                !Number.isInteger(offlineSequence) ||
                offlineSequence! < 1 ||
                !offlineDisplayNumber ||
                !offlineDisplayDate ||
                !deviceHardwareId?.trim()
              ) {
                throw new BadRequestException(
                  "Oflayn chek raqami uchun sana va ro'yxatdan o'tgan terminal kerak.",
                );
              }
              const device = await tx.device.findFirst({
                where: {
                  hardwareId: deviceHardwareId.trim(),
                  branchId,
                  isActive: true,
                  enrolledAt: { not: null },
                  branch: { tenantId },
                },
                select: { id: true },
              });
              const expectedOfflineDisplayNumber = device
                ? `${offlineSequence}-D${device.id.toUpperCase()}`
                : null;
              if (offlineDisplayNumber !== expectedOfflineDisplayNumber) {
                throw new BadRequestException(
                  "Oflayn chek raqami ushbu filialning ro'yxatdan o'tgan terminaliga mos emas.",
                );
              }
            }
            if (!dto.payLater) {
              const enabledPaymentMethods =
                await this.enabledCashierPaymentMethods(tenantId, tx);
              const methodCodes = requestedTenders?.map(
                (tender) => tender.paymentMethodCode,
              ) ?? ["CASH"];
              for (const code of methodCodes) {
                if (
                  !enabledPaymentMethods.has(code) ||
                  !isCashierPaymentMethodCode(code)
                ) {
                  throw new BadRequestException(
                    `To'lov usuli "${code}" tizim sozlamalarida o'chirilgan`,
                  );
                }
              }
            }

            const openShift = await assertOpenCashierShift(
              tx,
              branchId,
              employeeId,
            );
            if (dto.tableId) {
              await assertTableInBranch(tx, dto.tableId, branchId);
            }

            const orderDisplayNumberStart = this.settings
              ? await this.settings.getInt(
                  "order_display_number_start",
                  tenantId,
                )
              : 101;
            const displayOrder = await allocateDisplayOrderNumber(
              tx,
              tenantId,
              OrderSource.POS,
              offlineDisplayDate ?? undefined,
              orderDisplayNumberStart,
            );
            const offlineSequence = dto.offlineDisplayOrderSequence;
            const offlineNumberToPersist =
              offlineDisplayNumber ??
              (Number.isInteger(offlineSequence)
                ? String(offlineSequence)
                : null);
            const offlineNumberAvailable = Number.isInteger(offlineSequence)
              ? offlineNumberToPersist !== null &&
                !(await tx.order.findFirst({
                  where: {
                    tenantId,
                    source: OrderSource.POS,
                    displayOrderDate: displayOrder.displayOrderDate,
                    displayOrderNumber: offlineNumberToPersist,
                  },
                  select: { id: true },
                }))
              : false;
            if (offlineDisplayNumber && !offlineNumberAvailable) {
              throw new ConflictException(
                "Oflayn chek raqami ushbu sana uchun oldin ishlatilgan.",
              );
            }
            const persistedDisplayOrder =
              offlineNumberAvailable
                ? {
                    ...displayOrder,
                    displayOrderNumber: offlineNumberToPersist!,
                  }
                : displayOrder;

            const order = await tx.order.create({
              data: {
                tenantId,
                branchId,
                orderNumber: createOrderNumber(),
                ...persistedDisplayOrder,
                shiftId: openShift.id,
                source: OrderSource.POS,
                type: orderType,
                tableId: dto.tableId ?? null,
                ...(delivery ? {
                  customerName: delivery.name?.trim() || null,
                  customerPhone: normalizeCustomerPhone(delivery.phone),
                  deliveryAddress: delivery.address.trim(),
                  deliveryFeeTotal: new Prisma.Decimal(deliveryFee),
                } : {}),
                status: OrderStatus.NEW,
                paymentStatus: PaymentStatus.PENDING,
                createdById: employeeId,
                acceptedById: employeeId,
                notes: dto.notes ?? null,
                kitchenComment: delivery
                  ? "POS yetkazib berish buyurtmasi"
                  : orderType === OrderType.DINE_IN
                    ? "POS zal buyurtmasi"
                    : "POS olib ketish buyurtmasi",
              },
            });

            if (delivery) {
              await tx.customerOrder.create({
                data: {
                  orderId: order.id,
                  branchId,
                  type: "DELIVERY",
                  deliveryAddress: delivery.address.trim(),
                  paymentMethod: dto.payLater ? null : requestedTenders?.[0]?.paymentMethodCode ?? "CASH",
                },
              });
            }
            const operation = await tx.paymentOperation.create({
              data: {
                orderId: order.id,
                idempotencyKey,
                requestHash,
                status: "PROCESSING",
                createdById: user.id,
                employeeId,
              },
            });

            await tx.orderStatusHistory.create({
              data: {
                orderId: order.id,
                toStatus: OrderStatus.NEW,
                changedByUserId: user.id,
                changedByEmployeeId: employeeId,
                reason: "POS order created",
              },
            });

            let checkoutSubtotal = new Prisma.Decimal(0);
            for (const item of dto.items) {
              const snapshot = await this.createItemSnapshot(
                tx,
                branchId,
                tenantId,
                item,
                {
                  requireCanonical: true,
                },
              );

              const unitPrice =
                item.unitPriceOverride === undefined
                  ? snapshot.unitPrice
                  : new Prisma.Decimal(item.unitPriceOverride);
              const totalPrice =
                item.unitPriceOverride === undefined
                  ? snapshot.totalPrice
                  : calculateItemTotal(unitPrice, snapshot.quantity, snapshot.modifiers);
              checkoutSubtotal = checkoutSubtotal.add(totalPrice);
              if (hasOverrides && checkoutSubtotal.greaterThan("9999999999.99")) {
                throw new BadRequestException(
                  "Buyurtma summasi ruxsat etilgan chegaradan oshdi.",
                );
              }
              const orderItem = await tx.orderItem.create({
                data: {
                  orderId: order.id,
                  productId: item.productId,
                  variantId: item.variantId ?? null,
                  createdById: employeeId,
                  productName: snapshot.productName,
                  variantName: snapshot.variantName ?? null,
                  quantity: snapshot.quantity,
                  unitPrice,
                  totalPrice,
                  modifierSnapshot: snapshot.modifiers,
                  notes: item.notes ?? null,
                },
              });
              if (
                item.unitPriceOverride !== undefined &&
                !unitPrice.equals(snapshot.unitPrice)
              ) {
                await tx.auditLog.create({
                  data: {
                    userId: user.id,
                    tenantId,
                    action: "POS_ITEM_PRICE_OVERRIDE",
                    entity: "OrderItem",
                    entityId: orderItem.id,
                    correlationId: correlationId ?? null,
                    metadata: {
                      orderId: order.id,
                      branchId,
                      employeeId,
                      productId: item.productId,
                      variantId: item.variantId ?? null,
                      catalogUnitPrice: snapshot.unitPrice.toString(),
                      appliedUnitPrice: unitPrice.toString(),
                    },
                  },
                });
              }
            }

            await recalculateOrderTotals(tx, order.id);
            const pricedOrder = await tx.order.findUnique({
              where: { id: order.id },
              select: { total: true },
            });

            if (!pricedOrder) {
              throw new NotFoundException("Order not found");
            }

            await recordOrderEvent(tx, {
              orderId: order.id,
              branchId,
              aggregateVersion: order.version,
              eventType: ORDER_EVENTS.PLACED,
              actorType: "STAFF",
              actorId: user.id,
              source: "POS",
              newState: OrderState.PLACED,
              payload: {
                legacyStatus: OrderStatus.NEW,
                type: orderType,
                itemCount: dto.items.length,
                total: pricedOrder.total.toString(),
              },
              reasonCode: "POS_ORDER_CREATED",
              correlationId,
              idempotencyKey,
            });

            /*
             * `payments` berilmagan bo'lsa — eski yo'l: butun summa naqd.
             * Bu shart eski kassa mijozi uchun saqlanadi.
             */
            if (!dto.payLater) {
              const tenders = requestedTenders ?? [
                {
                  paymentMethodCode: "CASH",
                  amount: pricedOrder.total,
                  transactionId: null,
                },
              ];
              const tenderTotal = tenders.reduce(
                (total, tender) => total.add(tender.amount),
                new Prisma.Decimal(0),
              );

              /*
               * Kassa buyurtmasi TO'LIQ to'lanadi: qoldiq bilan chiqmaydi.
               * Ortiqcha ham qabul qilinmaydi — 73 000 lik buyurtmaga
               * 100 000 daromad yozish hisobotni buzardi. Mijoz bergan
               * ortiqcha pul `cashReceived` da qoladi va qaytim sifatida
               * qaytariladi.
               */
              if (!tenderTotal.equals(pricedOrder.total)) {
                throw new BadRequestException(
                  "To'lov summasi buyurtma summasiga teng bo'lishi kerak",
                );
              }

              const cashTender = tenders.find(
                (tender) => tender.paymentMethodCode === "CASH",
              );
              /*
               * Naqd bo'lagi bo'lmasa `cashReceived` ma'nosiz — nolga
               * tushadi va qaytim ham nol bo'ladi.
               */
              const cashReceived = cashTender
                ? new Prisma.Decimal(dto.cashReceived ?? cashTender.amount)
                : new Prisma.Decimal(0);

              if (cashTender && cashReceived.lessThan(cashTender.amount)) {
                throw new BadRequestException(
                  "Qabul qilingan naqd pul naqd to'lov summasidan kam",
                );
              }

              for (const [index, tender] of tenders.entries()) {
                const method = await resolveBranchPaymentMethod(
                  tx,
                  branchId,
                  tender.paymentMethodCode,
                );

                const payment = await tx.payment.create({
                  data: {
                    orderId: order.id,
                    paymentMethodId: method.id,
                    paymentOperationId: operation.id,
                    operationTenderIndex: index,
                    acceptedById: employeeId,
                    ...(delivery ? { collectionRole: "CASHIER" as const } : {}),
                    createdById: user.id,
                    status: PaymentStatus.SUCCESS,
                    amount: tender.amount,
                    methodCode: method.code,
                    transactionId: tender.transactionId,
                    reference: `POS ${method.code} payment`,
                    paidAt: new Date(),
                  },
                });

                await tx.revenueRecord.create({
                  data: {
                    branchId,
                    orderId: order.id,
                    paymentId: payment.id,
                    shiftId: openShift.id,
                    employeeId,
                    source: RevenueRecordSource.ORDER,
                    amount: payment.amount,
                    description: `POS ${method.code} payment`,
                  },
                });

                /*
                 * KASSA YOZUVI FAQAT NAQDGA. Karta yoki Click pul kassa
                 * yashigiga tushmaydi, shuning uchun smena yopilishida
                 * sanaladigan naqdga ham qo'shilmasligi kerak. Daromad
                 * yozuvi (yuqorida) esa har usulga yoziladi.
                 */
                if (method.code === "CASH") {
                  await tx.cashTransaction.create({
                    data: {
                      branchId,
                      shiftId: openShift.id,
                      employeeId,
                      orderId: order.id,
                      paymentId: payment.id,
                      type: CashTransactionType.SALE,
                      amount: payment.amount,
                      reason: "POS cash sale",
                      createdById: user.id,
                    },
                  });
                }
              }

              await tx.order.update({
                where: { id: order.id },
                data: { paymentStatus: PaymentStatus.PAID },
              });

              /*
               * Kassa sotuvi ham CHEK yozuvini yaratadi.
               *
               * Ilgari bu qadam yo'q edi: chek faqat `PaymentsService`
               * ichida, o'z `private` metodida yaratilardi. Natijada POS
               * naqd sotuvining cheki hech qachon yozilmasdi va admin
               * paneldagi cheklar ro'yxatida kassa sotuvlari ko'rinmasdi.
               */
              await ensureOrderReceipt(tx, order.id);
            } else {
              await ensureUnpaidPosOrderSlip(tx, order.id);
            }

            const confirmed = await this.confirmOrderForPreparation(tx, {
              orderId: order.id,
              userId: user.id,
              employeeId,
              reason: "POS order accepted for kitchen",
              source: "POS",
              correlationId,
              idempotencyKey,
              reasonCode: "POS_CHECKOUT_ACCEPTED",
              startImmediately: true,
            });

            await tx.paymentOperation.update({
              where: { id: operation.id },
              data: { status: "COMPLETED", completedAt: new Date() },
            });

            kitchenTicket = confirmed.kitchenTicket;
            const createdOrder = await this.findOrderById(order.id, tx);
            createdCheckout = true;
            return createdOrder;
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 15000,
          },
        );
        const order = await withBranchCommerceWrite(branchId, () =>
          withCommerceConflictRetry(attemptTransaction),
        );

        if (createdCheckout) {
          this.kitchenService.emitOrderCreated(order);
          this.kitchenService.emitOrderConfirmed(order);

          if (kitchenTicket) {
            this.kitchenService.emitOrderSentToKitchen(kitchenTicket);
          }
          void this.notifyTelegramStaffGroupIfNeeded(order.id);
        }

        /*
         * To'lov xulosasi TRANZAKSIYADAN TASHQARIDA hisoblanadi, chunki
         * u takroriy so'rov yo'lida ham kerak: `requestHash` mos
         * tushgani uchun so'rov mazmuni aynan bir xil, demak xulosa ham
         * bir xil chiqadi. Aks holda idempotent javob to'lov ma'lumotini
         * yo'qotardi.
         */
        return {
          order,
          payment: summarizePosPayment(dto, order.total),
        };
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          const order = await this.resolveExistingPosCheckoutByKey(
            idempotencyKey,
            requestHash,
            user,
            branchId,
            employeeId,
          );

          if (order) {
            return {
              order,
              payment: summarizePosPayment(dto, order.total),
            };
          }

          if (attempt < 2) {
            continue;
          }
        }


        throw error;
      }
    }

    throw new BadRequestException("POS checkout could not be completed");
  }

  async createOrder(
    dto: CreateOrderDto,
    user: AuthenticatedUser,
    correlationId?: string,
  ) {
    const branchId = resolveRequiredBranchScope(user, dto.branchId);
    const employeeId = resolveEmployeeId(dto.employeeId, user);

    const order = await withUniqueConstraintRetry(() =>
      this.prisma.$transaction(async (tx) => {
        const tenantId = await assertBranchBelongsToActor(tx, user, branchId);
        await assertEmployeeInBranch(tx, employeeId, branchId);
        if (dto.type === OrderType.DINE_IN) {
          await assertTenantFeatureEnabled(tx, tenantId, "TABLE_SERVICE");
        } else if (dto.type === OrderType.DELIVERY) {
          await assertTenantFeatureEnabled(tx, tenantId, "DELIVERY");
        }
        const orderDisplayNumberStart = this.settings
          ? await this.settings.getInt("order_display_number_start", tenantId)
          : 101;

        if (dto.type === OrderType.DINE_IN && !dto.tableId) {
          throw new BadRequestException("Table is required for dine-in orders");
        }

        if (dto.tableId) {
          await assertTableInBranch(tx, dto.tableId, branchId);
        }

        const displayOrder = await allocateDisplayOrderNumber(
          tx,
          tenantId,
          OrderSource.POS,
          undefined,
          orderDisplayNumberStart,
        );
        const order = await tx.order.create({
          data: {
            tenantId,
            branchId,
            tableId: dto.tableId ?? null,
            orderNumber: createOrderNumber(),
            ...displayOrder,
            source: OrderSource.POS,
            type: dto.type,
            createdById: employeeId,
            waiterId: dto.type === OrderType.DINE_IN ? employeeId : null,
            customerName: dto.customerName ?? null,
            customerPhone: dto.customerPhone ?? null,
            deliveryAddress: dto.deliveryAddress ?? null,
            guestCount: dto.guestCount ?? null,
            notes: dto.notes ?? null,
            kitchenComment: dto.kitchenComment ?? null,
          },
        });

        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            toStatus: OrderStatus.NEW,
            changedByUserId: user.id,
            changedByEmployeeId: employeeId,
            reason: "Order created",
          },
        });

        await recordOrderEvent(tx, {
          orderId: order.id,
          branchId,
          aggregateVersion: order.version,
          eventType: ORDER_EVENTS.PLACED,
          actorType: "STAFF",
          actorId: user.id,
          source: "API",
          newState: OrderState.PLACED,
          payload: { legacyStatus: OrderStatus.NEW, type: dto.type },
          reasonCode: "ORDER_CREATED",
          correlationId,
        });

        return this.findOrderById(order.id, tx);
      }),
    );

    this.kitchenService.emitOrderCreated(order);
    return order;
  }

  private async notifyTelegramStaffGroupIfNeeded(
    orderId: string,
  ): Promise<void> {
    if (!this.telegramOrderNotificationService) {
      return;
    }

    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { staffTelegramMessageId: true },
      });

      if (order?.staffTelegramMessageId) {
        return;
      }

      await this.telegramOrderNotificationService.notifyNewOrder(orderId);
    } catch (error) {
      this.logger.error(
        `Background Telegram notification failed for order ${orderId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async listOrders(query: ListOrdersDto, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const branchId = resolveBranchScope(user, query.branchId);
    if (query.branchId) {
      await assertBranchBelongsToActor(this.prisma, user, query.branchId);
    }
    if (query.adminArchive) assertPermission(user, PERMISSIONS.ADMIN_ACCESS);
    const where: Prisma.OrderWhereInput = {
      ...buildOrderListWhere(query, branchId),
      branch: { tenantId },
    };
    if (query.adminArchive) {
      const archiveFilter: Prisma.OrderWhereInput = query.adminArchive === "archived"
        ? { adminArchivedAt: { not: null }, ...adminArchiveEligibility }
        : { OR: [{ adminArchivedAt: null }, { NOT: adminArchiveEligibility }] };
      where.AND = [archiveFilter, ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [])];
    }

    return this.prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: query.offset,
      take: query.limit,
      include: orderInclude(),
    });
  }

  async setOrdersArchived(dto: OrderArchiveDto, user: AuthenticatedUser) {
    assertPermission(user, PERMISSIONS.ADMIN_ACCESS);
    assertPermission(user, PERMISSIONS.ORDER_VIEW);
    assertPermission(user, PERMISSIONS.ORDER_UPDATE);
    const ids = [...new Set(dto.orderIds)];
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const branchId = resolveBranchScope(user);
    const scoped: Prisma.OrderWhereInput = {
      id: { in: ids }, tenantId, branch: { tenantId },
      ...(branchId ? { branchId } : {}),
    };

    return this.prisma.$transaction(async (tx) => {
      const orders = await tx.order.findMany({
        where: scoped,
        select: { id: true, status: true, type: true, paymentStatus: true, adminArchivedAt: true, adminArchivedByShiftId: true, version: true },
      });
      if (orders.length !== ids.length) {
        throw new NotFoundException("Tanlangan buyurtmalarning biri topilmadi");
      }
      if (dto.expectedVersions !== undefined && (!dto.expectedVersions || orders.some(order => !Object.hasOwn(dto.expectedVersions!, order.id) || dto.expectedVersions![order.id] !== order.version))) {
        throw new ConflictException("Buyurtma o‘zgargan. Ro‘yxatni yangilang.");
      }
      if (dto.archived && orders.some((order) => !isAdminArchiveEligible(order))) {
        throw new ConflictException("Faqat yakunlangan, bekor qilingan yoki to‘liq to‘langan va mijozga topshirilgan zal/olib ketish buyurtmalarini arxivlash mumkin.");
      }
      if (!dto.archived && orders.some((order) => order.adminArchivedByShiftId)) {
        throw new ConflictException("Smena bilan arxivlangan buyurtmalarni tiklash uchun smenani arxivdan qaytaring.");
      }
      const changedIds = orders
        .filter(({ adminArchivedAt }) => Boolean(adminArchivedAt) !== dto.archived)
        .map(({ id }) => id);
      if (!changedIds.length) return { updatedCount: 0 };

      const result = await tx.order.updateMany({
        where: {
          ...scoped,
          id: { in: changedIds },
          ...(dto.expectedVersions ? { AND: [{ OR: changedIds.map(id=>({id,version:dto.expectedVersions![id]!})) }] } : {}),
          ...(dto.archived
            ? { ...adminArchiveEligibility, adminArchivedAt: null }
            : { adminArchivedAt: { not: null }, adminArchivedByShiftId: null }),
        },
        data: {
          adminArchivedAt: dto.archived ? new Date() : null,
          adminArchivedByUserId: dto.archived ? user.id : null,
        },
      });
      if (result.count !== changedIds.length) {
        throw new ConflictException("Buyurtma o‘zgargan. Ro‘yxatni yangilab, qayta urinib ko‘ring.");
      }
      return { updatedCount: result.count };
    });
  }

  async permanentlyDeleteOrders(
    ids: string[],
    user: AuthenticatedUser,
  ): Promise<never> {
    const uniqueIds = [
      ...new Set(
        (ids ?? []).filter((id) => typeof id === "string" && id.trim()),
      ),
    ];
    if (!uniqueIds.length)
      throw new BadRequestException("Kamida bitta buyurtma tanlanishi kerak");
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const branchId = resolveBranchScope(user);
    const orders = await this.prisma.order.findMany({
      where: {
        id: { in: uniqueIds },
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
      },
      select: { id: true },
    });
    if (orders.length !== uniqueIds.length)
      throw new NotFoundException("Tanlangan buyurtmalarning biri topilmadi");

    // Even a persisted NEW order already has a status history, timeline event,
    // and outbox publication. Keep that record and all dependent ledgers intact.
    // Retain a scoped response for older installed clients that still call DELETE.
    throw new ConflictException({
      code: "ORDER_HISTORY_PROTECTED",
      message: "Buyurtma tarixi saqlanadi. Holatiga mos bekor qilish yoki pul qaytarish amalidan foydalaning.",
    });
  }

  async getOrder(id: string, user: AuthenticatedUser, includeOperations = false) {
    const { order, tenantId } = await this.findScopedOrder(id, user, this.prisma);
    if (!includeOperations) return order;

    const features: TenantFeatureCode[] = [];
    if (hasPermission(user, PERMISSIONS.KITCHEN_VIEW)) features.push("KITCHEN_DISPLAY");
    if (order.type === OrderType.DELIVERY && hasPermission(user, PERMISSIONS.COURIER_MANAGE)) {
      features.push("DELIVERY");
    }
    const enabled = features.length
      ? new Set((await this.prisma.tenantFeature.findMany({
          where: { tenantId, code: { in: features }, isEnabled: true },
          select: { code: true },
        })).map(({ code }) => code))
      : new Set<TenantFeatureCode>();

    const [kitchenTickets, courier] = await Promise.all([
      enabled.has("KITCHEN_DISPLAY")
        ? this.prisma.kitchenTicket.findMany({
            where: { orderId: order.id },
            orderBy: { revisionNumber: "asc" },
            select: { id: true, ticketNumber: true, status: true },
          })
        : undefined,
      enabled.has("DELIVERY")
        ? order.servedById
          ? this.prisma.employee.findFirst({
              where: { id: order.servedById, branch: { tenantId, id: order.branchId } },
              select: { firstName: true, lastName: true },
            }).then((assignee) => assignee ?? undefined)
          : null
        : undefined,
    ]);

    return {
      ...order,
      operations: {
        ...(kitchenTickets !== undefined ? { kitchenTickets } : {}),
        ...(courier !== undefined ? { courier } : {}),
      },
    };
  }

  async getTimeline(id: string, user: AuthenticatedUser) {
    await this.findOrderByIdForActor(id, user, this.prisma);

    return this.prisma.orderEvent.findMany({
      where: { orderId: id },
      orderBy: [{ aggregateVersion: "asc" }, { createdAt: "asc" }],
    });
  }

  async addItem(
    orderId: string,
    dto: AddOrderItemDto,
    user: AuthenticatedUser,
    context?: OrderMutationContext,
  ) {
    const employeeId = requireEmployee(user);

    const mutation = await this.runOrderMutation(
      "item-add",
      orderId,
      dto,
      user,
      {
        ...context,
        expectedVersion: dto.expectedVersion ?? context?.expectedVersion,
      },
      (tx) =>
        (async () => {
          await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${orderId} FOR UPDATE`;
          const order = await tx.order.findUnique({ where: { id: orderId } });

          if (!order) {
            throw new NotFoundException("Order not found");
          }

          assertOrderCanChange(order.status);
          if (order.status !== OrderStatus.NEW) {
            throw new BadRequestException(
              "Oshxonaga yuborilgan buyurtmaga yangi mahsulot qo'shib bo'lmaydi.",
            );
          }
          await assertEmployeeInBranch(tx, employeeId, order.branchId);

          if (
            dto.expectedVersion !== undefined &&
            order.version !== dto.expectedVersion
          ) {
            throw new ConflictException({
              error: "ORDER_VERSION_CONFLICT",
              message: "Buyurtma boshqa qurilmada yangilangan",
              details: { currentVersion: order.version },
            });
          }

          const snapshot = await this.createItemSnapshot(
            tx,
            order.branchId,
            order.tenantId,
            dto,
          );

          const item = await tx.orderItem.create({
            data: {
              orderId,
              productId: dto.productId,
              variantId: dto.variantId ?? null,
              createdById: employeeId,
              productName: snapshot.productName,
              variantName: snapshot.variantName ?? null,
              quantity: snapshot.quantity,
              unitPrice: snapshot.unitPrice,
              totalPrice: snapshot.totalPrice,
              modifierSnapshot: snapshot.modifiers,
              notes: dto.notes ?? null,
            },
          });

          await recalculateOrderTotals(tx, orderId);
          const updatedOrder = await tx.order.update({
            where: { id: orderId },
            data: { version: { increment: 1 } },
            select: { version: true, orderState: true },
          });
          await recordOrderEvent(tx, {
            orderId,
            branchId: order.branchId,
            aggregateVersion: updatedOrder.version,
            eventType: ORDER_EVENTS.ITEM_ADDED,
            actorType: "STAFF",
            actorId: user.id,
            source: context?.source ?? "API",
            previousState: updatedOrder.orderState,
            newState: updatedOrder.orderState,
            payload: {
              itemId: item.id,
              productId: dto.productId,
              quantity: dto.quantity,
            },
            reasonCode: "ORDER_ITEM_ADDED",
            correlationId: context?.correlationId,
            idempotencyKey: context?.idempotencyKey,
          });
          return this.findOrderById(orderId, tx);
        })(),
      () => this.findOrderByIdForActor(orderId, user, this.prisma),
    );
    return mutation.result;
  }

  async updateItem(
    orderId: string,
    itemId: string,
    dto: UpdateOrderItemDto,
    user: AuthenticatedUser,
    context?: OrderMutationContext,
  ) {
    if (
      dto.status === OrderItemStatus.CANCELLED &&
      (context?.eventType !== ORDER_EVENTS.ITEM_CANCELLED ||
        context.expectedVersion === undefined ||
        !context.idempotencyKey ||
        !context.correlationId)
    ) {
      throw new BadRequestException(
        "Mahsulotni bekor qilish uchun maxsus action endpointidan foydalaning",
      );
    }
    const employeeId = requireEmployee(user);
    const mutationContext = {
      ...context,
      expectedVersion: dto.expectedVersion ?? context?.expectedVersion,
      eventType: context?.eventType ?? ORDER_EVENTS.ITEM_UPDATED,
    };

    const mutation = await this.runOrderMutation(
      "item-update",
      orderId,
      { itemId, dto },
      user,
      mutationContext,
      async (tx) => {
        const isCancelling = dto.status === OrderItemStatus.CANCELLED;
        const canCorrectIssuedReceipt =
          user.roles.includes("ADMIN") || user.roles.includes("SUPER_ADMIN");
        const lockInfo = await tx.order.findUnique({
          where: { id: orderId },
          select: { id: true, shiftId: true },
        });
        if (!lockInfo) throw new NotFoundException("Order not found");

        await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${orderId} FOR UPDATE`;
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            payments: {
              include: {
                method: true,
                refunds: { select: { amount: true } },
              },
              orderBy: { createdAt: "asc" },
            },
            receipts: {
              where: { documentType: "RECEIPT" },
              select: { id: true },
              take: 1,
            },
          },
        });

        if (!order) {
          throw new NotFoundException("Order not found");
        }

        // Inspect financial history while the order is locked. Kitchen tickets
        // alone are not sales receipts and must not prevent draft corrections.
        const isSettledPayment = (status: PaymentStatus) =>
          status === PaymentStatus.SUCCESS ||
          status === PaymentStatus.PAID ||
          status === PaymentStatus.PARTIALLY_REFUNDED ||
          status === PaymentStatus.REFUNDED;
        const hasIssuedReceiptOrPayment =
          Boolean(order.receipts?.length) ||
          isSettledPayment(order.paymentStatus) ||
          order.payments.some((payment) => isSettledPayment(payment.status));
        if (isCancelling && hasIssuedReceiptOrPayment) {
          await assertBranchBelongsToActor(tx, user, order.branchId);
          if (!canCorrectIssuedReceipt) {
            throw new ForbiddenException(
              "Urilgan chekdan mahsulotni faqat administrator bekor qilishi mumkin.",
            );
          }
        }

        if (order.shiftId !== lockInfo.shiftId) {
          throw new ConflictException(
            "Buyurtma smenasi o'zgargan. Tarixni yangilang.",
          );
        }
        if (isCancelling) {
          if (order.status === OrderStatus.CANCELLED) {
            throw new BadRequestException(
              "Bekor qilingan buyurtma o'zgartirilmaydi",
            );
          }
          const cancellationShiftId = order.shiftId ?? context?.shiftId;
          if (
            order.shiftId &&
            context?.shiftId &&
            context.shiftId !== order.shiftId
          ) {
            throw new BadRequestException(
              "Tanlangan smena buyurtma tushgan smenaga mos emas.",
            );
          }
          if (cancellationShiftId) {
            const shiftLock = await tx.shift.updateMany({
              where: {
                id: cancellationShiftId,
                branchId: order.branchId,
                status: "OPEN",
              },
              data: { updatedAt: new Date() },
            });
            if (shiftLock.count !== 1) {
              throw new BadRequestException(
                "Buyurtma smenasi yopilgan. Tarixdagi buyurtmani o'zgartirib bo'lmaydi.",
              );
            }
            const shift = await tx.shift.findUnique({
              where: { id: cancellationShiftId },
              select: {
                id: true,
                branchId: true,
                employeeId: true,
                status: true,
              },
            });
            if (
              !shift ||
              shift.branchId !== order.branchId ||
              shift.status !== "OPEN"
            ) {
              throw new BadRequestException(
                "Buyurtma smenasi yopilgan. Tarixdagi buyurtmani o'zgartirib bo'lmaydi.",
              );
            }
            if (
              shift.employeeId !== employeeId &&
              !hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
            ) {
              throw new BadRequestException(
                "Faqat shu smena yoki filialni boshqarishga ruxsatli xodim buyurtmani o'zgartirishi mumkin.",
              );
            }
          } else if (order.status === OrderStatus.COMPLETED) {
            throw new BadRequestException(
              "Yakunlangan buyurtma ochiq smenaga biriktirilmagan.",
            );
          }
        } else {
          assertOrderCanChange(order.status);
        }
        await assertEmployeeInBranch(tx, employeeId, order.branchId);

        const successfulPayments = order.payments.filter(
          (payment) =>
            payment.status === PaymentStatus.SUCCESS ||
            payment.status === PaymentStatus.PAID ||
            payment.status === PaymentStatus.PARTIALLY_REFUNDED,
        );
        if (
          !isCancelling &&
          hasIssuedReceiptOrPayment &&
          (dto.quantity !== undefined || dto.modifiers !== undefined)
        ) {
          throw new BadRequestException(
            "To'langan buyurtmada mahsulot miqdori yoki tarkibini o'zgartirib bo'lmaydi. Bekor qilish amalidan foydalaning.",
          );
        }

        if (
          mutationContext.expectedVersion !== undefined &&
          order.version !== mutationContext.expectedVersion
        ) {
          const completedReplay =
            mutationContext.idempotencyKey && mutationContext.eventType
              ? await tx.orderEvent.findFirst({
                  where: {
                    orderId,
                    eventType: mutationContext.eventType,
                    idempotencyKey: mutationContext.idempotencyKey,
                  },
                  select: { id: true },
                })
              : null;
          if (completedReplay) {
            return this.findOrderById(orderId, tx);
          }
          throw new ConflictException({
            message: "Buyurtma boshqa qurilmada yangilangan",
            code: "ORDER_VERSION_CONFLICT",
            details: { currentVersion: order.version },
          });
        }

        const item = await tx.orderItem.findFirst({
          where: { id: itemId, orderId },
        });

        if (!item) {
          throw new NotFoundException("Order item not found");
        }

        if (item.status === OrderItemStatus.CANCELLED) {
          throw new BadRequestException(
            "Buyurtma mahsuloti allaqachon bekor qilingan",
          );
        }
        if (dto.status && dto.status !== OrderItemStatus.CANCELLED) {
          throw new BadRequestException(
            "Bekor qilingan mahsulot qayta faollashtirilmaydi",
          );
        }
        if (
          !isCancelling &&
          order.status !== OrderStatus.NEW &&
          (dto.quantity !== undefined ||
            dto.modifiers !== undefined ||
            dto.notes !== undefined)
        ) {
          throw new BadRequestException(
            "Oshxonaga yuborilgan mahsulotni o'zgartirib bo'lmaydi. Bekor qilish amalidan foydalaning.",
          );
        }

        const quantity = dto.quantity
          ? new Prisma.Decimal(dto.quantity)
          : item.quantity;
        const modifierSnapshot =
          dto.modifiers && item.productId
            ? await createModifierSnapshot(tx, item.productId, dto.modifiers)
            : (item.modifierSnapshot as ModifierSnapshot[] | null);
        const totalPrice = calculateItemTotal(
          item.unitPrice,
          quantity,
          modifierSnapshot ?? [],
        );
        let refundAmount = new Prisma.Decimal(0);
        let netPaid = successfulPayments.reduce((total, payment) => {
          const refunded = payment.refunds.reduce(
            (sum, refund) => sum.add(refund.amount),
            new Prisma.Decimal(0),
          );
          return total.add(payment.amount).sub(refunded);
        }, new Prisma.Decimal(0));
        const totalAfterCancellation = isCancelling
          ? Prisma.Decimal.max(order.total.sub(item.totalPrice), 0)
          : order.total;

        if (isCancelling) {
          refundAmount = Prisma.Decimal.max(
            netPaid.sub(totalAfterCancellation),
            0,
          );
          if (refundAmount.greaterThan(0)) {
            const refundShiftId = order.shiftId ?? context?.shiftId;
            if (!refundShiftId) {
              throw new BadRequestException(
                "Pul qaytarish uchun ochiq kassa smenasini tanlang.",
              );
            }
            if (!hasPermission(user, PERMISSIONS.PAYMENT_REFUND)) {
              throw new BadRequestException("Pul qaytarish uchun ruxsat yo'q.");
            }
            for (const payment of successfulPayments) {
              await tx.$queryRaw`SELECT id FROM "payments" WHERE id = ${payment.id} FOR UPDATE`;
            }
            const lockedPayments = await tx.payment.findMany({
              where: {
                orderId,
                id: { in: successfulPayments.map((payment) => payment.id) },
              },
              include: { method: true, refunds: { select: { amount: true } } },
              orderBy: { createdAt: "asc" },
            });
            const allocations = planCashRefunds(
              lockedPayments as RefundablePayment[],
              refundAmount,
            );
            if (!order.shiftId || order.type === OrderType.DELIVERY) {
              const cashSales = await tx.cashTransaction.findMany({
                where: {
                  branchId: order.branchId,
                  shiftId: refundShiftId,
                  orderId,
                  paymentId: {
                    in: allocations.map(({ payment }) => payment.id),
                  },
                  type: CashTransactionType.SALE,
                },
                select: { paymentId: true },
              });
              const cashSalePaymentIds = new Set(
                cashSales.map((transaction) => transaction.paymentId),
              );
              if (
                allocations.some(
                  ({ payment }) => !cashSalePaymentIds.has(payment.id),
                )
              ) {
                throw new BadRequestException(
                  "Buyurtmaning naqd to'lovi tanlangan smenada kassaga kiritilmagan.",
                );
              }
            }
            const reason =
              dto.cancellationReason?.trim() || "Mahsulot bekor qilindi";
            for (const [index, allocation] of allocations.entries()) {
              const refundKey = `item:${createHash("sha256")
                .update(
                  `${context?.idempotencyKey ?? orderId}:${itemId}:${allocation.payment.id}:${index}`,
                )
                .digest("hex")}`;
              await recordCashRefund(tx, {
                payment: allocation.payment,
                orderItemId: itemId,
                branchId: order.branchId,
                shiftId: refundShiftId,
                employeeId,
                createdById: user.id,
                tenantId: await resolveRestaurantTenantId(tx, user),
                amount: allocation.amount,
                reason,
                idempotencyKey: refundKey,
              });
            }
            netPaid = netPaid.sub(refundAmount);
          }
        }

        if (isCancelling && item.stockDeductedAt) {
          await restoreUnstartedOrderItemStock(tx, this.inventoryService, {
            orderId,
            orderItemId: item.id,
            actorId: user.id,
            reason: dto.cancellationReason ?? "Mahsulot bekor qilindi",
          });
        }

        const data: Prisma.OrderItemUncheckedUpdateInput = {
          totalPrice,
        };

        if (dto.quantity) {
          data.quantity = quantity;
        }

        if (dto.notes !== undefined) {
          data.notes = dto.notes;
        }

        if (dto.modifiers) {
          data.modifierSnapshot = modifierSnapshot ?? [];
        }

        if (dto.status) {
          data.status = dto.status;
        }

        if (isCancelling) {
          data.cancelledAt = new Date();
          data.cancelledById = employeeId;
          data.cancellationReason = dto.cancellationReason ?? null;
        }

        const itemEventPayload = { itemId, status: dto.status ?? item.status };
        const itemTimelinePayload = {
          ...itemEventPayload,
          previousStatus: item.status,
          quantityBefore: item.quantity.toString(),
          quantityAfter: quantity.toString(),
          activeLineTotalBefore: item.totalPrice.toString(),
          activeLineTotalAfter: isCancelling ? "0" : totalPrice.toString(),
          notesChanged: dto.notes !== undefined && dto.notes !== item.notes,
          modifierReplacementRequested: dto.modifiers !== undefined,
        };

        await tx.orderItem.update({
          where: { id: itemId },
          data,
        });

        if (isCancelling) {
          await this.kitchenService.recordItemCancellation(tx, {
            orderItemId: itemId,
            actorId: user.id,
            reason: dto.cancellationReason ?? "Mahsulot bekor qilindi",
            reasonCode: context?.reasonCode ?? "ORDER_ITEM_CANCELLED",
            ...(context?.correlationId
              ? { correlationId: context.correlationId }
              : {}),
            ...(context?.idempotencyKey
              ? { idempotencyKey: context.idempotencyKey }
              : {}),
          });
        }

        await recalculateOrderTotals(tx, orderId);
        const hasRefunds =
          refundAmount.greaterThan(0) ||
          order.payments.some((payment) => payment.refunds.length > 0);
        // The order status tracks balance due; payment rows retain refund history.
        const paymentStatus = isCancelling
          ? totalAfterCancellation.isZero() && hasRefunds && netPaid.isZero()
            ? PaymentStatus.REFUNDED
            : netPaid.greaterThanOrEqualTo(totalAfterCancellation)
              ? PaymentStatus.PAID
              : PaymentStatus.PENDING
          : order.paymentStatus;
        const updatedOrder = await tx.order.update({
          where: { id: orderId },
          data: {
            version: { increment: 1 },
            ...(isCancelling ? { paymentStatus } : {}),
          },
          select: { version: true, orderState: true },
        });
        await recordOrderEvent(tx, {
          orderId,
          branchId: order.branchId,
          aggregateVersion: updatedOrder.version,
          eventType: isCancelling
            ? ORDER_EVENTS.ITEM_CANCELLED
            : ORDER_EVENTS.ITEM_UPDATED,
          actorType: "STAFF",
          actorId: user.id,
          source: "API",
          previousState: updatedOrder.orderState,
          newState: updatedOrder.orderState,
          payload: itemEventPayload,
          timelinePayload: itemTimelinePayload,
          reasonCode: isCancelling
            ? (context?.reasonCode ?? "ORDER_ITEM_CANCELLED")
            : "ORDER_ITEM_UPDATED",
          correlationId: context?.correlationId,
          idempotencyKey: context?.idempotencyKey,
        });
        return this.findOrderById(orderId, tx);
      },
      () => this.findOrderByIdForActor(orderId, user, this.prisma),
    );
    return mutation.result;
  }

  async correctAccounting(
    orderId: string,
    dto: OrderAccountingCorrectionDto,
    user: AuthenticatedUser,
    context: OrderMutationContext,
  ) {
    assertPermission(user, PERMISSIONS.ADMIN_ACCESS);
    assertPermission(user, PERMISSIONS.ORDER_UPDATE);
    if (dto.confirmRecordedCashError !== true || (dto.reason?.trim().length ?? 0) < 5) {
      throw new BadRequestException("Haqiqiy tushumni va tuzatish sababini tasdiqlang.");
    }
    const execution = await this.runOrderMutation("accounting-correction", orderId, dto, user, context, async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM "orders" WHERE id = $1 FOR UPDATE', orderId);
      const order = await this.findOrderByIdForActor(orderId, user, tx);
      if (order.version !== dto.expectedVersion) throw new ConflictException("Buyurtma yangilangan. Qayta oching.");
      if (!order.shiftId) throw new ConflictException("Buyurtmaga ochiq smena biriktirilmagan.");
      const amounts = correctedOrderAmounts(order, dto.total);
      let paymentStatus: PaymentStatus = correctedCashStatus(dto.actualCash, amounts.total, order.status);
      const payments = order.payments;
      const cancelled = order.status === OrderStatus.CANCELLED;
      if (cancelled) {
        if (sumNetCollectedPayments(payments).greaterThan(0)) throw new ConflictException("Bekor qilingan buyurtmada qaytarilmagan to‘lov bor.");
        // A cancelled order contributes no sales. Its historical tender and
        // refund documents stay intact; only the cancelled quote changes.
        paymentStatus = order.paymentStatus;
      }
      // Never simulate a provider refund, rewrite split tenders or change
      // money which has already been transferred.
      if (!cancelled && (payments.length > 1 || payments.some(p => p.method.code !== "CASH" ||
          p.refunds.length > 0 || (p.status !== PaymentStatus.PAID && p.status !== PaymentStatus.SUCCESS &&
            !(p.status === PaymentStatus.FAILED && p.amount.isZero()))))) {
        throw new ConflictException("Aralash, karta yoki qaytarilgan to‘lovni bu usulda tuzatib bo‘lmaydi.");
      }
      const payment = payments[0];
      if (!payment && dto.actualCash !== 0) throw new BadRequestException("Yangi to‘lovni kassada qabul qiling.");
      const linked = { OR: [{ orderId }, ...(payments.length ? [{ paymentId: { in: payments.map(p => p.id) } }] : [])] };
      const [cash, revenue] = await Promise.all([
        tx.cashTransaction.findMany({ where: linked }),
        tx.revenueRecord.findMany({ where: linked }),
      ]);
      await lockCorrectionShifts(tx, order.branchId, [order.shiftId, ...cash.map(c => c.shiftId), ...revenue.map(r => r.shiftId)]);
      const allocationCount = await tx.cashTransferAllocation.count({ where: {
        OR: [{ orderId }, ...(payment ? [{ paymentId: payment.id }] : []), ...(cash.length ? [{ sourceTransactionId: { in: cash.map(c => c.id) } }] : [])],
      } });
      if (!cancelled && (allocationCount || cash.some(c => c.cashTransferId || c.type !== CashTransactionType.SALE) ||
          revenue.some(r => r.source !== RevenueRecordSource.ORDER || !r.shiftId))) {
        throw new ConflictException("Bu to‘lov topshirilgan yoki boshqa moliyaviy amallarga bog‘langan. Avval hisob-kitobni tekshiring.");
      }
      if (!cancelled && payment) {
        if (cash.length !== 1 || revenue.length !== 1 ||
            cash[0]!.paymentId !== payment.id || revenue[0]!.paymentId !== payment.id ||
            cash[0]!.branchId !== order.branchId || revenue[0]!.branchId !== order.branchId ||
            cash[0]!.shiftId !== revenue[0]!.shiftId ||
            !cash[0]!.amount.equals(payment.amount) || !revenue[0]!.amount.equals(payment.amount)) {
          throw new ConflictException("To‘lov va smena hisoblari mos emas. Avtomatik tuzatish xavfsiz emas.");
        }
        await tx.payment.update({ where: { id: payment.id }, data: {
          amount: dto.actualCash, status: dto.actualCash === 0 ? PaymentStatus.FAILED : PaymentStatus.SUCCESS,
        } });
        await tx.cashTransaction.update({ where: { id: cash[0]!.id }, data: { amount: dto.actualCash } });
        await tx.revenueRecord.update({ where: { id: revenue[0]!.id }, data: { amount: dto.actualCash } });
      } else if (!cancelled && (cash.length || revenue.length)) {
        throw new ConflictException("To‘lovsiz buyurtmaga moliyaviy yozuvlar biriktirilgan.");
      }
      const updated = await tx.order.update({ where: { id: orderId }, data: {
        ...amounts, paymentStatus, version: { increment: 1 },
      } });
      await recordOrderEvent(tx, {
        orderId, branchId: order.branchId, aggregateVersion: updated.version,
        eventType: ORDER_EVENTS.ACCOUNTING_CORRECTED, actorType: "STAFF", actorId: user.id, source: "API",
        previousState: order.orderState, newState: updated.orderState, reasonCode: "ADMIN_ACCOUNTING_CORRECTION",
        correlationId: context.correlationId, idempotencyKey: context.idempotencyKey,
        payload: { orderId, status: updated.status },
        timelinePayload: {
          reason: dto.reason.trim(), shiftId: order.shiftId,
          previous: { total: order.total.toString(), deliveryFee: order.deliveryFeeTotal.toString(), discount: order.discountTotal.toString(), cash: sumNetCollectedPayments(payments).toString(), paymentStatus: order.paymentStatus, paymentRecordStatus: payment?.status ?? null },
          corrected: { total: updated.total.toString(), deliveryFee: updated.deliveryFeeTotal.toString(), discount: updated.discountTotal.toString(), cash: String(dto.actualCash), paymentStatus },
          paymentId: payment?.id ?? null, cashTransactionId: cash[0]?.id ?? null, revenueRecordId: revenue[0]?.id ?? null,
        },
      });
      await tx.notificationOutbox.create({ data: {
        tenantId: order.tenantId, dedupeKey: "staff_status_refresh:orders:" + orderId + ":" + updated.version,
        kind: "staff_status_refresh", orderId, payload: { status: updated.status },
      } });
      return this.findOrderById(orderId, tx);
    }, () => this.findOrderByIdForActor(orderId, user, this.prisma));
    if (!execution.replayed) this.kitchenService.emitOrderStatusChanged(execution.result);
    return execution.result;
  }

  async updateStatus(
    orderId: string,
    dto: UpdateOrderStatusDto,
    user: AuthenticatedUser,
    context?: OrderMutationContext,
  ) {
    const force = dto.force === true;
    // Admin order actions may be performed by a scoped administrator without
    // a branch employee record. This is actor authorization, not Force:
    // explicit accept/cancel still follow their regular lifecycle rules.
    const scopedAdmin =
      hasPermission(user, PERMISSIONS.ADMIN_ACCESS) &&
      (force ||
        context?.eventType === ORDER_EVENTS.ACCEPTED ||
        context?.eventType === ORDER_EVENTS.CANCELLED);
    const actorEmployeeId = scopedAdmin
      ? (user.employeeId ?? null)
      : force
        ? (user.employeeId ?? null)
        : requireEmployee(user);
    const nextStatus = toStoredStatus(dto.status);
    const mutationContext = {
      ...context,
      expectedVersion: dto.expectedVersion ?? context?.expectedVersion,
    };

    const execution = await this.runOrderMutation(
      "status-update",
      orderId,
      dto,
      user,
      mutationContext,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${orderId} FOR UPDATE`;
        const order = force || scopedAdmin
          ? await this.findOrderByIdForActor(orderId, user, tx)
          : await tx.order.findUnique({ where: { id: orderId } });

        if (!order) {
          throw new NotFoundException("Order not found");
        }

        if (force && scopedAdmin && order.status === OrderStatus.CANCELLED && nextStatus !== OrderStatus.CANCELLED) {
          throw new ConflictException("Bekor qilingan buyurtma tarixda saqlanadi. Yangi buyurtma yarating.");
        }

        const skipsLifecycleRules =
          (order.status === OrderStatus.COMPLETED ||
            order.status === OrderStatus.CANCELLED) &&
          nextStatus !== order.status;
        const skipsKitchenConfirmation =
          order.status === OrderStatus.NEW &&
          nextStatus !== OrderStatus.CANCELLED &&
          nextStatus !== OrderStatus.CONFIRMED;
        if (
          force &&
          !scopedAdmin &&
          (!actorEmployeeId || skipsLifecycleRules || skipsKitchenConfirmation)
        ) {
          throw new ForbiddenException(
            "Buyurtma holati qoidalarini chetlab o'tish uchun admin ruxsati kerak",
          );
        }

        let employeeId = actorEmployeeId;
        if (scopedAdmin) {
          // Attribute a cross-branch action to the authenticated user, not an
          // employee record belonging to a different location.
          if (employeeId) {
            const employee = await tx.employee.findFirst({
              where: { id: employeeId, branchId: order.branchId, status: "ACTIVE" },
              select: { id: true },
            });
            employeeId = employee?.id ?? null;
          }
        } else {
          await assertEmployeeInBranch(tx, requireEmployee(user), order.branchId);
        }

        if (
          mutationContext.expectedVersion !== undefined &&
          order.version !== mutationContext.expectedVersion
        ) {
          const completedReplay =
            mutationContext.idempotencyKey && mutationContext.eventType
              ? await tx.orderEvent.findFirst({
                  where: {
                    orderId,
                    eventType: mutationContext.eventType,
                    idempotencyKey: mutationContext.idempotencyKey,
                  },
                  select: { id: true },
                })
              : null;

          if (completedReplay) {
            return {
              kitchenTicket: null,
              order: await this.findOrderById(orderId, tx),
            };
          }

          throw new ConflictException({
            error: "ORDER_VERSION_CONFLICT",
            message: "Order was changed by another operation",
            details: { currentVersion: order.version },
          });
        }

        if (
          !force &&
          (order.status === OrderStatus.COMPLETED ||
            order.status === OrderStatus.CANCELLED)
        ) {
          throw new BadRequestException(
            "Completed or cancelled orders cannot change status",
          );
        }

        if (force && scopedAdmin && nextStatus !== order.status && order.shiftId) {
          const [revenue, cash] = await Promise.all([
            tx.revenueRecord.findMany({ where: { orderId }, select: { shiftId: true } }),
            tx.cashTransaction.findMany({ where: { orderId }, select: { shiftId: true } }),
          ]);
          await lockCorrectionShifts(tx, order.branchId, [order.shiftId, ...revenue.map(r => r.shiftId), ...cash.map(c => c.shiftId)]);
        }

        if (nextStatus === order.status) {
          if (context?.eventType === ORDER_EVENTS.ACCEPTED) {
            throw new ConflictException({
              error: "ORDER_STATE_CONFLICT",
              message: "Order has already been accepted",
              details: { currentVersion: order.version },
            });
          }
          if (
            nextStatus === OrderStatus.CONFIRMED &&
            (!force ||
              order.status === OrderStatus.NEW ||
              order.status === OrderStatus.CONFIRMED)
          ) {
            const confirmed = await this.confirmOrderForPreparation(tx, {
              orderId,
              userId: user.id,
              employeeId,
              reason: dto.reason ?? `POS status requested: ${dto.status}`,
              correlationId: context?.correlationId,
              idempotencyKey: context?.idempotencyKey,
              source: context?.source ?? "API",
              reasonCode: context?.reasonCode,
            });

            const confirmedOrder = await this.findOrderById(orderId, tx);
            await tx.notificationOutbox.create({
              data: {
                tenantId: await resolveRestaurantTenantId(tx, user),
                dedupeKey: `staff_status_refresh:orders:${orderId}:${confirmedOrder.version}:${confirmed.kitchenTicket?.id ?? "none"}`,
                kind: "staff_status_refresh",
                orderId,
                payload: { status: confirmedOrder.status },
              },
            });
            return {
              kitchenTicket: confirmed.kitchenTicket,
              order: confirmedOrder,
            };
          }

          return {
            kitchenTicket: null,
            order: await this.findOrderById(orderId, tx),
          };
        }

        if (
          nextStatus === OrderStatus.CONFIRMED &&
          (!force ||
            order.status === OrderStatus.NEW ||
            order.status === OrderStatus.CONFIRMED)
        ) {
          const confirmed = await this.confirmOrderForPreparation(tx, {
            orderId,
            userId: user.id,
            employeeId,
            reason: dto.reason ?? `POS status requested: ${dto.status}`,
            correlationId: context?.correlationId,
            idempotencyKey: context?.idempotencyKey,
            source: context?.source ?? "API",
            reasonCode: context?.reasonCode,
          });

          if (force && scopedAdmin) {
            await syncKitchenTickets(tx, orderId, nextStatus, { actorId: user.id, reason: dto.reason?.trim() || "Admin holat tuzatishi" });
          }
          const confirmedOrder = await this.findOrderById(orderId, tx);
          await tx.notificationOutbox.create({
            data: {
              tenantId: await resolveRestaurantTenantId(tx, user),
              dedupeKey: `staff_status_refresh:orders:${orderId}:${confirmedOrder.version}:${confirmed.kitchenTicket?.id ?? "none"}`,
              kind: "staff_status_refresh",
              orderId,
              payload: { status: confirmedOrder.status },
            },
          });
          return {
            kitchenTicket: confirmed.kitchenTicket,
            order: confirmedOrder,
          };
        }

        if (
          !force &&
          order.status === OrderStatus.NEW &&
          nextStatus !== OrderStatus.CANCELLED
        ) {
          throw new BadRequestException(
            "Order must be confirmed before moving to preparation or service states",
          );
        }

        if (order.source === OrderSource.POS && order.type === OrderType.DELIVERY &&
            (nextStatus === OrderStatus.SERVED || nextStatus === OrderStatus.COMPLETED) &&
            (await tx.customerOrder.findUnique({ where: { orderId }, select: { id: true } }))) {
          throw new BadRequestException("Yo‘lga chiqish va topshirishni kuryer panelidan tasdiqlang.");
        }

        if (nextStatus === OrderStatus.CANCELLED) {
          const collectedPayments = await tx.payment.findMany({
            where: {
              orderId,
              status: {
                in: [
                  PaymentStatus.SUCCESS,
                  PaymentStatus.PAID,
                  PaymentStatus.PARTIALLY_REFUNDED,
                ],
              },
            },
            select: {
              amount: true,
              status: true,
              refunds: { select: { amount: true } },
            },
          });
          if (sumNetCollectedPayments(collectedPayments).greaterThan(0)) {
            throw new BadRequestException(
              "Buyurtmada qaytarilmagan to'lov bor. Avval tegishli to'lovni qaytaring, keyin buyurtmani bekor qiling.",
            );
          }
          await restoreUnstartedOrderStock(tx, this.inventoryService, {
            orderId,
            actorId: user.id,
            reason: dto.reason ?? "Buyurtma bekor qilindi",
          });
        }

        const data: Prisma.OrderUpdateInput = {
          status: nextStatus,
          orderState: orderStateForLegacyStatus(nextStatus),
          version: { increment: 1 },
        };

        if (order.adminArchivedAt && !isAdminArchiveEligible({ ...order, status: nextStatus })) {
          data.adminArchivedAt = null;
          data.adminArchivedByUserId = null;
          data.adminArchivedByShift = { disconnect: true };
        }

        if (force && scopedAdmin && [OrderStatus.NEW, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.READY].some(status => status === nextStatus)) {
          data.closedAt = null;
          data.closedBy = { disconnect: true };
          data.servedBy = { disconnect: true };
          data.cancelledAt = null;
          data.cancelledBy = { disconnect: true };
          data.cancellationReason = null;
        }

        if (nextStatus === OrderStatus.SERVED) {
          if (employeeId) data.servedBy = { connect: { id: employeeId } };
        }

        if (nextStatus === OrderStatus.COMPLETED) {
          data.closedAt = new Date();
          if (employeeId) data.closedBy = { connect: { id: employeeId } };
        }

        if (nextStatus === OrderStatus.CANCELLED) {
          data.cancelledAt = new Date();
          if (employeeId) data.cancelledBy = { connect: { id: employeeId } };
          data.cancellationReason = dto.reason ?? null;
        }

        const updated = await tx.order.update({
          where: { id: orderId },
          data,
          select: { version: true, orderState: true },
        });

        await syncKitchenTickets(tx, orderId, nextStatus, force && scopedAdmin
          ? { actorId: user.id, reason: dto.reason?.trim() || "Admin holat tuzatishi" }
          : undefined);

        if (
          order.tableId &&
          (nextStatus === OrderStatus.COMPLETED ||
            nextStatus === OrderStatus.CANCELLED)
        ) {
          await releaseTableIfNoActiveOrders(tx, order.tableId);
        }

        await tx.orderStatusHistory.create({
          data: {
            orderId,
            fromStatus: order.status,
            toStatus: nextStatus,
            changedByUserId: user.id,
            changedByEmployeeId: employeeId,
            reason:
              dto.reason?.trim() ||
              (nextStatus === OrderStatus.CANCELLED
                ? "Buyurtma bekor qilindi"
                : `POS status requested: ${dto.status}`),
          },
        });

        const eventType =
          context?.eventType ??
          (nextStatus === OrderStatus.CANCELLED
            ? ORDER_EVENTS.CANCELLED
            : nextStatus === OrderStatus.COMPLETED
              ? ORDER_EVENTS.COMPLETED
              : ORDER_EVENTS.LEGACY_STATUS_CHANGED);
        await recordOrderEvent(tx, {
          orderId,
          branchId: order.branchId,
          aggregateVersion: updated.version,
          eventType,
          actorType: "STAFF",
          actorId: user.id,
          source: context?.source ?? "API",
          previousState: order.orderState,
          newState: updated.orderState,
          payload: { fromStatus: order.status, toStatus: nextStatus, force },
          reasonCode:
            context?.reasonCode ??
            (force ? `ADMIN_FORCE_${nextStatus}` : `LEGACY_${nextStatus}`),
          correlationId: context?.correlationId,
          idempotencyKey: context?.idempotencyKey,
        });

        if (nextStatus === OrderStatus.CANCELLED) {
          await ensureCancellationReceipt(tx, orderId, dto.reason);
        }

        await tx.notificationOutbox.create({
          data: {
            tenantId: await resolveRestaurantTenantId(tx, user),
            dedupeKey: `staff_status_refresh:orders:${orderId}:${updated.version}`,
            kind: "staff_status_refresh",
            orderId,
            payload: { status: nextStatus },
          },
        });

        return {
          kitchenTicket: null,
          order: await this.findOrderById(orderId, tx),
        };
      },
      async () => ({
        kitchenTicket: null,
        order: await this.findOrderByIdForActor(orderId, user, this.prisma),
      }),
    );
    const result = execution.result;

    if (!execution.replayed && nextStatus === OrderStatus.CONFIRMED) {
      this.kitchenService.emitOrderConfirmed(result.order);
    }

    if (!execution.replayed && result.kitchenTicket) {
      this.kitchenService.emitOrderSentToKitchen(result.kitchenTicket);
    }

    if (!execution.replayed) {
      this.kitchenService.emitOrderStatusChanged(result.order);
    }
    return result.order;
  }

  async bulkUpdateStatus(
    dto: BulkUpdateOrderStatusDto,
    user: AuthenticatedUser,
    correlationId?: string,
  ) {
    if (!dto.confirm) {
      throw new BadRequestException("Bulk action requires confirmation");
    }

    const uniqueIds = [
      ...new Set(dto.orderIds.map((id) => id.trim()).filter(Boolean)),
    ];
    const updated: unknown[] = [];
    const failed: { id: string; message: string }[] = [];

    for (const orderId of uniqueIds) {
      try {
        const expectedVersion = dto.expectedVersions?.[orderId];
        if (dto.expectedVersions && (!Object.hasOwn(dto.expectedVersions, orderId) || !Number.isSafeInteger(expectedVersion) || expectedVersion! < 0)) {
          throw new ConflictException("Buyurtma versiyasi yo‘q. Ro‘yxatni yangilang.");
        }
        updated.push(
          await this.updateStatus(
            orderId,
            {
              status: dto.status,
              ...(expectedVersion !== undefined ? { expectedVersion } : {}),
              ...(dto.force === true ? { force: true } : {}),
              reason: dto.reason ?? `Bulk action requested: ${dto.status}`,
            },
            user,
            { correlationId, source: "API" },
          ),
        );
      } catch (caught) {
        failed.push({
          id: orderId,
          message:
            caught instanceof HttpException && caught.getStatus() < 500
              ? caught.message
              : "Amal bajarilmadi",
        });
      }
    }

    return {
      requested: uniqueIds.length,
      updatedCount: updated.length,
      failedCount: failed.length,
      updated,
      failed,
    };
  }

  async confirmOrderForPreparation(
    tx: TransactionClient,
    options: ConfirmOrderForPreparationOptions,
  ) {
    await tx.$executeRaw`SELECT id FROM "orders" WHERE id = ${options.orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: options.orderId } });

    if (!order) {
      throw new NotFoundException("Order not found");
    }

    if (
      order.status === OrderStatus.COMPLETED ||
      order.status === OrderStatus.CANCELLED
    ) {
      throw new BadRequestException(
        "Completed or cancelled orders cannot be confirmed",
      );
    }

    if (
      order.status !== OrderStatus.NEW &&
      order.status !== OrderStatus.CONFIRMED
    ) {
      throw new BadRequestException(
        "Only new orders can be confirmed for preparation",
      );
    }

    if (order.status !== OrderStatus.CONFIRMED) {
      const updated = await tx.order.update({
        where: { id: options.orderId },
        data: {
          status: OrderStatus.CONFIRMED,
          orderState: OrderState.ACCEPTED,
          version: { increment: 1 },
          ...(!order.acceptedAt ? { acceptedAt: new Date() } : {}),
          ...(options.employeeId && !order.acceptedById
            ? { acceptedById: options.employeeId }
            : {}),
        },
        select: { version: true, orderState: true },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: options.orderId,
          fromStatus: order.status,
          toStatus: OrderStatus.CONFIRMED,
          changedByUserId: options.userId ?? null,
          changedByEmployeeId: options.employeeId ?? null,
          reason: options.reason ?? "Order confirmed for preparation",
        },
      });

      await recordOrderEvent(tx, {
        orderId: order.id,
        branchId: order.branchId,
        aggregateVersion: updated.version,
        eventType: ORDER_EVENTS.ACCEPTED,
        actorType: options.userId || options.employeeId ? "STAFF" : "SYSTEM",
        actorId: options.userId ?? options.employeeId,
        source: options.source ?? "SYSTEM",
        previousState: order.orderState,
        newState: updated.orderState,
        payload: { fromStatus: order.status, toStatus: OrderStatus.CONFIRMED },
        reasonCode: options.reasonCode ?? "ORDER_ACCEPTED_FOR_PREPARATION",
        correlationId: options.correlationId,
        idempotencyKey: options.idempotencyKey,
      });
    }

    await this.deductRecipeStock(
      tx,
      options.orderId,
      order.branchId,
      options.userId ?? null,
    );
    const movePosKitchenStatus = async (
      fromStatus: OrderStatus,
      status: OrderStatus,
      reason: string,
      reasonCode: string,
    ) => {
      const updated = await tx.order.update({
        where: { id: order.id },
        data: { status, version: { increment: 1 } },
        select: { version: true, orderState: true },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus,
          toStatus: status,
          changedByUserId: options.userId ?? null,
          changedByEmployeeId: options.employeeId ?? null,
          reason,
        },
      });
      await recordOrderEvent(tx, {
        orderId: order.id,
        branchId: order.branchId,
        aggregateVersion: updated.version,
        eventType: eventForLegacyStatus(status),
        actorType: options.userId || options.employeeId ? "STAFF" : "SYSTEM",
        actorId: options.userId ?? options.employeeId,
        source: options.source ?? "SYSTEM",
        previousState: updated.orderState,
        newState: updated.orderState,
        payload: { fromStatus, toStatus: status },
        reasonCode,
        correlationId: options.correlationId,
        idempotencyKey: options.idempotencyKey,
      });
    };
    if (options.startImmediately) {
      await movePosKitchenStatus(
        OrderStatus.CONFIRMED, OrderStatus.PREPARING,
        "Kassadan tayyorlashga yuborildi", "POS_PREPARATION_STARTED",
      );
    }
    const kitchenTicket = await this.kitchenService.createTicketForOrder(
      tx,
      options.orderId,
    );
    const customerReceiptOnAcceptance =
      (order.source === OrderSource.POS && order.tableId != null) ||
      ((order.source === OrderSource.WEB || order.source === OrderSource.TELEGRAM) &&
        (order.type === OrderType.TAKEAWAY || order.type === OrderType.DELIVERY));
    if (order.status === OrderStatus.NEW && !options.startImmediately && customerReceiptOnAcceptance) {
      // Direct POS checkout already wrote its customer document. Online and table
      // orders queue theirs on first acceptance, under this same order lock.
      await ensureCustomerAcceptanceReceipt(tx, options.orderId);
    }
    await ensureKitchenReceipt(tx, options.orderId);

    // Items explicitly excluded from the kitchen (NONE) can still be collected
    // by the courier. RECEIPT items use the normal on-screen workflow.
    if (options.startImmediately && order.type === OrderType.DELIVERY && !kitchenTicket) {
      await movePosKitchenStatus(
        OrderStatus.PREPARING, OrderStatus.READY,
        "Oshxonada tayyorlash talab qilinmaydi", "POS_DELIVERY_NO_KITCHEN_ITEMS",
      );
    }

    return { kitchenTicket };
  }

  private async createItemSnapshot(
    tx: TransactionClient,
    branchId: string,
    tenantId: string,
    dto: AddOrderItemDto,
    options?: { requireCanonical?: boolean },
  ) {
    if (!tenantId) throw new ForbiddenException("Product tenant context is required");
    const product = await tx.product.findFirst({
      where: {
        id: dto.productId,
        tenantId,
        category: { tenantId, isActive: true, OR: [{ branchId }, { branchId: null }] },
        ...(options?.requireCanonical ? { AND: [tenantVisibleProductWhere()] } : {}),
        isAvailable: true,
        OR: [{ branchId }, { branchId: null }],
        ...unavailableProductWhere(branchId),
      },
      include: {
        variants: true,
      },
    });

    if (!product) {
      throw new NotFoundException("Product not found or unavailable");
    }

    const variant = dto.variantId
      ? product.variants.find(
          (candidate) =>
            candidate.id === dto.variantId && candidate.isAvailable,
        )
      : null;

    if (dto.variantId && !variant) {
      throw new NotFoundException("Product variant not found or unavailable");
    }

    const quantity = new Prisma.Decimal(dto.quantity);
    const unitPrice = variant?.sellingPrice ?? product.sellingPrice;
    const modifiers = await createModifierSnapshot(
      tx,
      product.id,
      dto.modifiers ?? [],
    );

    return {
      productName: product.name,
      variantName: variant?.name,
      quantity,
      unitPrice,
      totalPrice: calculateItemTotal(unitPrice, quantity, modifiers),
      modifiers,
    };
  }

  private async resolveExistingPosCheckout(
    tx: TransactionClient | PrismaService,
    operation: PosCheckoutOperation,
    requestHash: string,
  ) {
    if (operation.requestHash !== requestHash) {
      throw new BadRequestException(
        "Idempotency key was already used with a different POS checkout",
      );
    }

    if (operation.status !== "COMPLETED") {
      throw new BadRequestException("POS checkout is already in progress");
    }

    const order = await this.findOrderById(operation.orderId, tx);
    if (order.paymentStatus !== PaymentStatus.PAID) return order;

    // Older committed POS sales may predate receipt creation. Repair on replay.
    await ensureOrderReceipt(tx, order.id);
    return this.findOrderById(order.id, tx);
  }

  private async resolveExistingPosCheckoutByKey(
    idempotencyKey: string,
    requestHash: string,
    user: AuthenticatedUser,
    branchId: string,
    employeeId: string,
  ) {
    const tenantId = await assertBranchBelongsToActor(
      this.prisma,
      user,
      branchId,
    );
    await assertEmployeeInBranch(this.prisma, employeeId, branchId);
    const operation = await this.prisma.paymentOperation.findFirst({
      where: {
        idempotencyKey,
        order: { branchId, branch: { tenantId } },
      },
    });

    if (!operation) {
      return null;
    }

    return this.resolveExistingPosCheckout(this.prisma, operation, requestHash);
  }

  private async deductRecipeStock(
    tx: TransactionClient,
    orderId: string,
    branchId: string,
    userId: string | null,
  ): Promise<void> {
    const items = await tx.orderItem.findMany({
      where: pendingStockDeductionWhere(orderId),
      include: {
        variant: {
          include: {
            recipe: {
              include: {
                items: {
                  include: {
                    ingredient: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (items.length === 0) {
      return;
    }

    const recipeTrackedItems = items.filter(
      (item) => (item.variant?.recipe?.items.length ?? 0) > 0,
    );
    if (recipeTrackedItems.length === 0) {
      return;
    }

    const warehouse = await tx.warehouse.findFirst({
      where: { branchId, isActive: true },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (!warehouse) {
      throw new BadRequestException(
        "Active warehouse is required for automatic stock deduction",
      );
    }

    for (const item of recipeTrackedItems) {
      const recipeItems = item.variant?.recipe?.items ?? [];

      for (const recipeItem of recipeItems) {
        const convertedQuantity = this.inventoryService.convertQuantity(
          recipeItem.quantity,
          recipeItem.unit,
          recipeItem.ingredient.unit,
        );

        await this.inventoryService.applyStockMovement(tx, {
          ingredientId: recipeItem.ingredientId,
          warehouseId: warehouse.id,
          type: StockMovementType.OUT,
          quantity: convertedQuantity.mul(item.quantity),
          reason: `Recipe deduction for order item ${item.id}`,
          createdById: userId,
          orderItemId: item.id,
          sourceType: "ORDER_ITEM_RECIPE",
          sourceId: orderId,
          sourceItemId: item.id,
        });
      }

      if (recipeItems.length > 0) {
        await tx.orderItem.update({
          where: { id: item.id },
          data: { stockDeductedAt: new Date() },
        });
      }
    }
  }
  private async runOrderMutation<T>(
    action: string,
    orderId: string,
    payload: unknown,
    user: AuthenticatedUser,
    context: OrderMutationContext,
    mutate: (tx: TransactionClient) => Promise<T>,
    replay: () => Promise<T>,
  ): Promise<{ result: T; replayed: boolean }> {
    const key = context.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;

    if (!key) {
      return {
        result: await this.prisma.$transaction(mutate),
        replayed: false,
      };
    }

    if (!this.idempotency) {
      throw new BadRequestException("Order idempotency is unavailable");
    }

    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const branchId = resolveBranchScope(user) ?? "global";
    const requestHash = hashCanonicalJson({ action, orderId, payload });
    const correlationId = context.correlationId ?? key;
    const decision = await this.idempotency.start({
      scope: buildIdempotencyScope(
        "order-mutation",
        action,
        tenantId,
        branchId,
        orderId,
        user.id,
      ),
      key,
      requestHash,
      correlationId,
      actorId: user.id,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });

    if (decision.kind === "REPLAY") {
      if (
        decision.record.resourceType !== "ORDER" ||
        decision.record.resourceId !== orderId
      ) {
        throw new ConflictException("Previous order mutation did not complete");
      }
      return { result: await replay(), replayed: true };
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const value = await mutate(tx);
        await this.idempotency!.complete(
          decision.record.id,
          {
            requestHash,
            responseStatus: 200,
            responseBody: { orderId, action },
            resourceType: "ORDER",
            resourceId: orderId,
          },
          tx,
        );
        return value;
      });
      return { result, replayed: false };
    } catch (error) {
      await this.idempotency
        .fail(decision.record.id, requestHash, "ORDER_MUTATION_FAILED")
        .catch(() => undefined);
      throw error;
    }
  }

  private async findOrderByIdForActor(
    id: string,
    user: AuthenticatedUser,
    client: TransactionClient | PrismaService,
  ) {
    const { order } = await this.findScopedOrder(id, user, client);
    return order;
  }

  private async findScopedOrder(
    id: string,
    user: AuthenticatedUser,
    client: TransactionClient | PrismaService,
  ) {
    const tenantId = await resolveRestaurantTenantId(client, user);
    const branchId = resolveBranchScope(user);
    const order = await client.order.findFirst({
      where: {
        id,
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
      },
      include: orderInclude(),
    });

    if (!order) {
      throw new NotFoundException("Order not found");
    }

    return { order, tenantId };
  }

  private async findOrderById(
    id: string,
    client: TransactionClient | PrismaService,
  ) {
    const order = await client.order.findUnique({
      where: { id },
      include: orderInclude(),
    });

    if (!order) {
      throw new NotFoundException("Order not found");
    }

    return order;
  }
}
