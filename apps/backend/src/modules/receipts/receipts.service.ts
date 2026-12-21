import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { assertPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveBranchScope } from "../../common/auth/access-scope";
import {
  resolveRestaurantScope,
  resolveRestaurantTenantId,
} from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import type { ListReceiptsDto } from "./dto/list-receipts.dto";
import type { ReceiptArchiveDto } from "./dto/receipt-archive.dto";
import type { ListPrintJobsDto } from "./dto/print-job.dto";
import {
  POS_ORDER_SLIP,
  excludePaidReceiptAfterOrderSlip,
  lockReceiptPrintQueue,
  queuePrintJobsForReceipt,
  queueTargetedReprint,
  REPRINT_JOB_PREFIX,
  REPRINT_TARGET_KEY,
  type ReceiptReprintTarget,
} from "./receipt-writer";
import { writeAuditLog } from "../audit/audit-write";
import { printableVariantLabel, receiptPrintContent } from "./receipt-variant";

const AMBIGUOUS_RETRY_KEY = "__bestteamAllowAmbiguousRetry";
const EMPTY_PRINT_REPAIR_COOLDOWN_MS = 5_000;
const MAX_PRINT_REPAIR_SCOPES = 256;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasAmbiguousRetryFlag(payload: Prisma.JsonValue): boolean {
  return isObject(payload) && payload[AMBIGUOUS_RETRY_KEY] === true;
}

function setAmbiguousRetryFlag(
  payload: Prisma.JsonValue,
  enabled: boolean,
): Prisma.InputJsonValue {
  if (!isObject(payload)) {
    return enabled
      ? { [AMBIGUOUS_RETRY_KEY]: true }
      : (payload as unknown as Prisma.InputJsonValue);
  }
  const next = { ...payload };
  if (enabled) next[AMBIGUOUS_RETRY_KEY] = true;
  else delete next[AMBIGUOUS_RETRY_KEY];
  return next as Prisma.InputJsonValue;
}

@Injectable()
export class ReceiptsService {
  private readonly printRepairsInFlight = new Set<string>();
  private readonly emptyPrintRepairUntil = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Cheklar ro'yxati.
   *
   * Chek MAZMUNI (`content`) va ESC/POS satri bu yerda qaytarilmaydi —
   * ular faqat bitta chek so'ralganda kerak. Ro'yxat yengil bo'lib qoladi.
   */
  async listReceipts(query: ListReceiptsDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );
    const createdAt =
      query.from || query.to
        ? {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          }
        : undefined;

    const receiptNumberSearch = query.search?.trim().replace(/[\\%_]/g, "\\$&");
    return this.prisma.receipt.findMany({
      where: {
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
        ...(query.orderId ? { orderId: query.orderId } : {}),
        ...(receiptNumberSearch ? { receiptNumber: { contains: receiptNumberSearch, mode: "insensitive" } } : {}),
        ...(typeof query.printed === "boolean" ? { printed: query.printed } : {}),
        ...(query.printed === false ? excludePaidReceiptAfterOrderSlip : {}),
        ...(typeof query.archived === "boolean"
          ? { adminArchive: query.archived ? { isNot: null } : { is: null } }
          : {}),
        ...(createdAt ? { createdAt } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: query.offset,
      take: query.limit,
      select: {
        id: true,
        documentType: true,
        receiptNumber: true,
        total: true,
        printed: true,
        printedAt: true,
        printJobs: {
          orderBy: { createdAt: "desc" },
          select: { status: true, submittedAt: true, createdAt: true },
        },
        createdAt: true,
        orderId: true,
        branch: { select: { id: true, code: true, name: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            displayOrderNumber: true,
            status: true,
            paymentStatus: true,
            source: true,
          },
        },
      },
    });
  }

  async getPrintJobErrorCount(branchFilter: string | undefined, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user, branchFilter);
    const count = await this.prisma.printJob.count({
      where: { branch: { tenantId }, ...(branchId ? { branchId } : {}), status: "DEAD_LETTER" },
    });
    return { count };
  }

  async listPrintJobs(query: ListPrintJobsDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );
    await this.restoreMissingPrintJobs(tenantId, branchId);
    return this.prisma.printJob.findMany({
      where: {
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
        ...(query.status
          ? { status: query.status }
          : query.excludeCancelled === "1" ? { status: { not: "CANCELLED" } } : {}),
      },
      orderBy: query.status === "CANCELLED"
        ? [{ updatedAt: "desc" }, { id: "desc" }]
        : [{ status: "asc" }, { nextAttemptAt: "asc" }, { createdAt: "asc" }],
      take: query.limit,
      select: {
        id: true,
        status: true,
        attemptCount: true,
        maxAttempts: true,
        nextAttemptAt: true,
        leaseExpiresAt: true,
        lastError: true,
        printedAt: true,
        submittedAt: true,
        createdAt: true,
        updatedAt: true,
        branch: { select: { id: true, name: true, code: true } },
        receipt: { select: { id: true, receiptNumber: true, total: true, content: true, order: { select: { orderNumber: true, displayOrderNumber: true } } } },
        printer: { select: { id: true, name: true, type: true, metadata: true } },
        attempts: { orderBy: { startedAt: "desc" }, take: 1, select: { agentId: true, outcome: true, startedAt: true, completedAt: true } },
      },
    });
  }

  async cancelPrintJobs(ids: string[], user: AuthenticatedUser) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 ||
        ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 128) ||
        new Set(ids).size !== ids.length) {
      throw new BadRequestException("1 dan 100 tagacha turli chop ishini tanlang.");
    }
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const scope = { branch: { tenantId }, ...(branchId ? { branchId } : {}) };

    return this.prisma.$transaction(async (tx) => {
      const jobs = await tx.printJob.findMany({
        where: { ...scope, id: { in: ids } },
        select: { id: true, status: true, branchId: true, receiptId: true, updatedAt: true },
      });
      if (jobs.length !== ids.length) throw new NotFoundException("Tanlangan chop ishlaridan biri topilmadi.");
      if (jobs.some((job) => job.status !== "PENDING" && job.status !== "DEAD_LETTER")) {
        throw new ConflictException("Faqat navbatdagi yoki xato bilan to‘xtagan ishlarni olib tashlash mumkin.");
      }

      // Compare-and-set lets the printer claim win if it changes any selected job first.
      // The transaction rolls back all changes on a conflict, including any partial update.
      const cancelled = await tx.printJob.updateMany({
        where: {
          ...scope,
          OR: jobs.map(({ id, status, updatedAt }) => ({ id, status, updatedAt })),
        },
        data: { status: "CANCELLED", leaseToken: null, leaseExpiresAt: null },
      });
      if (cancelled.count !== ids.length) {
        throw new ConflictException("Chop navbati o‘zgardi. Ro‘yxatni yangilang va qayta tanlang.");
      }
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "PRINT_JOBS_CANCELLED",
        entity: "PrintJob",
        metadata: {
          jobs: jobs.map(({ id, status, branchId, receiptId }) => ({ id, previousStatus: status, branchId, receiptId })),
        },
      });
      return { count: cancelled.count, ids };
    });
  }

  async deleteReceipts(ids: string[], user: AuthenticatedUser): Promise<never> {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id.trim()))];
    if (!uniqueIds.length || uniqueIds.length > 100) throw new BadRequestException("1 dan 100 tagacha chek tanlang.");
    const receipts = await this.prisma.receipt.findMany({
      where: { id: { in: uniqueIds }, branch: { tenantId }, ...(branchId ? { branchId } : {}) },
      select: { id: true },
    });
    if (receipts.length !== uniqueIds.length) throw new NotFoundException("Tanlangan cheklarning biri topilmadi");
    // Keep the legacy route for old Desktop installs, but never destroy receipts or their jobs.
    throw new ConflictException({
      code: "RECEIPT_HISTORY_PROTECTED",
      message: "Cheklar tarixda qolishi shart. Yangilangan panelda arxivlash amalidan foydalaning.",
    });
  }

  async setReceiptsArchived(dto: ReceiptArchiveDto, user: AuthenticatedUser) {
    assertPermission(user, PERMISSIONS.ADMIN_ACCESS);
    assertPermission(user, PERMISSIONS.RECEIPT_VIEW);
    assertPermission(user, PERMISSIONS.RECEIPT_PRINT);
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const scope = { branch: { tenantId }, ...(branchId ? { branchId } : {}) };
    return this.prisma.$transaction(async (tx) => {
      const receipts = await tx.receipt.findMany({
        where: { ...scope, id: { in: dto.ids } },
        select: { id: true, branchId: true, adminArchive: { select: { receiptId: true } } },
      });
      if (receipts.length !== dto.ids.length) throw new NotFoundException("Tanlangan cheklarning biri topilmadi");
      const changed = receipts.filter(({ adminArchive }) => Boolean(adminArchive) !== dto.archived);
      if (!changed.length) return { updatedCount: 0 };

      // Only metadata changes. Pending and submitted print jobs remain independent.
      const result = dto.archived
        ? await tx.receiptArchive.createMany({
            data: changed.map(({ id }) => ({ receiptId: id, archivedByUserId: user.id })),
            skipDuplicates: true,
          })
        : await tx.receiptArchive.deleteMany({
            where: { receiptId: { in: changed.map(({ id }) => id) }, receipt: scope },
          });
      if (result.count !== changed.length) {
        throw new ConflictException("Cheklar arxivi o'zgardi. Ro'yxatni yangilab, qayta urinib ko'ring.");
      }
      await writeAuditLog(tx, {
        tenantId, userId: user.id, entity: "Receipt",
        action: dto.archived ? "RECEIPTS_ARCHIVED" : "RECEIPTS_RESTORED",
        metadata: { receipts: changed.map(({ id, branchId }) => ({ id, branchId })) },
      });
      return { updatedCount: result.count };
    });
  }

  private async restoreMissingPrintJobsOnIdleClaim(tenantId: string, branchId: string) {
    const key = JSON.stringify([tenantId, branchId]);
    const now = Date.now();
    if (this.printRepairsInFlight.has(key) || this.printRepairsInFlight.size >= MAX_PRINT_REPAIR_SCOPES ||
        (this.emptyPrintRepairUntil.get(key) ?? 0) > now) return 0;

    this.printRepairsInFlight.add(key);
    try {
      const restored = await this.restoreMissingPrintJobs(tenantId, branchId);
      // Only empty scans get a cooldown. Backlogs remain repairable on the next
      // idle claim, and errors are not treated as proof that the queue is empty.
      if (restored === 0) {
        this.emptyPrintRepairUntil.delete(key);
        if (this.emptyPrintRepairUntil.size >= MAX_PRINT_REPAIR_SCOPES) {
          const oldest = this.emptyPrintRepairUntil.keys().next().value;
          if (oldest !== undefined) this.emptyPrintRepairUntil.delete(oldest);
        }
        this.emptyPrintRepairUntil.set(key, Date.now() + EMPTY_PRINT_REPAIR_COOLDOWN_MS);
      }
      return restored;
    } finally {
      this.printRepairsInFlight.delete(key);
    }
  }

  private async restoreMissingPrintJobs(tenantId: string, branchId?: string) {
    const receipts = await this.prisma.receipt.findMany({
      where: {
        printed: false,
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
        printJobs: { none: {} },
        ...excludePaidReceiptAfterOrderSlip,
      },
      orderBy: { createdAt: "asc" },
      take: 100,
      select: { id: true, branchId: true, content: true },
    });

    for (const receipt of receipts) {
      await this.prisma.$transaction(async (tx) => {
        await lockReceiptPrintQueue(tx, receipt.id);
        const existingJob = await tx.printJob.findFirst({
          where: { receiptId: receipt.id },
          select: { id: true },
        });
        if (!existingJob) await queuePrintJobsForReceipt(tx, receipt);
      });
    }
    return receipts.length;
  }

  async getReceipt(id: string, user: AuthenticatedUser) {
    const { tenantId } = await resolveRestaurantScope(this.prisma, user);
    const receipt = await this.prisma.receipt.findFirst({
      where: { id, branch: { tenantId } },
      include: {
        branch: true,
        order: {
          include: {
            items: true,
            payments: { include: { method: true, acceptedBy: true } },
            closedBy: true,
          },
        },
        printJobs: {
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true,
            status: true,
            printedAt: true,
            submittedAt: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!receipt) {
      throw new NotFoundException("Receipt not found");
    }

    resolveBranchScope(user, receipt.branchId);

    return {
      ...receipt,
      content: receiptPrintContent(receipt.content),
      escpos: this.buildEscPos(receipt),
    };
  }

  async getReceiptByOrder(orderId: string, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const receipt = await this.prisma.receipt.findFirst({
      where: {
        orderId,
        documentType: "RECEIPT",
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (!receipt) {
      throw new NotFoundException("Receipt not found");
    }

    return this.getReceipt(receipt.id, user);
  }

  async markPrinted(id: string, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const updated = await this.prisma.receipt.updateMany({
      where: {
        id,
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
      },
      data: {
        printed: true,
        printedAt: new Date(),
      },
    });
    if (updated.count !== 1) throw new NotFoundException("Receipt not found");

    return this.getReceipt(id, user);
  }


  async reprintReceipt(id: string, user: AuthenticatedUser, target?: ReceiptReprintTarget, key?: string) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const scope = { branch: { tenantId }, ...(branchId ? { branchId } : {}) };
    const receipt = await this.prisma.receipt.findFirst({
      where: { id, ...scope },
      select: { id: true, branchId: true, content: true },
    });
    if (!receipt) throw new NotFoundException("Receipt not found");
    if (target === undefined) {
      // Released clients previously sent no body. Their normal route remains unchanged.
      await this.prisma.$transaction(async (tx) => {
        await lockReceiptPrintQueue(tx, receipt.id);
        const updated = await tx.receipt.updateMany({
          where: { id: receipt.id, ...scope, branchId: receipt.branchId },
          data: { printed: false, printedAt: null },
        });
        if (updated.count !== 1) throw new NotFoundException("Receipt not found");
        await queuePrintJobsForReceipt(tx, receipt, { allowLocalReprint: true });
      });
      return this.getReceipt(id, user);
    }
    if (!key || (target !== "KITCHEN" && target !== "RECEIPT")) throw new BadRequestException("Qayta chop etish printerini tanlang.");
    const jobId = REPRINT_JOB_PREFIX + createHash("sha256")
      .update(JSON.stringify([tenantId, receipt.id, user.id, key])).digest("hex");
    await this.prisma.$transaction(async (tx) => {
      await lockReceiptPrintQueue(tx, receipt.id);
      const existing = await tx.printJob.findUnique({ where: { id: jobId }, select: { payload: true } });
      if (existing) {
        if (!isObject(existing.payload) || existing.payload[REPRINT_TARGET_KEY] !== target) {
          throw new ConflictException("Bu qayta chop etish so‘rovi boshqa printerga yuborilgan.");
        }
        return;
      }
      const active = await tx.printJob.findFirst({
        where: { receiptId: receipt.id, status: { in: ["PENDING", "PROCESSING"] } },
        select: { id: true },
      });
      if (active) throw new ConflictException("Bu chek printer navbatida. Dublikat chiqmasligi uchun avval shu ish natijasini tekshiring.");
      // A copy has its own queue state; never erase the original receipt's print history.
      const scopedReceipt = await tx.receipt.findFirst({
        where: { id: receipt.id, ...scope, branchId: receipt.branchId },
        select: { id: true, branchId: true, content: true },
      });
      if (!scopedReceipt) throw new NotFoundException("Receipt not found");
      await queueTargetedReprint(tx, scopedReceipt, target, jobId);
    });
    return { ...await this.getReceipt(id, user), reprintJobId: jobId };
  }

  async claimPrintJob(
    branchId: string | undefined,
    agentId: string,
    user: AuthenticatedUser,
    printerIds: string[] = [],
    acceptUnassigned = false,
    unassignedRoutes?: string[],
    deviceId?: string,
    targetedReprint = false,
    orderSlip = false,
  ) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const device = deviceId?.trim()
      ? await this.prisma.device.findFirst({
          where: {
            hardwareId: deviceId.trim(),
            branch: { tenantId },
          },
          select: { branchId: true, isActive: true, enrolledAt: true },
        })
      : null;
    if (deviceId?.trim() && (!device?.isActive || !device.enrolledAt)) {
      throw new BadRequestException("Enrolled print device is required");
    }
    if (device && branchId && branchId !== device.branchId) {
      throw new BadRequestException("Print device belongs to another branch");
    }
    const scoped = await resolveRestaurantScope(
      this.prisma,
      user,
      device?.branchId ?? branchId,
    );
    const scopedBranchId = scoped.branchId;
    if (!scopedBranchId) throw new BadRequestException("Branch is required");
    const targetFilters: Prisma.PrintJobWhereInput[] = [];
    if (printerIds.length > 0) targetFilters.push({ printerId: { in: printerIds } });
    if (acceptUnassigned && (!unassignedRoutes || unassignedRoutes.length > 0)) {
      targetFilters.push({
        printerId: null,
        NOT: { id: { startsWith: REPRINT_JOB_PREFIX } },
        ...(unassignedRoutes
          ? {
              OR: [
                ...unassignedRoutes.map((route) => ({
                  receipt: {
                    documentType: route === "REFUND" ? { startsWith: "REFUND:" } : route,
                  },
                })),
                ...(orderSlip && unassignedRoutes.includes("RECEIPT")
                  ? [{ receipt: { documentType: POS_ORDER_SLIP } }]
                  : []),
              ],
            }
          : {}),
      });
    }
    if (targetFilters.length === 0) return null;
    // Healthy jobs take the direct path; only repair historical receipts when
    // there is otherwise nothing eligible. Bound contention and lease scans.
    const skippedIds: string[] = [];
    let repaired = false;
    for (let probe = 0; probe < 5; probe++) {
      const now = new Date();
      const job = await this.prisma.printJob.findFirst({
        where: {
          branchId: scopedBranchId,
          ...(skippedIds.length ? { id: { notIn: skippedIds } } : {}),
          branch: { tenantId },
          AND: [
            ...(orderSlip ? [] : [{ receipt: { documentType: { not: POS_ORDER_SLIP } } }]),
            ...(targetedReprint ? [] : [{ NOT: { id: { startsWith: REPRINT_JOB_PREFIX } } }]),
            { OR: targetFilters },
            {
              OR: [
                { status: "PENDING", nextAttemptAt: { lte: now } },
                { status: "PROCESSING", leaseExpiresAt: { lte: now } },
              ],
            },
          ],
        },
        orderBy: [{ nextAttemptAt: "asc" }, { createdAt: "asc" }],
        include: {
          attempts: {
            orderBy: { startedAt: "desc" },
            take: 1,
            select: { leaseToken: true, outcome: true },
          },
        },
      });
      if (!job) {
        // Idle lanes share a branch-wide retroactive repair scan. Never make a
        // different lane wait for this scan or change the normal ready-job path.
        if (repaired || await this.restoreMissingPrintJobsOnIdleClaim(tenantId, scopedBranchId) === 0) return null;
        repaired = true;
        continue;
      }
      const allowAmbiguousRetry = hasAmbiguousRetryFlag(job.payload);
      const previousAttempt = job.attempts?.[0];
      const previousAttemptMayHaveReachedPaper =
        previousAttempt &&
        ["CLAIMED", "DISPATCHING", "AMBIGUOUS"].includes(
          previousAttempt.outcome,
        );
      if (
        job.status === "PROCESSING" &&
        !allowAmbiguousRetry &&
        previousAttemptMayHaveReachedPaper
      ) {
        const error =
          "Printer output may have started before the lease expired; inspect the paper before retrying.";
        await this.prisma.$transaction(async (tx) => {
          const deadLettered = await tx.printJob.updateMany({
            where: {
              id: job.id,
              branchId: scopedBranchId,
              status: "PROCESSING",
              leaseToken: job.leaseToken,
              leaseExpiresAt: { lte: now },
            },
            data: {
              status: "DEAD_LETTER",
              lastError: error,
              nextAttemptAt: now,
              leaseToken: null,
              leaseExpiresAt: null,
            },
          });
          if (deadLettered.count !== 1) return;
          await tx.printAttempt.updateMany({
            where: {
              jobId: job.id,
              leaseToken: previousAttempt.leaseToken,
              outcome: previousAttempt.outcome,
            },
            data: {
              outcome: "AMBIGUOUS",
              error,
              completedAt: now,
            },
          });
        });
        skippedIds.push(job.id);
        continue;
      }
      const leaseToken = randomUUID();
      const claimed = await this.prisma.printJob.updateMany({
        where: {
          id: job.id,
          branchId: scopedBranchId,
          branch: { tenantId },
          status: job.status,
          ...(job.status === "PENDING"
            ? { nextAttemptAt: { lte: now } }
            : { leaseToken: job.leaseToken, leaseExpiresAt: { lte: now } }),
        },
        data: {
          status: "PROCESSING",
          leaseToken,
          leaseExpiresAt: new Date(now.getTime() + 120_000),
          attemptCount: { increment: 1 },
          lastError: null,
          ...(allowAmbiguousRetry
            ? { payload: setAmbiguousRetryFlag(job.payload, false) }
            : {}),
        },
      });
      if (claimed.count !== 1) {
        skippedIds.push(job.id);
        continue;
      }
      await this.prisma.printAttempt.create({ data: { jobId: job.id, agentId, leaseToken } });
      const claimedJob = await this.prisma.printJob.findUnique({
        where: { id: job.id },
        include: { receipt: true, printer: true },
      });
      return claimedJob && allowAmbiguousRetry
        ? { ...claimedJob, allowAmbiguousRetry: true }
        : claimedJob;
    }
    return null;
  }

  async markPrintJobDispatching(
    id: string,
    leaseToken: string,
    user: AuthenticatedUser,
  ) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const job = await this.prisma.printJob.findFirst({
      where: { id, branch: { tenantId } },
    });
    if (!job) throw new NotFoundException("Print job not found");
    resolveBranchScope(user, job.branchId);

    const updated = await this.prisma.printAttempt.updateMany({
      where: {
        jobId: id,
        leaseToken,
        outcome: "CLAIMED",
        job: {
          is: {
            id,
            branchId: job.branchId,
            status: "PROCESSING",
            leaseToken,
            leaseExpiresAt: { gt: new Date() },
          },
        },
      },
      data: { outcome: "DISPATCHING" },
    });
    if (updated.count !== 1) {
      throw new BadRequestException("Print lease is no longer valid");
    }
    return { id, outcome: "DISPATCHING" };
  }

  async completePrintJob(id: string, leaseToken: string, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const job = await this.prisma.printJob.findFirst({
      where: { id, branch: { tenantId } },
    });
    if (!job) throw new NotFoundException("Print job not found");
    resolveBranchScope(user, job.branchId);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // The lease predicate makes a late agent harmless after another agent has reclaimed the job.
      const completed = await tx.printJob.updateMany({
        where: {
          id,
          branchId: job.branchId,
          branch: { tenantId },
          status: "PROCESSING",
          leaseToken,
          leaseExpiresAt: { gt: now },
        },
        data: {
          status: "SUBMITTED",
          submittedAt: now,
          printedAt: null,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (completed.count !== 1) throw new BadRequestException("Print lease is no longer valid");
      await tx.printAttempt.update({
        where: { jobId_leaseToken: { jobId: id, leaseToken } },
        data: { outcome: "SUBMITTED", completedAt: now },
      });
    });
    return this.prisma.printJob.findUnique({ where: { id } });
  }

  async failPrintJob(
    id: string,
    leaseToken: string,
    error: string,
    user: AuthenticatedUser,
    outcome: "FAILED" | "AMBIGUOUS" = "FAILED",
  ) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const job = await this.prisma.printJob.findFirst({
      where: { id, branch: { tenantId } },
    });
    if (!job) throw new NotFoundException("Print job not found");
    resolveBranchScope(user, job.branchId);

    const now = new Date();
    const dead = outcome === "AMBIGUOUS" || job.attemptCount >= job.maxAttempts;
    const nextAttemptAt = dead
      ? now
      : new Date(
          now.getTime() +
            Math.min(300_000, 15_000 * 2 ** Math.max(0, job.attemptCount - 1)),
        );
    await this.prisma.$transaction(async (tx) => {
      const released = await tx.printJob.updateMany({
        where: {
          id,
          branchId: job.branchId,
          branch: { tenantId },
          status: "PROCESSING",
          leaseToken,
          leaseExpiresAt: { gt: now },
        },
        data: {
          status: dead ? "DEAD_LETTER" : "PENDING",
          lastError: error.slice(0, 1000),
          nextAttemptAt,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (released.count !== 1) throw new BadRequestException("Print lease is no longer valid");
      await tx.printAttempt.update({
        where: { jobId_leaseToken: { jobId: id, leaseToken } },
          data: {
            outcome:
              outcome === "AMBIGUOUS"
                ? "AMBIGUOUS"
                : dead
                  ? "DEAD_LETTER"
                  : "FAILED",
            error: error.slice(0, 1000),
            completedAt: now,
          },
      });
    });
    return this.prisma.printJob.findUnique({ where: { id } });
  }

  async retryPrintJob(id: string, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const job = await this.prisma.printJob.findFirst({
      where: { id, branch: { tenantId } },
      include: {
        attempts: {
          orderBy: { startedAt: "desc" },
          take: 1,
          select: { outcome: true },
        },
      },
    });
    if (!job) throw new NotFoundException("Print job not found");
    resolveBranchScope(user, job.branchId);

    if (
      job.status === "PRINTED" ||
      job.status === "SUBMITTED" ||
      job.status === "CANCELLED"
    ) {
      throw new BadRequestException("Completed print job cannot be retried");
    }
    const now = new Date();
    if (
      job.status === "PROCESSING" &&
      job.leaseExpiresAt &&
      job.leaseExpiresAt > now
    ) {
      throw new BadRequestException("Printer is still processing this job");
    }

    await this.prisma.$transaction(async (tx) => {
      const retried = await tx.printJob.updateMany({
        where: {
          id,
          branchId: job.branchId,
          branch: { tenantId },
          status: job.status,
          ...(job.status === "PROCESSING"
            ? { leaseExpiresAt: { lte: now } }
            : {}),
        },
        data: {
          status: "PENDING",
          attemptCount: 0,
          nextAttemptAt: now,
          leaseToken: null,
          leaseExpiresAt: null,
          lastError: null,
          printedAt: null,
          submittedAt: null,
          payload: setAmbiguousRetryFlag(
            job.payload,
            job.attempts?.[0]?.outcome === "AMBIGUOUS",
          ),
        },
      });
      if (retried.count !== 1) {
        throw new BadRequestException("Print job state changed; refresh and retry");
      }
      if (!id.startsWith(REPRINT_JOB_PREFIX)) {
        await tx.receipt.update({
          where: { id: job.receiptId },
          data: { printed: false, printedAt: null },
        });
      }
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "PRINT_JOB_RETRIED",
        entity: "PrintJob",
        entityId: id,
        metadata: {
          branchId: job.branchId,
          receiptId: job.receiptId,
          previousStatus: job.status,
          previousAttemptCount: job.attemptCount,
        },
      });
    });
    return this.prisma.printJob.findUnique({ where: { id } });
  }

  private buildEscPos(
    receipt: Prisma.ReceiptGetPayload<{
      include: {
        branch: true;
        order: { include: { items: true; payments: { include: { method: true; acceptedBy: true } }; closedBy: true } };
      };
    }>,
  ) {
    const content = receipt.content && typeof receipt.content === "object" && !Array.isArray(receipt.content)
      ? (receipt.content as Record<string, unknown>)
      : {};
    const isCancellation = receipt.documentType === "CANCELLATION" || content.documentType === "CANCELLATION";
    const isRefund = content.documentType === "REFUND";
    const isOrderSlip = receipt.documentType === POS_ORDER_SLIP;
    const isKitchen = receipt.documentType === "KITCHEN" || content.documentType === "KITCHEN";
    const cancellationReason = typeof content.cancellationReason === "string" ? content.cancellationReason : null;
    const branchName = textValue(content.branchName) ?? receipt.branch.name;
    const orderNumber = textValue(content.orderNumber) ?? receipt.order.orderNumber;
    const displayOrderNumber = textValue(content.displayOrderNumber) ?? receipt.order.displayOrderNumber ?? orderNumber;
    // A Desktop offline display ID ends in -D plus the terminal CUID.
    // Keep the full identifier in the snapshot; shorten customer paper only.
    const printedOrderNumber = !isCancellation && !isRefund && !isKitchen &&
      (receipt.documentType === "RECEIPT" || isOrderSlip)
      ? /^([1-9]\d*)-DC[A-Z0-9]{24}$/.exec(displayOrderNumber)?.[1] ?? displayOrderNumber
      : displayOrderNumber;
    const dateTime = formatReceiptDateTime(textValue(content.dateTime), receipt.createdAt);
    const total = textValue(content.total) ?? receipt.total.toFixed(2);
    const snapshotItems = Array.isArray(content.items) ? objectArray(content.items) : null;
    const snapshotPayments = Array.isArray(content.payments) ? objectArray(content.payments) : null;
    const itemCommands = snapshotItems !== null
      ? snapshotItems.map((item) => ({
          type: "item",
          name: [textValue(item.name) ?? textValue(item.productName), printableVariantLabel(item.variant ?? item.variantName)].filter(Boolean).join(" "),
          quantity: formatReceiptQuantity(textValue(item.quantity) ?? ""),
          total: textValue(item.total) ?? "",
          notes: textValue(item.notes),
          modifiers: item.modifiers,
        }))
      : receipt.order.items.map((item) => ({
          type: "item",
          name: [item.productName, printableVariantLabel(item.variantName)].filter(Boolean).join(" "),
          quantity: formatReceiptQuantity(item.quantity.toFixed(3)),
          total: item.totalPrice.toFixed(2),
        }));
    const paymentCommands = snapshotPayments !== null
      ? snapshotPayments.map((payment) => ({
          type: "payment",
          method: textValue(payment.method) ?? "To'lov",
          amount: textValue(payment.amount) ?? "",
        }))
      : receipt.order.payments.map((payment) => ({
          type: "payment",
          method: payment.method.code,
          amount: payment.amount.toFixed(2),
        }));

    return {
      encoding: "UTF-8",
      commands: [
        { type: "align", value: "center" },
        { type: "bold", value: true },
        { type: "text", value: "MAZETTO FOOD" },
        ...(isOrderSlip ? [{ type: "text", value: "BUYURTMA CHEKI - TO'LANMAGAN" }, { type: "text", value: textValue(content.orderType) === "Yetkazib berish" ? "To'lov yetkazilganda olinadi." : "To'lov chiqishda olinadi." }] : []),
        ...(isKitchen ? [{ type: "text", value: "*** OSHXONA BUYURTMASI ***" }, { type: "text", value: `#${displayOrderNumber}` }] : []),
        ...(isCancellation ? [{ type: "text", value: "*** BUYURTMA BEKOR QILINDI ***" }, ...(cancellationReason ? [{ type: "text", value: `Sabab: ${cancellationReason}` }] : [])] : []),
        ...(isRefund ? [{ type: "text", value: "*** TO'LOV QAYTARILDI ***" }, ...(textValue(content.refundReason) ? [{ type: "text", value: `Sabab: ${textValue(content.refundReason)}` }] : [])] : []),
        { type: "bold", value: false },
        { type: "text", value: branchName },
        { type: "line" },
        { type: "align", value: "left" },
        ...(!isKitchen ? [{ type: "text", value: `Chek: ${receipt.receiptNumber}` }] : []),
        { type: "text", value: `Buyurtma: ${printedOrderNumber}` },
        ...receiptOrderTypeCommands(textValue(content.orderType), isKitchen),
        { type: "line" },
        ...itemCommands,
        { type: "line" },
        ...(!isKitchen ? (isOrderSlip ? [] : paymentCommands) : []),
        ...(!isKitchen ? [{ type: "total", value: total }] : []),
        ...(isKitchen && textValue(content.orderNotes) ? [{ type: "text", value: `Izoh: ${textValue(content.orderNotes)}` }] : []),
        { type: "text", value: `Vaqt: ${dateTime}` },
        { type: "cut" },
      ],
    };
  }
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function objectArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
}

export function receiptOrderTypeCommands(value: string | null, isKitchen: boolean): Record<string, unknown>[] {
  if (!value) return [];
  const label = formatReceiptOrderType(value);
  if (label === "Olib ketish" || label === "Zal" || label === "Zalda") {
    // Existing printer workers use this wire value for bold/double-height text.
    return [{ type: "text", value: label, emphasis: "takeaway" }];
  }
  return isKitchen ? [{ type: "text", value: `Turi: ${label}` }] : [];
}

function formatReceiptOrderType(value: string): string {
  switch (value.trim().toUpperCase()) {
    case "DELIVERY":
    case "YETKAZIB BERISH":
      return "Yetkazib berish";
    case "DINE_IN":
    case "ZAL":
      return "Zal";
    case "ZALDA":
      return "Zalda";
    case "TAKEAWAY":
    case "PICKUP":
    case "OLIB KETISH":
      return "Olib ketish";
    default:
      return "Noma'lum";
  }
}

function formatReceiptQuantity(value: string): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  if (Number.isInteger(numeric)) return String(numeric);
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

function formatReceiptDateTime(value: string | null, fallback: Date): string {
  const parsed = value ? new Date(value) : null;
  const date = parsed && Number.isFinite(parsed.getTime()) ? parsed : fallback;
  return new Intl.DateTimeFormat("uz-UZ", {
    timeZone: "Asia/Tashkent",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}
