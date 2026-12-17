import { ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma, ShiftStatus } from "@prisma/client";
import { PERMISSIONS } from "../../common/auth/permissions";
import { assertPermission } from "../../common/auth/authorization";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { PrismaService } from "../../prisma/prisma.service";
import { writeAuditLog } from "../audit/audit-write";
import { adminArchiveEligibility } from "../orders/order-admin-archive";

async function readArchiveState(tx: Prisma.TransactionClient, user: AuthenticatedUser, id: string) {
  assertPermission(user, PERMISSIONS.ADMIN_ACCESS);
  assertPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH);
  assertPermission(user, PERMISSIONS.ORDER_VIEW);
  assertPermission(user, PERMISSIONS.ORDER_UPDATE);
  const { branchId, tenantId } = await resolveRestaurantScope(tx, user);
  const shift = await tx.shift.findFirst({
    where: { id, branch: { tenantId }, ...(branchId ? { branchId } : {}) },
    select: { branchId: true, status: true, adminArchivedAt: true },
  });
  if (!shift) throw new NotFoundException("Smena topilmadi.");
  if (shift.status !== ShiftStatus.CLOSED) {
    throw new ConflictException("Avval smenani yoping.");
  }

  const archived = Boolean(shift.adminArchivedAt);
  // An explicit owner takes precedence. Legacy orders with no owner qualify
  // only when their same-branch revenue records identify a single shift.
  const linked: Prisma.OrderWhereInput = {
    tenantId,
    branchId: shift.branchId,
    OR: [
      { shiftId: id },
      {
        shiftId: null,
        revenueRecords: {
          some: { branchId: shift.branchId, shiftId: id, source: "ORDER" },
          none: { branchId: shift.branchId, shiftId: { not: id }, source: "ORDER" },
        },
      },
    ],
  };
  const affected: Prisma.OrderWhereInput = archived
    ? { tenantId, branchId: shift.branchId, adminArchivedByShiftId: id }
    : { AND: [linked, adminArchiveEligibility], adminArchivedAt: null };
  const [affectedOrderCount, blockedOrderCount] = await Promise.all([
    tx.order.count({ where: affected }),
    archived
      ? 0
      : tx.order.count({ where: { AND: [linked, { NOT: adminArchiveEligibility }] } }),
  ]);
  return { tenantId, archived, affected, affectedOrderCount, blockedOrderCount };
}

export function previewShiftArchive(prisma: PrismaService, user: AuthenticatedUser, id: string) {
  return prisma.$transaction(async (tx) => {
    const { archived, affectedOrderCount, blockedOrderCount } = await readArchiveState(tx, user, id);
    return { archived, affectedOrderCount, blockedOrderCount };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

const staleArchiveMessage = "Smena ma’lumotlari o‘zgardi. Oynani qayta ochib, buyurtmalar sonini tekshiring.";

export async function setShiftArchived(
  prisma: PrismaService,
  user: AuthenticatedUser,
  id: string,
  archived: boolean,
  expectedOrderCount: number,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const state = await readArchiveState(tx, user, id);
      if (state.archived === archived) return { updatedOrderCount: 0 };
      if (state.blockedOrderCount) {
        throw new ConflictException("Smenada yakunlanmagan yoki to‘lanmagan buyurtmalar bor. Avval ularni yakunlang.");
      }
      if (state.affectedOrderCount !== expectedOrderCount) {
        throw new ConflictException(staleArchiveMessage);
      }

      const archiveAt = archived ? new Date() : null;
      const { count } = await tx.order.updateMany({
        where: state.affected,
        data: {
          adminArchivedAt: archiveAt,
          adminArchivedByUserId: archived ? user.id : null,
          adminArchivedByShiftId: archived ? id : null,
        },
      });
      if (count !== expectedOrderCount) throw new ConflictException(staleArchiveMessage);
      await tx.shift.update({ where: { id }, data: { adminArchivedAt: archiveAt } });
      await writeAuditLog(tx, {
        userId: user.id,
        tenantId: state.tenantId,
        action: archived ? "SHIFT_ARCHIVED" : "SHIFT_RESTORED",
        entity: "Shift",
        entityId: id,
        metadata: { orderCount: count },
      });
      return { updatedOrderCount: count };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new ConflictException(staleArchiveMessage);
    }
    throw error;
  }
}
