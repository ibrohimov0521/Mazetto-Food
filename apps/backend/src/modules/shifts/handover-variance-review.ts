import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { CashTransferStatus, Prisma } from "@prisma/client";
import { assertPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { assertBranchBelongsToActor } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { writeAuditLog } from "../audit/audit-write";

const entity = "CashTransfer";
const counts = ["CASH_TRANSFER_COUNT_SHORTAGE", "CASH_TRANSFER_COUNT_OVERAGE"];
const reviewAction = "CASH_TRANSFER_VARIANCE_REVIEW";
export const varianceDecisions = ["REQUEST_RECOUNT", "REVIEWED"] as const;
type Decision = (typeof varianceDecisions)[number];
const include = {
  fromShift: { include: { employee: { select: { userId: true } } } },
  toShift: { include: { employee: { select: { userId: true } } } },
} satisfies Prisma.CashTransferInclude;
type Transfer = Prisma.CashTransferGetPayload<{ include: typeof include }>;

function details(value: Prisma.JsonValue) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function authorize(user: AuthenticatedUser) {
  assertPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH);
  assertPermission(user, PERMISSIONS.CASH_HANDOVER_FORCE);
}

function independent(
  user: AuthenticatedUser,
  transfer: Transfer,
  original: { id: string; employeeId: string; employee: { userId: string | null } },
  countActor: string | null,
) {
  return ![transfer.createdById, transfer.acceptedById, countActor,
    transfer.fromShift.employee.userId, transfer.toShift?.employee.userId,
    original.employee.userId].includes(user.id)
    && (!user.employeeId || ![transfer.fromShift.employeeId, transfer.toShift?.employeeId,
      original.employeeId].includes(user.employeeId));
}

const chronological = [{ createdAt: "asc" }, { id: "asc" }] satisfies Prisma.AuditLogOrderByWithRelationInput[];

export async function listHandoverVariances(prisma: PrismaService, user: AuthenticatedUser, branchId: string) {
  authorize(user);
  if (typeof branchId !== "string" || !branchId || branchId.length > 100) throw new BadRequestException("Filialni tanlang.");
  const tenantId = await assertBranchBelongsToActor(prisma, user, branchId);
  const evidence = await prisma.auditLog.findMany({
    where: { tenantId, entity, action: { in: counts }, metadata: { path: ["branchId"], equals: branchId } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
  });
  if (!evidence.length) return [];
  const transferIds = evidence.flatMap((row) => row.entityId ? [row.entityId] : []);
  const originalIds = evidence.flatMap((row) => {
    const id = details(row.metadata).receiverShiftId;
    return typeof id === "string" ? [id] : [];
  });
  const [transfers, originalShifts, reviews] = await Promise.all([
    prisma.cashTransfer.findMany({ where: { id: { in: transferIds }, branchId, branch: { tenantId } }, include }),
    prisma.shift.findMany({
      where: { id: { in: originalIds }, branchId },
      select: { id: true, employeeId: true, employee: { select: { userId: true } } },
    }),
    prisma.auditLog.findMany({
      where: { tenantId, entity, entityId: { in: transferIds }, action: reviewAction },
      orderBy: chronological,
    }),
  ]);
  const byTransfer = new Map(transfers.map((row) => [row.id, row]));
  const byOriginal = new Map(originalShifts.map((row) => [row.id, row]));
  return evidence.flatMap((row) => {
    const data = details(row.metadata);
    const transfer = row.entityId ? byTransfer.get(row.entityId) : undefined;
    const original = typeof data.receiverShiftId === "string" ? byOriginal.get(data.receiverShiftId) : undefined;
    if (!transfer || !original || data.fromShiftId !== transfer.fromShiftId) return [];
    const history = reviews.flatMap((entry) => {
      const review = details(entry.metadata);
      return entry.entityId === transfer.id && review.evidenceId === row.id && review.branchId === branchId
        ? [{ decision: review.decision, reason: review.reason, createdAt: entry.createdAt }]
        : [];
    });
    return [{
      id: row.id, transferId: transfer.id, fromShiftNumber: transfer.fromShift.shiftNumber,
      toShiftNumber: transfer.toShift?.shiftNumber ?? null,
      declaredAmount: data.declaredAmount, countedAmount: data.countedAmount,
      varianceAmount: data.varianceAmount, createdAt: row.createdAt,
      status: transfer.status, history,
      canReview: transfer.status === CashTransferStatus.PENDING
        && independent(user, transfer, original, row.userId)
        && !history.some((entry) => entry.decision === "REVIEWED"),
    }];
  });
}

export async function reviewHandoverVariance(
  prisma: PrismaService, user: AuthenticatedUser, evidenceId: string,
  input: { branchId: string; decision: Decision; reason: string },
) {
  authorize(user);
  const reason = input.reason?.trim();
  if (!input.branchId || !varianceDecisions.includes(input.decision) || !reason || reason.length > 500) {
    throw new BadRequestException("Qaror va izohni kiriting (500 belgigacha).");
  }
  return prisma.$transaction(async (tx) => {
    const tenantId = await assertBranchBelongsToActor(tx, user, input.branchId);
    const evidence = await tx.auditLog.findFirst({
      where: { id: evidenceId, tenantId, entity, action: { in: counts },
        metadata: { path: ["branchId"], equals: input.branchId } },
    });
    if (!evidence?.entityId) throw new NotFoundException("Tafovut topilmadi.");
    const transferId = evidence.entityId;
    // Serialize with acceptance/rejection and competing review requests.
    await tx.$queryRaw`SELECT "id" FROM "cash_transfers" WHERE "id" = ${transferId} AND "branchId" = ${input.branchId} FOR UPDATE`;
    const transfer = await tx.cashTransfer.findFirst({
      where: { id: transferId, branchId: input.branchId, branch: { tenantId } },
      include,
    });
    const data = details(evidence.metadata);
    const original = typeof data.receiverShiftId === "string"
      ? await tx.shift.findFirst({ where: { id: data.receiverShiftId, branchId: input.branchId },
          select: { id: true, employeeId: true, employee: { select: { userId: true } } } })
      : null;
    if (!transfer || !original || data.fromShiftId !== transfer.fromShiftId) {
      throw new NotFoundException("Tafovut topilmadi.");
    }
    if (!independent(user, transfer, original, evidence.userId)) {
      throw new ForbiddenException("Topshiruvda qatnashgan xodim bu tafovutni tekshira olmaydi.");
    }
    const history = await tx.auditLog.findMany({
      where: { tenantId, entity, entityId: transferId, action: reviewAction,
        metadata: { path: ["evidenceId"], equals: evidenceId } },
      orderBy: chronological,
    });
    const duplicate = history.find((entry) => details(entry.metadata).decision === input.decision);
    if (duplicate) {
      if (duplicate.userId === user.id && details(duplicate.metadata).reason === reason) {
        return { id: duplicate.id, decision: input.decision };
      }
      throw new ConflictException("Bu qaror avval qayd etilgan. Ro'yxatni yangilang.");
    }
    if (transfer.status !== CashTransferStatus.PENDING ||
        history.some((entry) => details(entry.metadata).decision === "REVIEWED")) {
      throw new ConflictException("Bu tafovut endi o'zgartirilmaydi. Ro'yxatni yangilang.");
    }
    const review = await writeAuditLog(tx, {
      tenantId, userId: user.id, action: reviewAction, entity, entityId: transferId,
      metadata: { evidenceId, branchId: input.branchId, decision: input.decision, reason },
    });
    return { id: review.id, decision: input.decision };
  });
}
