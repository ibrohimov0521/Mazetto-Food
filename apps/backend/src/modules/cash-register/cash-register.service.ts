import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  CashTransactionType,
  OrderItemStatus,
  OrderStatus,
  PaymentStatus,
  RevenueRecordSource,
  Prisma,
  ShiftStatus,
} from "@prisma/client";
import { resolveBranchScope } from "../../common/auth/access-scope";
import { hasPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveRestaurantTenantId } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { normalizePaginationOffset } from "../../common/utils/pagination-offset";
import { PrismaService } from "../../prisma/prisma.service";
import type {
  CloseShiftDto,
  CreateCashTransactionDto,
  CreateCashTransferDto,
  OpenShiftDto,
} from "../shifts/dto/shift.dto";
import { ShiftsService } from "../shifts/shifts.service";
import { countOrdersForShifts } from "../shifts/shift-order-count";
import { readLiveShiftPaymentTotals, shiftOrderPaymentFilter, SHIFT_PAYMENT_SORT_ORDER } from "../shifts/shift-payment-report";
import { calculateCashBalance } from "./cash-balance";

@Injectable()
export class CashRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shiftsService: ShiftsService,
  ) {}

  async getCurrentShift(user: AuthenticatedUser) {
    const employeeId = this.requireEmployee(user);
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    return this.prisma.$transaction(
      async (tx) => {
        const shift = await tx.shift.findFirst({
          where: {
            employeeId,
            status: ShiftStatus.OPEN,
            branch: { tenantId },
          },
          include: {
            branch: true,
            employee: true,
            cashTransactions: {
              orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
              take: 50,
            },
            outgoingCashTransfers: {
              orderBy: { createdAt: "desc" },
              take: 100,
              include: {
                toShift: {
                  select: {
                    employee: { select: { firstName: true, lastName: true } },
                  },
                },
              },
            },
          },
          orderBy: { openedAt: "desc" },
        });

        if (!shift) {
          return null;
        }

        const cashTransactionTotals = await tx.cashTransaction.groupBy({
              by: ["type"],
              where: { shiftId: shift.id, branchId: shift.branchId },
              _sum: { amount: true },
              _count: { _all: true },
            });
        const cashSales = await tx.revenueRecord.aggregate({
              where: {
                shiftId: shift.id,
                branchId: shift.branchId,
                payment: { method: { code: "CASH" } },
              },
              _sum: { amount: true },
            });
        const shiftOrders = await tx.order.findMany({
              where: {
                branchId: shift.branchId,
                OR: [
                  { shiftId: shift.id },
                  {
                    revenueRecords: {
                      some: {
                        shiftId: shift.id,
                        branchId: shift.branchId,
                      },
                    },
                  },
                ],
              },
              select: { id: true },
              orderBy: { id: "asc" },
            });
        const shiftOrderIds = shiftOrders.map(({ id }) => id);
        const reportTotals = await readLiveShiftPaymentTotals(tx, shift);

        return {
          ...shift,
          cashTransactions: shift.cashTransactions.filter(
            (transaction) => transaction.branchId === shift.branchId,
          ),
          outgoingCashTransfers: shift.outgoingCashTransfers.filter(
            (transfer) => transfer.branchId === shift.branchId,
          ),
          revenueRecords: shiftOrderIds.map((orderId) => ({ orderId })),
          ...reportTotals,
          ...this.calculateShiftSummary(
            shift.openingBalance,
            cashTransactionTotals,
            cashSales._sum.amount,
            shiftOrderIds.length,
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  getCourierShift(user: AuthenticatedUser) {
    return this.shiftsService.getCurrentCourierShift(user);
  }

  openCourierShift(
    dto: OpenShiftDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    return this.shiftsService.openCourierShift(dto, user, context);
  }

  createCashTransfer(
    dto: CreateCashTransferDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    return this.shiftsService.createCashTransfer(dto, user, context);
  }

  listTransferReceivers(user: AuthenticatedUser) {
    return this.shiftsService.listCashTransferReceivers(user);
  }

  listPendingTransfers(user: AuthenticatedUser) {
    return this.shiftsService.listPendingCashTransfers(user);
  }

  getTransferDetail(id: string, user: AuthenticatedUser) {
    return this.shiftsService.getCashTransferDetail(id, user);
  }

  acceptTransfer(
    id: string,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string; countedAmount?: number },
  ) {
    return this.shiftsService.acceptCashTransfer(id, user, context);
  }

  recordTransferVariance(
    id: string,
    user: AuthenticatedUser,
    context: { idempotencyKey?: string; correlationId?: string; countedAmount?: number },
  ) {
    return this.shiftsService.acceptCashTransfer(id, user, { ...context, recordVarianceOnly: true });
  }

  rejectTransfer(
    id: string,
    reason: string | undefined,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    return this.shiftsService.rejectCashTransfer(id, reason, user, context);
  }

  openShift(
    dto: OpenShiftDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    return this.shiftsService.openShift(dto, user, context);
  }

  closeShift(
    id: string,
    dto: CloseShiftDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    return this.shiftsService.closeShift(id, dto, user, context);
  }

  createCashTransaction(
    id: string,
    dto: CreateCashTransactionDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    return this.shiftsService.createCashTransaction(id, dto, user, context);
  }

  async getTransactions(
    shiftId: string,
    query: { limit?: string; offset?: string },
    user: AuthenticatedUser,
  ) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const shift = await this.prisma.shift.findFirst({
      where: { id: shiftId, branch: { tenantId } },
      select: { branchId: true, employeeId: true },
    });

    if (!shift) {
      return { items: [], total: 0 };
    }

    resolveBranchScope(user, shift.branchId);
    this.assertCanViewShift(user, shift.employeeId);

    const where = { shiftId, branchId: shift.branchId };
    const pageQuery: Prisma.CashTransactionFindManyArgs = {
      where,
      include: {
        employee: true,
        payment: { include: { method: true } },
        order: true,
      },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    };

    // Older POS clients request this endpoint without page parameters and
    // expect the original array response.
    const paginationRequested =
      query.limit !== undefined || query.offset !== undefined;
    if (!paginationRequested) {
      return this.prisma.cashTransaction.findMany({
        ...pageQuery,
        take: 200,
      });
    }

    const [items, total] = await Promise.all([
      this.prisma.cashTransaction.findMany({
        ...pageQuery,
        skip: this.parseOffset(query.offset),
        take: this.parseLimit(query.limit),
      }),
      this.prisma.cashTransaction.count({ where }),
    ]);

    return { items, total };
  }

  async getCurrentShiftOrders(
    query: {
      status?: string;
      search?: string;
      limit?: string;
      offset?: string;
    },
    user: AuthenticatedUser,
  ) {
    const employeeId = this.requireEmployee(user);
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const shift = await this.prisma.shift.findFirst({
      where: {
        employeeId,
        status: ShiftStatus.OPEN,
        branch: { tenantId },
      },
      orderBy: { openedAt: "desc" },
      select: { id: true, branchId: true, employeeId: true },
    });

    if (!shift) {
      return [];
    }

    resolveBranchScope(user, shift.branchId);
    this.assertCanViewShift(user, shift.employeeId);

    const status = this.toOrderStatus(query.status);
    const search = query.search?.trim();
    return this.prisma.order.findMany({
      where: {
        AND: [
          {
            OR: [
              { shiftId: shift.id },
              {
                revenueRecords: {
                  some: {
                    shiftId: shift.id,
                    branchId: shift.branchId,
                  },
                },
              },
            ],
          },
        ],
        branchId: shift.branchId,
        branch: { tenantId },
        ...(status ? { status } : {}),
        ...(search
          ? {
              OR: [
                { orderNumber: { contains: search, mode: "insensitive" } },
                {
                  displayOrderNumber: { contains: search, mode: "insensitive" },
                },
                { customerName: { contains: search, mode: "insensitive" } },
                { customerPhone: { contains: search, mode: "insensitive" } },
                {
                  items: {
                    some: {
                      productName: { contains: search, mode: "insensitive" },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        statusHistory: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            fromStatus: true,
            toStatus: true,
            reason: true,
            createdAt: true,
            changedByEmployee: {
              select: {
                firstName: true,
                lastName: true,
                employeeCode: true,
              },
            },
            changedByUser: {
              select: { displayName: true, email: true },
            },
          },
        },
        items: { orderBy: { createdAt: "asc" } },
        payments: {
          include: {
            method: true,
            refunds: {
              select: {
                id: true,
                orderItemId: true,
                amount: true,
                reason: true,
                createdAt: true,
              },
              orderBy: { createdAt: "asc" },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: this.parseOffset(query.offset),
      take: this.parseLimit(query.limit),
    });
  }

  async listOwnShifts(
    query: { limit?: string; offset?: string },
    user: AuthenticatedUser,
  ) {
    const employeeId = this.requireEmployee(user);
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);

    const shifts = await this.prisma.shift.findMany({
      where: { employeeId, branch: { tenantId } },
      select: {
        id: true,
        branchId: true,
        shiftNumber: true,
        status: true,
        openedAt: true,
        closedAt: true,
        openingBalance: true,
        closingBalance: true,
        expectedCash: true,
        cashDifference: true,
        salesTotal: true,
        cashTotal: true,
        terminalTotal: true,
        clickTotal: true,
        paymeTotal: true,
        familiarTotal: true,
        otherPaymentTotal: true,
        branch: { select: { id: true, name: true } },
      },
      orderBy: { openedAt: "desc" },
      skip: this.parseOffset(query.offset),
      take: this.parseLimit(query.limit),
    });
    const orderCounts = await countOrdersForShifts(
      this.prisma,
      shifts.map((shift) => shift.id),
    );
    const openShifts = shifts.filter(
      (shift) => shift.status === ShiftStatus.OPEN,
    );
    const cashTransactionTotals = openShifts.length
      ? await this.prisma.cashTransaction.groupBy({
          by: ["shiftId", "type"],
          where: {
            OR: openShifts.map((shift) => ({
              shiftId: shift.id,
              branchId: shift.branchId,
            })),
          },
          _sum: { amount: true },
          _count: { _all: true },
        })
      : [];
    const totalsByShift = new Map<string, typeof cashTransactionTotals>();
    for (const total of cashTransactionTotals) {
      const totals = totalsByShift.get(total.shiftId) ?? [];
      totals.push(total);
      totalsByShift.set(total.shiftId, totals);
    }

    return shifts.map((shift) => ({
      ...shift,
      orderCount: orderCounts.get(shift.id) ?? 0,
      currentCash:
        shift.status === ShiftStatus.OPEN
          ? this.calculateShiftSummary(
              shift.openingBalance,
              totalsByShift.get(shift.id) ?? [],
              null,
              orderCounts.get(shift.id) ?? 0,
            ).currentBalance
          : null,
    }));
  }

  async getShiftHistoryDetail(shiftId: string, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const shift = await this.prisma.shift.findFirst({
      where: { id: shiftId, branch: { tenantId } },
      select: {
        id: true,
        employeeId: true,
        branchId: true,
        shiftNumber: true,
        status: true,
        openedAt: true,
        closedAt: true,
        openingBalance: true,
        closingBalance: true,
        expectedCash: true,
        cashDifference: true,
        salesTotal: true,
        cashTotal: true,
        terminalTotal: true,
        clickTotal: true,
        paymeTotal: true,
        familiarTotal: true,
        otherPaymentTotal: true,
        branch: { select: { id: true, name: true } },
        employee: { select: { firstName: true, lastName: true } },
      },
    });
    if (!shift) throw new NotFoundException("Shift not found");

    resolveBranchScope(user, shift.branchId);
    if (
      shift.employeeId !== user.employeeId &&
      !hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
    ) {
      throw new ForbiddenException("Cannot access another employee shift");
    }

    const [orderCounts, reportTotals] = await Promise.all([
      countOrdersForShifts(this.prisma, [shift.id]),
      shift.status === ShiftStatus.OPEN ? readLiveShiftPaymentTotals(this.prisma, shift) : null,
    ]);
    return {
      ...shift,
      ...reportTotals,
      orderCount: orderCounts.get(shift.id) ?? 0,
    };
  }

  async getShiftProductSales(shiftId: string, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const shift = await this.prisma.shift.findFirst({
      where: { id: shiftId, branch: { tenantId } },
      select: { id: true, branchId: true, employeeId: true },
    });
    if (!shift) throw new NotFoundException("Shift not found");

    resolveBranchScope(user, shift.branchId);
    if (
      shift.employeeId !== user.employeeId &&
      !hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
    ) {
      throw new ForbiddenException("Cannot access another employee shift");
    }

    const saleRevenue = {
      branchId: shift.branchId,
      source: RevenueRecordSource.ORDER,
      paymentId: { not: null },
    };
    // Aggregate physical quantities once per line even with split tenders.
    // Use the sale's collecting shift; older orders without a sale ledger
    // keep their direct shift attribution.
    const groups = await this.prisma.orderItem.groupBy({
      by: ["productName"],
      where: {
        status: OrderItemStatus.ACTIVE,
        order: {
          tenantId,
          branchId: shift.branchId,
          status: { not: OrderStatus.CANCELLED },
          paymentStatus: { in: [PaymentStatus.PAID, PaymentStatus.SUCCESS, PaymentStatus.PARTIALLY_REFUNDED] },
          OR: [
            { revenueRecords: { some: { ...saleRevenue, shiftId: shift.id } } },
            { shiftId: shift.id, revenueRecords: { none: saleRevenue } },
          ],
        },
      },
      _sum: { quantity: true },
      orderBy: [{ _sum: { quantity: "desc" } }, { productName: "asc" }],
    });
    return groups.flatMap(({ productName, _sum }) =>
      _sum.quantity?.greaterThan(0)
        ? [{ productName, quantity: _sum.quantity.toString() }]
        : [],
    );
  }

  async getShiftOrders(
    shiftId: string,
    query: {
      status?: string;
      search?: string;
      sort?: string;
      paymentMethod?: string;
      limit?: string;
      offset?: string;
    },
    user: AuthenticatedUser,
  ) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const shift = await this.prisma.shift.findFirst({
      where: { id: shiftId, branch: { tenantId } },
      select: { id: true, branchId: true, employeeId: true },
    });
    if (!shift) return [];

    resolveBranchScope(user, shift.branchId);
    if (
      shift.employeeId !== user.employeeId &&
      !hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
    ) {
      throw new ForbiddenException("Cannot access another employee shift");
    }

    const status = this.toOrderStatus(query.status);
    const normalizedSearch = typeof query.search === "string" ? query.search.trim().slice(0, 120) : "";
    const exactNumber = /^#[^\s]+$/.test(normalizedSearch);
    const search = exactNumber ? normalizedSearch.slice(1) : normalizedSearch;
    const paymentFilter = query.paymentMethod ? shiftOrderPaymentFilter(shift, query.paymentMethod) : null;
    if (query.paymentMethod && !paymentFilter) throw new BadRequestException("To'lov turi noto'g'ri");
    const options = {
      where: {
        AND: [
          {
            OR: [
              { shiftId: shift.id },
              {
                revenueRecords: {
                  some: {
                    shiftId: shift.id,
                    branchId: shift.branchId,
                  },
                },
              },
            ],
          },
          ...(paymentFilter ? [paymentFilter] : []),
        ],
        branchId: shift.branchId,
        branch: { tenantId },
        ...(status ? { status } : {}),
        ...(search && exactNumber
          ? { OR: [
              { orderNumber: { equals: search, mode: "insensitive" } },
              { displayOrderNumber: { equals: search, mode: "insensitive" } },
            ] }
          : search
          ? {
              OR: [
                { orderNumber: { contains: search, mode: "insensitive" } },
                {
                  displayOrderNumber: { contains: search, mode: "insensitive" },
                },
                { customerName: { contains: search, mode: "insensitive" } },
                { customerPhone: { contains: search, mode: "insensitive" } },
                {
                  items: {
                    some: {
                      productName: { contains: search, mode: "insensitive" },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        statusHistory: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            fromStatus: true,
            toStatus: true,
            reason: true,
            createdAt: true,
            changedByEmployee: {
              select: { firstName: true, lastName: true, employeeCode: true },
            },
            changedByUser: { select: { displayName: true, email: true } },
          },
        },
        items: { orderBy: { createdAt: "asc" } },
        payments: {
          include: {
            method: true,
            refunds: {
              select: {
                id: true,
                orderItemId: true,
                amount: true,
                reason: true,
                createdAt: true,
              },
              orderBy: { createdAt: "asc" },
            },
          },
          orderBy: { createdAt: "asc" },
        },
        revenueRecords: {
          where: { shiftId: shift.id, branchId: shift.branchId, source: "ORDER", paymentId: { not: null } },
          select: { paymentId: true },
        },
        cashTransactions: {
          where: { shiftId: shift.id, branchId: shift.branchId, type: CashTransactionType.SALE },
          select: { id: true },
          take: 1,
        },
        receipts: {
          where: { documentType: "RECEIPT" },
          select: { id: true, receiptNumber: true, printed: true },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy:
        query.sort === "amount-high"
          ? [{ total: "desc" }, { id: "desc" }]
          : query.sort === "amount-low"
            ? [{ total: "asc" }, { id: "asc" }]
            : query.sort === "oldest"
              ? [{ createdAt: "asc" }, { id: "asc" }]
              : [{ createdAt: "desc" }, { id: "desc" }],
    } satisfies Prisma.OrderFindManyArgs;
    const take = this.parseLimit(query.limit);
    let skip = this.parseOffset(query.offset);
    if (query.sort !== "payment-method") {
      return this.prisma.order.findMany({ ...options, skip, take });
    }

    // A split tender belongs to its first matching bucket, so pages never
    // duplicate orders. Count only when skipping a bucket.
    return this.prisma.$transaction(async (tx) => {
      const filters = SHIFT_PAYMENT_SORT_ORDER.map((method) => shiftOrderPaymentFilter(shift, method)!);
      const readBucket = (where: Prisma.OrderWhereInput, skip: number, take: number) =>
        tx.order.findMany({ ...options, where, skip, take });
      const pages: Awaited<ReturnType<typeof readBucket>> = [];
      for (let i = 0; i <= filters.length && pages.length < take; i += 1) {
        const prev = filters.slice(0, i);
        const current = filters[i];
        const where: Prisma.OrderWhereInput = {
          AND: [
            options.where,
            ...(current ? [current] : []),
            ...(prev.length ? [{ NOT: { OR: prev } }] : []),
          ],
        };
        if (skip > 0) {
          const count = await tx.order.count({ where });
          if (skip >= count) {
            skip -= count;
            continue;
          }
        }
        pages.push(...await readBucket(where, skip, take - pages.length));
        skip = 0;
      }
      return pages;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private calculateShiftSummary(
    openingBalance: Prisma.Decimal,
    transactionTotals: {
      type: CashTransactionType;
      _sum: { amount: Prisma.Decimal | null };
      _count: { _all: number };
    }[],
    cashSalesAmount: Prisma.Decimal | null,
    orderCount: number,
  ) {
    const currentBalance = calculateCashBalance(
      openingBalance,
      transactionTotals
        .filter((group) => group._count._all > 0)
        .map(({ type, _sum }) => ({
          type,
          amount: _sum.amount ?? new Prisma.Decimal(0),
        })),
    );
    const cashSales = cashSalesAmount ?? new Prisma.Decimal(0);

    return {
      currentBalance,
      expectedCash: currentBalance,
      cashSales,
      orderCount,
    };
  }

  private requireEmployee(user: AuthenticatedUser): string {
    if (!user.employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    return user.employeeId;
  }

  private assertCanViewShift(
    user: AuthenticatedUser,
    shiftEmployeeId: string,
  ): void {
    if (
      shiftEmployeeId === user.employeeId ||
      hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
    ) {
      return;
    }

    throw new ForbiddenException("Cannot access another employee shift");
  }

  private toOrderStatus(status?: string): OrderStatus | undefined {
    return Object.values(OrderStatus).includes(status as OrderStatus)
      ? (status as OrderStatus)
      : undefined;
  }

  private parseLimit(value?: string): number {
    const parsed = Number(value ?? 50);
    return Number.isFinite(parsed)
      ? Math.min(100, Math.max(1, Math.trunc(parsed)))
      : 50;
  }

  private parseOffset(value?: string): number {
    return normalizePaginationOffset(value);
  }
}
