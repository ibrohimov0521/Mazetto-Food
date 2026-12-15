import { withBranchCommerceWrite, withCommerceConflictRetry } from "../orders/commerce-write-admission";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  CashTransactionType,
  OrderSource,
  OrderType,
  KitchenTicketStatus,
  OrderStatus,
  PaymentStatus,
  Prisma,
  RevenueRecordSource,
} from "@prisma/client";
import { createHash } from "node:crypto";
import { resolveBranchScope } from "../../common/auth/access-scope";
import { hasPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import {
  resolveRestaurantScope,
  resolveRestaurantTenantId,
} from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { isCashierPaymentMethodCode } from "../settings/setting-rules";
import {
  resolveBranchPaymentMethod,
  resolveEffectiveBranchPaymentMethods,
} from "./payment-method-resolution";
import { ensureOrderReceipt } from "../receipts/receipt-writer";
import { writeAuditLog } from "../audit/audit-write";
import {
  recordCashRefund,
  sumNetCollectedPayments,
  type RefundablePayment,
} from "./refund-ledger";
import { ORDER_EVENTS, recordOrderEvent } from "../orders/order-events";
import { isRetryableTransactionConflict } from "../orders/order-rules";
import { releaseTableIfNoActiveOrders } from "../tables/table-order-state";
import type { ListPaymentsDto } from "./dto/list-payments.dto";
import type {
  CreatePaymentDto,
  PaymentTenderDto,
  ProcessOrderPaymentDto,
  RefundPaymentDto,
} from "./dto/create-payment.dto";

type NormalizedPaymentTender = {
  paymentMethodId?: string;
  paymentMethodCode?: string;
  amount: Prisma.Decimal;
  transactionId?: string;
};

export function isOperationalPaymentMethod(code: string): boolean {
  return isCashierPaymentMethodCode(code);
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings?: SettingsService,
  ) {}

  private async enabledCashierPaymentMethods(
    tenantId: string,
    client?: Prisma.TransactionClient,
  ) {
    const configured = this.settings
      ? await this.settings.getCsv("cashier_payment_methods", tenantId, client)
      : ["CASH"];
    return new Set<string>(configured.filter(isCashierPaymentMethodCode));
  }

  async listPaymentMethods(user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
    );
    if (!branchId) {
      throw new BadRequestException("To'lov usullari uchun filial tanlang");
    }
    const enabledCodes = await this.enabledCashierPaymentMethods(tenantId);
    const rows = await this.prisma.paymentMethod.findMany({
      where: { OR: [{ branchId }, { branchId: null }] },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        branchId: true,
        code: true,
        name: true,
        sortOrder: true,
        isActive: true,
      },
    });
    return resolveEffectiveBranchPaymentMethods(rows, branchId)
      .filter((method) => {
        const code = method.code.trim().toUpperCase();
        if (!enabledCodes.has(code) || !isOperationalPaymentMethod(code)) {
          return false;
        }
        return true;
      })
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .map(({ code, name }) => ({ code: code.trim().toUpperCase(), name }));
  }

  /**
   * To'lovlar ro'yxati.
   *
   * Branch scope buyurtma orqali qo'llanadi (`Payment` da `branchId` yo'q).
   * `PAYMENT_VIEW` permission'i bilan himoyalangan — `PAYMENT_CREATE`
   * yozish uchun, bu esa ko'rish uchun.
   */
  async listPayments(query: ListPaymentsDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );
    const paidAt =
      query.from || query.to
        ? {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          }
        : undefined;

    const payments = await this.prisma.payment.findMany({
      where: {
        ...(query.orderId ? { orderId: query.orderId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.methodCode ? { methodCode: query.methodCode } : {}),
        ...(paidAt ? { paidAt } : {}),
        order: {
          branch: { tenantId },
          ...(branchId ? { branchId } : {}),
        },
      },
      orderBy: { createdAt: "desc" },
      skip: query.offset,
      take: query.limit,
      select: {
        id: true,
        amount: true,
        status: true,
        methodCode: true,
        reference: true,
        paidAt: true,
        createdAt: true,
        method: { select: { id: true, code: true, name: true } },
        acceptedBy: { select: { id: true, firstName: true, lastName: true } },
        refunds: {
          orderBy: { createdAt: "asc" },
          select: { id: true, amount: true, reason: true, createdAt: true },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            displayOrderNumber: true,
            source: true,
            status: true,
            total: true,
            branch: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });
    return payments.map((payment) => {
      const refundedAmount = payment.refunds.reduce(
        (total, refund) => total.add(refund.amount),
        new Prisma.Decimal(0),
      );
      return {
        ...payment,
        refund: payment.refunds.at(-1) ?? null,
        remainingRefundableAmount: Prisma.Decimal.max(
          payment.amount.sub(refundedAmount),
          0,
        ).toFixed(2),
      };
    });
  }

  async createPayment(dto: CreatePaymentDto, user: AuthenticatedUser) {
    const tender: PaymentTenderDto = {
      amount: dto.amount,
    };

    if (dto.paymentMethodId) {
      tender.paymentMethodId = dto.paymentMethodId;
    }

    if (dto.paymentMethodCode) {
      tender.paymentMethodCode = dto.paymentMethodCode;
    }

    const transactionId = dto.transactionId ?? dto.reference;

    if (transactionId) {
      tender.transactionId = transactionId;
    }

    const processDto: ProcessOrderPaymentDto = {
      orderId: dto.orderId,
      idempotencyKey: dto.idempotencyKey,
      payments: [tender],
    };

    if (dto.shiftId) {
      processDto.shiftId = dto.shiftId;
    }

    return this.processOrderPayment(
      processDto,
      user,
      dto.employeeId,
      dto.status,
      dto.reference,
    );
  }

  async processOrderPayment(
    dto: ProcessOrderPaymentDto,
    user: AuthenticatedUser,
    overrideEmployeeId?: string,
    requestedStatus?: PaymentStatus,
    reference?: string,
    transaction?: Prisma.TransactionClient,
  ) {
    const employeeId = overrideEmployeeId ?? user.employeeId;

    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const status = requestedStatus ?? PaymentStatus.SUCCESS;

    if (status !== PaymentStatus.SUCCESS) {
      throw new BadRequestException(
        "Normal payment processing only supports successful payments",
      );
    }

    const requestHash = this.createRequestHash(
      dto,
      status,
      reference,
      employeeId,
    );
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);

    try {
      const execute = async (tx: Prisma.TransactionClient) => {
        const scopedOrder = await tx.order.findFirst({
          where: { id: dto.orderId, branch: { tenantId } },
          select: { id: true, branchId: true },
        });
        if (!scopedOrder) throw new NotFoundException("Order not found");
        resolveBranchScope(user, scopedOrder.branchId);

        const existingOperation = await tx.paymentOperation.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
        });

        if (existingOperation) {
          await this.assertEmployeeInBranch(
            tx,
            employeeId,
            scopedOrder.branchId,
          );
          return this.resolveExistingOperation(
            tx,
            existingOperation,
            requestHash,
          );
        }

        const enabledPaymentMethods = await this.enabledCashierPaymentMethods(
          tenantId,
          tx,
        );

        const operation = await tx.paymentOperation.create({
          data: {
            orderId: dto.orderId,
            idempotencyKey: dto.idempotencyKey,
            requestHash,
            status: "PROCESSING",
            createdById: user.id,
            employeeId,
          },
        });

        await tx.$executeRaw`SELECT id FROM "orders" WHERE id = ${dto.orderId} FOR UPDATE`;
        const order = await tx.order.findFirst({
          where: { id: dto.orderId, branch: { tenantId } },
          include: { payments: { include: { refunds: true } }, receipts: true },
        });

        if (!order) {
          throw new NotFoundException("Order not found");
        }

        if (order.status === OrderStatus.CANCELLED) {
          throw new BadRequestException("Cancelled orders cannot be paid");
        }

        await this.assertEmployeeInBranch(tx, employeeId, order.branchId);

        const tenders = this.normalizeTenders(dto.payments);
        const posDelivery = order.source === OrderSource.POS && order.type === OrderType.DELIVERY;
        if (posDelivery &&
            (!transaction || order.status !== OrderStatus.SERVED ||
              order.servedById !== employeeId || !dto.shiftId ||
              tenders.length !== 1 ||
              (tenders[0]?.paymentMethodCode !== "CASH" && tenders[0]?.paymentMethodCode !== "CARD"))) {
          throw new ForbiddenException("Yetkazishdagi to‘lovni buyurtma biriktirilgan kuryer topshirishda qabul qiladi.");
        }
        const hasCashTender = tenders.some(
          (tender) => tender.paymentMethodCode === "CASH",
        );

        if (hasCashTender && !dto.shiftId) {
          throw new BadRequestException(
            "Cash payments require an open employee shift",
          );
        }

        if (dto.shiftId) {
          await this.assertOpenShift(
            tx,
            dto.shiftId,
            order.branchId,
            employeeId,
          );
        }

        const existingPaidTotal = sumNetCollectedPayments(order.payments);
        const outstanding = order.total.sub(existingPaidTotal);
        const requestTotal = tenders.reduce(
          (total, tender) => total.add(tender.amount),
          new Prisma.Decimal(0),
        );

        if (outstanding.lessThanOrEqualTo(0)) {
          throw new BadRequestException("Order has no outstanding balance");
        }

        if (requestTotal.lessThanOrEqualTo(0)) {
          throw new BadRequestException(
            "Payment amount must be greater than zero",
          );
        }

        if (requestTotal.greaterThan(outstanding)) {
          throw new BadRequestException(
            "Payment amount exceeds outstanding balance",
          );
        }

        if (tenders.length > 1 && !requestTotal.equals(outstanding)) {
          throw new BadRequestException(
            "Mixed payment total must exactly match outstanding balance",
          );
        }

        const now = new Date();
        const createdPayments: {
          payment: Prisma.PaymentGetPayload<Record<string, never>>;
          method: Pick<
            Prisma.PaymentMethodGetPayload<Record<string, never>>,
            "id" | "code" | "name"
          >;
        }[] = [];

        for (const [index, tender] of tenders.entries()) {
          const method = await this.resolvePaymentMethod(
            tx,
            order.branchId,
            tender,
          );

          if (!isOperationalPaymentMethod(method.code)) {
            throw new BadRequestException(
              `${method.code} payment provider is not enabled`,
            );
          }
          if (!enabledPaymentMethods.has(method.code)) {
            throw new BadRequestException(
              `${method.code} to'lov usuli tizim sozlamalarida o'chirilgan`,
            );
          }

          if (method.code === "CASH" && !dto.shiftId) {
            throw new BadRequestException(
              "Cash payments require an open employee shift",
            );
          }

          if (method.code !== "CASH" && !dto.shiftId) {
            throw new BadRequestException(
              method.code === "CARD"
                ? "Card payments require an open employee shift"
                : "Non-cash payments require an open employee shift",
            );
          }

          const payment = await tx.payment.create({
            data: {
              orderId: order.id,
              paymentMethodId: method.id,
              paymentOperationId: operation.id,
              operationTenderIndex: index,
              acceptedById: employeeId,
              ...(posDelivery ? { collectionRole: "COURIER" as const } : {}),
              createdById: user.id,
              amount: tender.amount,
              status,
              methodCode: method.code,
              transactionId: tender.transactionId ?? null,
              reference: reference ?? tender.transactionId ?? null,
              paidAt: this.isSuccessfulPayment(status) ? now : null,
            },
          });
          createdPayments.push({ payment, method });
        }

        if (this.isSuccessfulPayment(status)) {
          for (const { payment, method } of createdPayments) {
            await tx.revenueRecord.create({
              data: {
                branchId: order.branchId,
                orderId: order.id,
                paymentId: payment.id,
                shiftId: dto.shiftId ?? null,
                employeeId,
                source: RevenueRecordSource.ORDER,
                amount: payment.amount,
                description: `Payment ${method.code}`,
              },
            });

            if (method.code === "CASH" && dto.shiftId) {
              await tx.cashTransaction.create({
                data: {
                  branchId: order.branchId,
                  shiftId: dto.shiftId,
                  employeeId,
                  orderId: order.id,
                  paymentId: payment.id,
                  type: CashTransactionType.SALE,
                  amount: payment.amount,
                  reason: "Cash payment",
                  createdById: user.id,
                },
              });
            }
          }

          const paidTotal = existingPaidTotal.add(requestTotal);
          const paymentStatus = paidTotal.greaterThanOrEqualTo(order.total)
            ? PaymentStatus.PAID
            : PaymentStatus.PENDING;

          // A live kitchen ticket must be handed off even after payment.
          const kitchenManagesPosOrders =
            order.source === OrderSource.POS && paymentStatus === PaymentStatus.PAID;
          const activeKitchenTicket = kitchenManagesPosOrders
            ? await tx.kitchenTicket.findFirst({
                where: {
                  orderId: order.id,
                  status: {
                    notIn: [
                      KitchenTicketStatus.COMPLETED,
                      KitchenTicketStatus.CANCELLED,
                    ],
                  },
                },
                select: { id: true },
              })
            : null;
          const shouldCompleteOrder =
            paymentStatus === PaymentStatus.PAID &&
            order.source === OrderSource.POS &&
            order.type !== OrderType.DELIVERY &&
            !activeKitchenTicket &&
            order.status !== OrderStatus.COMPLETED;

          const updatedOrder = await tx.order.update({
            where: { id: order.id },
            data: {
              paymentStatus,
              ...(shouldCompleteOrder
                ? {
                    status: OrderStatus.COMPLETED,
                    orderState: "COMPLETED",
                    version: { increment: 1 },
                    closedAt: now,
                    closedById: employeeId,
                  }
                : {}),
            },
          });

          if (shouldCompleteOrder) {
            await recordOrderEvent(tx, {
              orderId: order.id,
              branchId: order.branchId,
              aggregateVersion: updatedOrder.version,
              eventType: ORDER_EVENTS.COMPLETED,
              actorType: "STAFF",
              actorId: user.id,
              source: "API",
              previousState: order.orderState,
              newState: updatedOrder.orderState,
              payload: {
                fromStatus: order.status,
                toStatus: OrderStatus.COMPLETED,
                paymentOperationId: operation.id,
              },
              reasonCode: "POS_PAYMENT_COMPLETED",
              idempotencyKey: dto.idempotencyKey,
            });
          }

          if (paymentStatus === PaymentStatus.PAID) {
            if (shouldCompleteOrder && order.tableId) {
              await releaseTableIfNoActiveOrders(tx, order.tableId);
            }

            if (shouldCompleteOrder) {
              await tx.orderStatusHistory.create({
                data: {
                  orderId: order.id,
                  fromStatus: order.status,
                  toStatus: OrderStatus.COMPLETED,
                  changedByUserId: user.id,
                  changedByEmployeeId: employeeId,
                  reason: "Order completed after payment",
                },
              });

              await tx.kitchenTicket.updateMany({
                where: {
                  orderId: order.id,
                  status: {
                    in: [
                      KitchenTicketStatus.NEW,
                      KitchenTicketStatus.ACCEPTED,
                      KitchenTicketStatus.COOKING,
                      KitchenTicketStatus.READY,
                    ],
                  },
                },
                data: {
                  status: KitchenTicketStatus.COMPLETED,
                  completedAt: now,
                },
              });
            }

            await ensureOrderReceipt(tx, order.id);
          }

          await writeAuditLog(tx, {
            tenantId,
            userId: user.id,
            action: "PAYMENT_OPERATION_COMPLETED",
            entity: "PaymentOperation",
            entityId: operation.id,
            metadata: {
              branchId: order.branchId,
              orderId: order.id,
              shiftId: dto.shiftId ?? null,
              employeeId,
              paymentIds: createdPayments.map(({ payment }) => payment.id),
              amount: requestTotal.toFixed(2),
              methods: createdPayments.map(({ method }) => method.code),
            },
          });
        }

        await tx.paymentOperation.update({
          where: { id: operation.id },
          data: { status: "COMPLETED", completedAt: now },
        });

        return this.buildOperationResult(tx, operation.id, order.id);
      };
      // A caller-supplied transaction owns rollback and replay. Never wait
      // on the admission queue while already holding that transaction's locks.
      if (transaction) return await execute(transaction);

      let branchId = resolveBranchScope(user);
      if (!branchId) {
        const scopedOrder = await this.prisma.order.findFirst({
          where: { id: dto.orderId, branch: { tenantId } },
          select: { branchId: true },
        });
        if (!scopedOrder) throw new NotFoundException("Order not found");
        branchId = scopedOrder.branchId;
      }
      const writeBranchId = branchId;
      return await withBranchCommerceWrite(writeBranchId, () =>
        withCommerceConflictRetry(() =>
          this.prisma.$transaction(execute, {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          }),
        ),
      );
    } catch (error) {
      // The owning transaction must roll back before a conflict can be retried.
      if (transaction) throw error;
      // FAQAT idempotency kaliti bo'yicha to'qnashuv shu yo'lga tushadi —
      // boshqa har qanday unique buzilishi o'z holicha ko'tariladi.
      if (this.isUniqueConstraintErrorOn(error, "idempotencyKey")) {
        return this.resolveExistingOperationByKey(
          dto.idempotencyKey,
          requestHash,
          tenantId,
          user,
          employeeId,
        );
      }

      throw error;
    }
  }

  async refundPayment(
    paymentId: string,
    dto: RefundPaymentDto,
    user: AuthenticatedUser,
  ) {
    if (!user.employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }
    const employeeId = user.employeeId;
    const reason = dto.reason.trim();
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const executeRefund = () =>
      this.prisma.$transaction(
        async (tx) => {
          const scopedPayment = await tx.payment.findFirst({
            where: { id: paymentId, order: { branch: { tenantId } } },
            include: { order: true, method: true },
          });
          if (!scopedPayment) throw new NotFoundException("Payment not found");
          resolveBranchScope(user, scopedPayment.order.branchId);
          await this.assertEmployeeInBranch(
            tx,
            employeeId,
            scopedPayment.order.branchId,
          );

          const replay = await tx.paymentRefund.findUnique({
            where: { idempotencyKey: dto.idempotencyKey },
            include: { payment: true },
          });
          if (replay) {
            if (replay.paymentId !== paymentId) {
              throw new BadRequestException(
                "Idempotency key belongs to another refund",
              );
            }
            const replayAmountMatches =
              dto.amount === undefined ||
              new Prisma.Decimal(dto.amount).equals(replay.amount);
            if (
              replay.shiftId !== dto.shiftId ||
              replay.reason !== reason ||
              !replayAmountMatches
            ) {
              throw new BadRequestException(
                "Idempotency key was already used with a different refund request",
              );
            }
            const replayShift = await tx.shift.findFirst({
              where: {
                id: replay.shiftId,
                branchId: scopedPayment.order.branchId,
              },
              select: { employeeId: true },
            });
            if (!replayShift)
              throw new NotFoundException("Refund shift not found");
            this.assertRefundShiftAccess(
              user,
              employeeId,
              replayShift.employeeId,
            );
            return replay;
          }
          const shift = await tx.shift.findFirst({
            where: {
              id: dto.shiftId,
              branchId: scopedPayment.order.branchId,
              status: "OPEN",
            },
            select: { id: true, employeeId: true },
          });
          if (!shift)
            throw new BadRequestException(
              "Refund requires an open branch shift",
            );
          this.assertRefundShiftAccess(user, employeeId, shift.employeeId);
          await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${scopedPayment.orderId} FOR UPDATE`;
          const shiftLock = await tx.shift.updateMany({
            where: {
              id: shift.id,
              branchId: scopedPayment.order.branchId,
              status: "OPEN",
            },
            data: { updatedAt: new Date() },
          });
          if (shiftLock.count !== 1) {
            throw new BadRequestException(
              "Refund requires an open branch shift",
            );
          }
          const lockedShift = await tx.shift.findUnique({
            where: { id: shift.id },
            select: { id: true, employeeId: true },
          });
          if (!lockedShift)
            throw new BadRequestException(
              "Refund requires an open branch shift",
            );
          this.assertRefundShiftAccess(
            user,
            employeeId,
            lockedShift.employeeId,
          );
          await tx.$queryRaw`SELECT id FROM "payments" WHERE id = ${paymentId} FOR UPDATE`;

          const payment = await tx.payment.findFirst({
            where: { id: paymentId, order: { branch: { tenantId } } },
            include: { order: true, method: true, refunds: true },
          });
          if (!payment) throw new NotFoundException("Payment not found");
          if (payment.method.code !== "CASH") {
            throw new BadRequestException(
              `${payment.method.code} refund provider is not enabled`,
            );
          }
          if (
            !this.isSuccessfulPayment(payment.status) &&
            payment.status !== PaymentStatus.PARTIALLY_REFUNDED
          ) {
            throw new BadRequestException(
              "Only successful payments can be refunded",
            );
          }
          const refundedSoFar = payment.refunds.reduce(
            (total, item) => total.add(item.amount),
            new Prisma.Decimal(0),
          );
          const refundable = payment.amount.sub(refundedSoFar);
          if (refundable.lessThanOrEqualTo(0)) {
            throw new BadRequestException("Payment is already fully refunded");
          }
          const amount =
            dto.amount === undefined
              ? refundable
              : new Prisma.Decimal(dto.amount);
          if (amount.lessThanOrEqualTo(0) || amount.greaterThan(refundable)) {
            throw new BadRequestException(
              "Qaytarish summasi to'lov qoldig'idan oshib ketdi",
            );
          }
          const refund = await recordCashRefund(tx, {
            payment: payment as RefundablePayment,
            branchId: payment.order.branchId,
            shiftId: lockedShift.id,
            employeeId,
            createdById: user.id,
            tenantId,
            amount,
            reason,
            idempotencyKey: dto.idempotencyKey,
          });

          const currentPayments = await tx.payment.findMany({
            where: { orderId: payment.orderId },
            include: { refunds: true },
          });
          const successfulPayments = currentPayments.filter(
            (row) =>
              this.isSuccessfulPayment(row.status) ||
              row.status === PaymentStatus.PARTIALLY_REFUNDED,
          );
          const remainingPaid = successfulPayments.reduce(
            (total, row) =>
              total
                .add(row.amount)
                .sub(
                  row.refunds.reduce(
                    (refundTotal, item) => refundTotal.add(item.amount),
                    new Prisma.Decimal(0),
                  ),
                ),
            new Prisma.Decimal(0),
          );
          const hasRefunds = currentPayments.some(
            (row) => row.refunds.length > 0,
          );
          await tx.order.update({
            where: { id: payment.orderId },
            data: {
              paymentStatus:
                hasRefunds && remainingPaid.isZero()
                  ? PaymentStatus.REFUNDED
                  : remainingPaid.greaterThanOrEqualTo(payment.order.total)
                    ? PaymentStatus.PAID
                    : PaymentStatus.PENDING,
            },
          });
          return refund;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await executeRefund();
      } catch (error) {
        if (isRetryableTransactionConflict(error) && attempt < 2) continue;
        throw error;
      }
    }

    throw new BadRequestException("Refund could not be completed");
  }

  private assertRefundShiftAccess(
    user: AuthenticatedUser,
    employeeId: string,
    shiftEmployeeId: string,
  ): void {
    if (
      shiftEmployeeId !== employeeId &&
      !hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
    ) {
      throw new ForbiddenException(
        "Cannot refund using another employee's shift",
      );
    }
  }

  private requirePaymentMethodCode(code: string | undefined): string {
    if (!code) {
      throw new BadRequestException(
        "paymentMethodId or paymentMethodCode is required",
      );
    }

    return code.toUpperCase();
  }

  private async resolvePaymentMethod(
    tx: Prisma.TransactionClient,
    branchId: string,
    tender: PaymentTenderDto | NormalizedPaymentTender,
  ) {
    let code: string;

    if (tender.paymentMethodId) {
      const requestedMethod = await tx.paymentMethod.findFirst({
        where: {
          id: tender.paymentMethodId,
          OR: [{ branchId }, { branchId: null }],
        },
        select: { code: true },
      });
      if (!requestedMethod) {
        throw new NotFoundException("Active payment method not found");
      }
      code = requestedMethod.code;
    } else {
      code = this.requirePaymentMethodCode(tender.paymentMethodCode);
    }

    return resolveBranchPaymentMethod(tx, branchId, code);
  }

  private isSuccessfulPayment(status: PaymentStatus): boolean {
    return status === PaymentStatus.SUCCESS || status === PaymentStatus.PAID;
  }

  private normalizeTenders(
    payments: PaymentTenderDto[],
  ): NormalizedPaymentTender[] {
    return payments.map((payment) => {
      const amount = new Prisma.Decimal(payment.amount);

      if (amount.lessThanOrEqualTo(0)) {
        throw new BadRequestException(
          "Payment amount must be greater than zero",
        );
      }

      const normalized: NormalizedPaymentTender = { amount };

      if (payment.paymentMethodId) {
        normalized.paymentMethodId = payment.paymentMethodId;
      }

      if (payment.paymentMethodCode) {
        normalized.paymentMethodCode = payment.paymentMethodCode.toUpperCase();
      }

      if (payment.transactionId) {
        normalized.transactionId = payment.transactionId;
      }

      return normalized;
    });
  }

  private createRequestHash(
    dto: ProcessOrderPaymentDto,
    status: PaymentStatus,
    reference: string | undefined,
    employeeId: string,
  ): string {
    const normalized = {
      orderId: dto.orderId,
      shiftId: dto.shiftId ?? null,
      status,
      reference: reference ?? null,
      employeeId,
      payments: this.normalizeTenders(dto.payments).map((payment) => ({
        paymentMethodId: payment.paymentMethodId ?? null,
        paymentMethodCode: payment.paymentMethodCode ?? null,
        amount: payment.amount.toFixed(2),
        transactionId: payment.transactionId ?? null,
      })),
    };

    return createHash("sha256")
      .update(JSON.stringify(normalized))
      .digest("hex");
  }

  private async resolveExistingOperation(
    tx: Prisma.TransactionClient,
    operation: {
      id: string;
      orderId: string;
      requestHash: string;
      status: string;
    },
    requestHash: string,
  ) {
    if (operation.requestHash !== requestHash) {
      throw new BadRequestException(
        "Idempotency key was already used with a different payload",
      );
    }

    if (operation.status !== "COMPLETED") {
      throw new BadRequestException("Payment operation is already in progress");
    }

    return this.buildOperationResult(tx, operation.id, operation.orderId);
  }

  private async resolveExistingOperationByKey(
    idempotencyKey: string,
    requestHash: string,
    tenantId: string,
    user: AuthenticatedUser,
    employeeId: string,
  ) {
    const operation = await this.prisma.paymentOperation.findFirst({
      where: { idempotencyKey, order: { branch: { tenantId } } },
      include: { order: { select: { branchId: true } } },
    });

    if (!operation) {
      throw new BadRequestException("Payment operation could not be resolved");
    }

    resolveBranchScope(user, operation.order.branchId);
    const activeEmployee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        branchId: operation.order.branchId,
        status: "ACTIVE",
      },
      select: { id: true },
    });
    if (!activeEmployee) {
      throw new ForbiddenException("Employee is not active in this branch");
    }

    if (operation.requestHash !== requestHash) {
      throw new BadRequestException(
        "Idempotency key was already used with a different payload",
      );
    }

    if (operation.status !== "COMPLETED") {
      throw new BadRequestException("Payment operation is already in progress");
    }

    return this.prisma.$transaction((tx) =>
      this.buildOperationResult(tx, operation.id, operation.orderId),
    );
  }

  private async buildOperationResult(
    tx: Prisma.TransactionClient,
    operationId: string,
    orderId: string,
  ) {
    return {
      operation: await tx.paymentOperation.findUnique({
        where: { id: operationId },
        select: {
          id: true,
          idempotencyKey: true,
          status: true,
          completedAt: true,
        },
      }),
      payments: await tx.payment.findMany({
        where: { paymentOperationId: operationId },
        include: {
          method: true,
          order: true,
          acceptedBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { operationTenderIndex: "asc" },
      }),
      order: await tx.order.findUnique({
        where: { id: orderId },
        include: {
          table: true,
          payments: { include: { method: true } },
          receipts: true,
        },
      }),
    };
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    );
  }

  /**
   * P2002 aynan berilgan ustun bo'yicha ko'tarilganmi.
   *
   * MUAMMO (PHASE 6 H4b). `createPayment` ning `catch` bloki HAR QANDAY P2002
   * ni "idempotency kaliti allaqachon ishlatilgan" deb talqin qilardi. Bir xil
   * tranzaksiya ichida `receiptNumber` ham yaratiladi va u ham `@unique` —
   * ya'ni chek raqami to'qnashuvi idempotency to'qnashuvi deb o'qilardi.
   * Natija: tranzaksiya bekor bo'lgani uchun `paymentOperation` qatori ham
   * yo'q edi va kassir "Payment operation could not be resolved" xatosini
   * ko'rardi — sababi bilan hech qanday aloqasi yo'q xabar.
   *
   * Prisma ustun nomini `meta.target` da beradi; u massiv ham, satr ham
   * bo'lishi mumkin, shuning uchun ikkalasi ham qo'llab-quvvatlanadi.
   */
  private isUniqueConstraintErrorOn(error: unknown, column: string): boolean {
    if (!this.isUniqueConstraintError(error)) {
      return false;
    }

    const target = (error as Prisma.PrismaClientKnownRequestError).meta?.target;

    if (Array.isArray(target)) {
      return target.includes(column);
    }

    if (typeof target === "string") {
      return target.includes(column);
    }

    // Ustun nomi aniqlanmasa idempotency yo'liga tushmaymiz: noto'g'ri talqin
    // qilishdan ko'ra xatoni ochiq ko'tarish xavfsizroq.
    return false;
  }

  private async assertEmployeeInBranch(
    tx: Prisma.TransactionClient,
    employeeId: string,
    branchId: string,
  ): Promise<void> {
    const employee = await tx.employee.findFirst({
      where: { id: employeeId, branchId, status: "ACTIVE" },
    });

    if (!employee) {
      throw new ForbiddenException("Employee is not active in this branch");
    }
  }

  private async assertOpenShift(
    tx: Prisma.TransactionClient,
    shiftId: string,
    branchId: string,
    employeeId: string,
  ): Promise<void> {
    const shift = await tx.shift.findFirst({
      where: {
        id: shiftId,
        branchId,
        employeeId,
        status: "OPEN",
      },
    });

    if (!shift) {
      throw new BadRequestException(
        "Open shift not found for this employee and branch",
      );
    }
    const locked = await tx.shift.updateMany({
      where: { id: shiftId, branchId, employeeId, status: "OPEN" },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) {
      throw new BadRequestException(
        "Open shift not found for this employee and branch",
      );
    }
  }
}
