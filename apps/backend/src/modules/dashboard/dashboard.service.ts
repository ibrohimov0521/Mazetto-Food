import { Injectable, Logger } from "@nestjs/common";
import { OrderStatus, PaymentStatus, Prisma, ShiftStatus, ShiftType } from "@prisma/client";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { resolveRestaurantScope, resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import { assertPermission, hasPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { PrismaService } from "../../prisma/prisma.service";
import { resolveReportRange } from "../reports/report-range";

type OperationalMetric = "openOrders" | "failedPrints" | "lowStock" | "cashDifferences" | "activeCouriers";

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getOperations(user: AuthenticatedUser, requestedBranchId?: string) {
    assertPermission(user, PERMISSIONS.ADMIN_ACCESS);
    assertPermission(user, PERMISSIONS.DASHBOARD_VIEW);
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user, requestedBranchId);
    const branch = { tenantId, ...(branchId ? { id: branchId } : {}) };
    const { from, to } = resolveReportRange({});
    const counts: Partial<Record<OperationalMetric, number | null>> = {};

    const jobs: Promise<void>[] = [];
    const metric = (key: OperationalMetric, permission: string, count: () => Promise<number | null>) => {
      if (!hasPermission(user, permission)) return;
      jobs.push(count().then((value) => { counts[key] = value; }).catch(() => {
        this.logger.warn("Dashboard count unavailable: " + key);
        counts[key] = null;
      }));
    };
    const feature = async (code: "INVENTORY" | "DELIVERY") => Boolean(user.tenantId &&
      (await this.prisma.tenantFeature.findUnique({
        where: { tenantId_code: { tenantId, code } },
        select: { isEnabled: true },
      }))?.isEnabled);

    metric("openOrders", PERMISSIONS.ORDER_VIEW, () => this.prisma.order.count({
      where: { branch, status: { in: ["NEW", "CONFIRMED", "PREPARING", "READY"] } },
    }));
    metric("failedPrints", PERMISSIONS.RECEIPT_VIEW, () => this.prisma.printJob.count({
      where: { branch, status: "DEAD_LETTER" },
    }));
    metric("lowStock", PERMISSIONS.INVENTORY_VIEW, async () => {
      if (!await feature("INVENTORY")) return null;
      // Ingredients use the legacy single-tenant catalog, as in InventoryService.
      if (await resolveSoleActiveTenantId(this.prisma) !== tenantId) return null;
      const rows = await this.prisma.$queryRaw<{ count: bigint }[]>`
        SELECT COUNT(*) AS count
        FROM stock s
        JOIN warehouses w ON w.id = s."warehouseId"
        JOIN branches b ON b.id = w."branchId"
        JOIN ingredients i ON i.id = s."ingredientId"
        WHERE b."tenantId" = ${tenantId}
          ${branchId ? Prisma.sql`AND b.id = ${branchId}` : Prisma.empty}
          AND w."isActive" = TRUE AND i."isActive" = TRUE
          AND (s.quantity <= 0 OR s.quantity <= i."minimumStock")
      `;
      return rows[0] ? Number(rows[0].count) : null;
    });
    metric("cashDifferences", PERMISSIONS.SHIFT_VIEW_BRANCH, () => this.prisma.shift.count({
      where: {
        branch, type: ShiftType.CASHIER, status: ShiftStatus.CLOSED,
        adminArchivedAt: null, closedAt: { gte: from, lte: to },
        OR: [{ cashDifference: { gt: 0 } }, { cashDifference: { lt: 0 } }],
      },
    }));
    metric("activeCouriers", PERMISSIONS.COURIER_MANAGE, async () => {
      if (!await feature("DELIVERY")) return null;
      return this.prisma.employee.count({
        where: {
          branch, status: "ACTIVE",
          user: { roles: { some: { role: { code: "COURIER" } } } },
          servedOrders: { some: { branch, type: "DELIVERY", status: { notIn: ["COMPLETED", "CANCELLED"] } } },
        },
      });
    });
    await Promise.all(jobs);
    return { counts };
  }

  async getSummary(user: AuthenticatedUser, requestedBranchId?: string) {
    const { from, to } = resolveReportRange({});
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      requestedBranchId,
    );

    const [revenue, ordersCount, activeShifts] = await Promise.all([
      this.prisma.payment.aggregate({
        where: {
          status: {
            in: [
              PaymentStatus.PAID,
              PaymentStatus.SUCCESS,
              PaymentStatus.PARTIALLY_REFUNDED,
            ],
          },
          paidAt: { gte: from, lte: to },
          order: {
            branch: { tenantId },
            ...(branchId ? { branchId } : {}),
          },
        },
        _sum: { amount: true },
      }),
      this.prisma.order.count({
        where: {
          createdAt: { gte: from, lte: to },
          status: { not: OrderStatus.CANCELLED },
          branch: { tenantId },
          ...(branchId ? { branchId } : {}),
        },
      }),
      this.prisma.shift.count({
        where: {
          status: ShiftStatus.OPEN,
          branch: { tenantId },
          ...(branchId ? { branchId } : {}),
        },
      }),
    ]);

    const todayRevenue = revenue._sum.amount ?? new Prisma.Decimal(0);

    return {
      todayRevenue,
      todayOrdersCount: ordersCount,
      activeShifts,
      averageOrderValue:
        ordersCount > 0 ? todayRevenue.div(new Prisma.Decimal(ordersCount)) : new Prisma.Decimal(0),
      branchId: branchId ?? null,
      period: { from, to },
    };
  }
}
