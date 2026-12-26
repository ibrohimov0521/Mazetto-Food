import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { CashTransactionType, Prisma, ShiftStatus, ShiftType } from "@prisma/client";
import { assertPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { assertBranchBelongsToActor, resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { PrismaService } from "../../prisma/prisma.service";
import { writeAuditLog } from "../audit/audit-write";

export const shortageKinds = ["CASH_RECEIVED", "ACCOUNTING_ERROR"] as const;
export type ShortageInput = {
  kind: typeof shortageKinds[number]; amount: string; reason: string;
  receivingShiftId?: string; confirmCashReceived?: boolean; requestKey: string;
};
function authorize(user: AuthenticatedUser) {
  for (const permission of [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.CASH_HANDOVER_FORCE]) {
    assertPermission(user, permission);
  }
}
export function validateShortageInput(input: ShortageInput) {
  if (!shortageKinds.includes(input.kind) || typeof input.amount !== "string" ||
      !/^[0-9]{1,10}(?:\.[0-9]{1,2})?$/.test(input.amount) ||
      typeof input.reason !== "string" || input.reason.trim().length < 5 || input.reason.trim().length > 500 ||
      typeof input.requestKey !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(input.requestKey)) {
    throw new BadRequestException("Summa, sabab va tasdiqlash ma’lumotlarini tekshiring.");
  }
  const amount = new Prisma.Decimal(input.amount);
  if (!amount.gt(0)) throw new BadRequestException("Summa noldan katta bo‘lishi kerak.");
  const cash = input.kind === "CASH_RECEIVED";
  if (cash ? (!input.receivingShiftId || input.confirmCashReceived !== true) : (input.receivingShiftId != null || input.confirmCashReceived === true)) {
    throw new BadRequestException("Naqd qoplama faqat pul haqiqatan olinganda ochiq kassaga yoziladi.");
  }
  return { amount, reason: input.reason.trim(), cash };
}
export function shortageSummary(difference: Prisma.Decimal | null, rows: { kind: string; amount: Prisma.Decimal }[]) {
  const original = difference?.isNegative() ? difference.negated() : new Prisma.Decimal(0);
  const cash = rows.filter(row => row.kind === "CASH_RECEIVED").reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0));
  const accounting = rows.filter(row => row.kind === "ACCOUNTING_ERROR").reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0));
  const remaining = original.sub(cash).sub(accounting);
  if (remaining.isNegative()) throw new ConflictException("Kamomad yozuvlari mos kelmadi. Administratorga murojaat qiling.");
  return { original, cash, accounting, remaining };
}
async function scopedShift(tx: Prisma.TransactionClient, user: AuthenticatedUser, id: string) {
  const scope = await resolveRestaurantScope(tx, user);
  const shift = await tx.shift.findFirst({
    where: { id, branch: { tenantId: scope.tenantId }, ...(scope.branchId ? { branchId: scope.branchId } : {}) },
  });
  if (!shift) throw new NotFoundException("Smena topilmadi.");
  return shift;
}
const historyInclude = {
  actor: { select: { displayName: true, employee: { select: { firstName: true, lastName: true } } } },
  receivingShift: { select: { shiftNumber: true } },
} satisfies Prisma.ShiftShortageResolutionInclude;
async function readResolution(tx: Prisma.TransactionClient, source: { id: string; branchId: string; status: ShiftStatus; cashDifference: Prisma.Decimal | null }) {
  const rows = await tx.shiftShortageResolution.findMany({
    where: { sourceShiftId: source.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: historyInclude,
  });
  const summary = shortageSummary(source.cashDifference, rows);
  const receivers = source.status === ShiftStatus.CLOSED && summary.remaining.gt(0)
    ? await tx.shift.findMany({
      where: { branchId: source.branchId, type: ShiftType.CASHIER, status: ShiftStatus.OPEN, employee: { status: "ACTIVE" } },
      select: { id: true, shiftNumber: true, employee: { select: { firstName: true, lastName: true } } },
      orderBy: { shiftNumber: "desc" },
    }) : [];
  return { ...summary, receivers, history: rows.map(({ id, kind, amount, reason, createdAt, actor, receivingShift, cashTransactionId }) => ({
    id, kind, amount, reason, createdAt, cashTransactionId,
    actor: actor.employee ? [actor.employee.firstName, actor.employee.lastName].filter(Boolean).join(" ") : actor.displayName,
    receivingShiftNumber: receivingShift?.shiftNumber ?? null,
  })) };
}
export async function getShiftShortage(prisma: PrismaService, user: AuthenticatedUser, id: string) {
  authorize(user);
  const source = await scopedShift(prisma, user, id);
  return readResolution(prisma, source);
}
export async function resolveShiftShortage(prisma: PrismaService, user: AuthenticatedUser, id: string, input: ShortageInput) {
  authorize(user);
  const { amount, reason, cash } = validateShortageInput(input);
  // Authorization before acquiring locks on unrelated records.
  const sourceBefore = await scopedShift(prisma, user, id);
  if (cash) {
    const target = await scopedShift(prisma, user, input.receivingShiftId!);
    if (target.branchId !== sourceBefore.branchId || target.id === id) throw new BadRequestException("Qabul qiluvchi shu filialdagi boshqa kassa smenasi bo‘lishi kerak.");
  }
  return prisma.$transaction(async tx => {
    // Same sorted row locks as cash transfers; serialize settlement & receiving-shift closure.
    for (const shiftId of [...new Set([id, ...(cash ? [input.receivingShiftId!] : [])])].sort()) {
      await tx.$queryRawUnsafe('SELECT id FROM "shifts" WHERE id = $1 FOR UPDATE', shiftId);
    }
    const source = await scopedShift(tx, user, id);
    const tenantId = await assertBranchBelongsToActor(tx, user, source.branchId);
    if (source.status !== ShiftStatus.CLOSED || !source.cashDifference?.isNegative()) {
      throw new BadRequestException("Faqat kamomad bilan yopilgan smena qoplanadi.");
    }
    const previous = await tx.shiftShortageResolution.findUnique({ where: { sourceShiftId_requestKey: { sourceShiftId: id, requestKey: input.requestKey } } });
    if (previous) {
      if (previous.actorId !== user.id || previous.kind !== input.kind || !previous.amount.eq(amount) ||
          previous.reason !== reason || previous.receivingShiftId !== (cash ? input.receivingShiftId : null)) {
        throw new ConflictException("Ushbu so‘rov kaliti boshqa tuzatishga tegishli.");
      }
      return readResolution(tx, source);
    }
    // A cashier cannot excuse their own recorded deficit, even with an admin permission mix.
    if (user.employeeId === source.employeeId) throw new ForbiddenException("Kamomadni boshqa vakolatli administrator tasdiqlashi kerak.");
    const rows = await tx.shiftShortageResolution.findMany({ where: { sourceShiftId: id }, select: { kind: true, amount: true } });
    const summary = shortageSummary(source.cashDifference, rows);
    if (amount.gt(summary.remaining)) throw new ConflictException("Summa qolgan kamomaddan oshmasligi kerak. Ma’lumotni yangilang.");
    let cashTransactionId: string | null = null;
    if (cash) {
      const receiver = await tx.shift.findUnique({ where: { id: input.receivingShiftId! }, include: { employee: { select: { status: true } } } });
      if (!receiver || receiver.id === id || receiver.branchId !== source.branchId || receiver.status !== ShiftStatus.OPEN ||
          receiver.type !== ShiftType.CASHIER || receiver.employee.status !== "ACTIVE") {
        throw new BadRequestException("Shu filialdagi faol kassirning ochiq smenasini tanlang.");
      }
      // Touch the open receiver row so a concurrently started serializable close
      // cannot miss this cash event in an older snapshot.
      const touched = await tx.shift.updateMany({ where: { id: receiver.id, status: ShiftStatus.OPEN, branchId: source.branchId }, data: { updatedAt: new Date() } });
      if (touched.count !== 1) throw new ConflictException("Qabul qiluvchi smena yopilgan.");
      // Real physical cash goes only to the receiving shift; never create a sale/payment/revenue record.
      const transaction = await tx.cashTransaction.create({ data: {
        branchId: source.branchId, shiftId: receiver.id, employeeId: receiver.employeeId,
        type: CashTransactionType.INCOME, amount, reason: `#${source.shiftNumber} smena kamomadi qoplandi: ${reason}`,
        createdById: user.id,
      } });
      cashTransactionId = transaction.id;
    }
    const entry = await tx.shiftShortageResolution.create({ data: {
      sourceShiftId: id, receivingShiftId: cash ? input.receivingShiftId! : null,
      cashTransactionId, actorId: user.id, requestKey: input.requestKey, kind: input.kind, amount, reason,
    } });
    await writeAuditLog(tx, { tenantId, userId: user.id, entity: "Shift", entityId: id,
      action: "SHIFT_SHORTAGE_RESOLVED", metadata: { resolutionId: entry.id, branchId: source.branchId, kind: input.kind,
        amount: amount.toFixed(2), remainingBefore: summary.remaining.toFixed(2), remainingAfter: summary.remaining.sub(amount).toFixed(2),
        receivingShiftId: entry.receivingShiftId, cashTransactionId, reason } });
    return readResolution(tx, source);
  }, { timeout: 15000 });
}
