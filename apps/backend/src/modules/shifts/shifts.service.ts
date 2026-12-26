import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import {
  CashTransactionType,
  CashTransferStatus,
  Prisma,
  ShiftStatus,
  ShiftType,
} from "@prisma/client";
import { assertPermission, hasPermission } from "../../common/auth/authorization";
import { isStaffManagement } from "../../common/auth/staff-role-separation";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveRequiredBranchScope } from "../../common/auth/access-scope";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import {
  buildIdempotencyScope,
  hashCanonicalJson,
  normalizeIdempotencyKey,
} from "../../common/idempotency/idempotency-key";
import {
  assertBranchBelongsToActor,
  resolveRestaurantScope,
} from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { writeAuditLog } from "../audit/audit-write";
import type { ListShiftsDto } from "./dto/list-shifts.dto";
import type {
  CloseShiftDto,
  CreateCashTransactionDto,
  CreateCashTransferDto,
  ForceCloseShiftDto,
  ForceCashHandoverDto,
  OpenShiftDto,
} from "./dto/shift.dto";
import { countOrdersForShifts } from "./shift-order-count";
import {
  calculateShiftPaymentTotals,
  readShiftSalePayments,
  shiftCashOrderStatus,
  type ShiftCashItem,
  type ShiftPayment,
} from "./shift-payment-report";
import { listHandoverVariances, reviewHandoverVariance } from "./handover-variance-review";
import { previewShiftArchive, setShiftArchived } from "./shift-admin-archive";
import { getShiftShortage, resolveShiftShortage, shortageSummary, type ShortageInput } from "./shift-shortage-resolution";
import { readShiftTimeline } from "./shift-timeline";
import { calculateCashBalance } from "../cash-register/cash-balance";

@Injectable()
export class ShiftsService {
  getShortage(id: string, user: AuthenticatedUser) { return getShiftShortage(this.prisma, user, id); }

  resolveShortage(id: string, user: AuthenticatedUser, input: ShortageInput) { return resolveShiftShortage(this.prisma, user, id, input); }

  getTimeline(id: string, user: AuthenticatedUser, before?: string) {
    return readShiftTimeline(this.prisma, user, id, before);
  }

  previewArchive(id: string, user: AuthenticatedUser) {
    return previewShiftArchive(this.prisma, user, id);
  }

  setArchived(id: string, user: AuthenticatedUser, archived: boolean, expectedOrderCount: number) {
    return setShiftArchived(this.prisma, user, id, archived, expectedOrderCount);
  }

  listHandoverVariances(user: AuthenticatedUser, branchId: string) {
    return listHandoverVariances(this.prisma, user, branchId);
  }

  reviewHandoverVariance(user: AuthenticatedUser, id: string, input: Parameters<typeof reviewHandoverVariance>[3]) {
    return reviewHandoverVariance(this.prisma, user, id, input);
  }

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  /**
   * Filial smenalari ro'yxati.
   *
   * `SHIFT_VIEW_BRANCH` permission'i bilan himoyalangan — `SHIFT_VIEW_OWN`
   * dan farqli, bu butun filial smenalarini ko'rsatadi. Branch scope
   * `resolveRestaurantScope` orqali tenant va filial bilan majburlanadi: branch-scoped rol boshqa
   * filialni so'rasa `ForbiddenException` qaytadi.
   */
  async listShifts(query: ListShiftsDto, user: AuthenticatedUser) {
    if (query.adminArchive) assertPermission(user, PERMISSIONS.ADMIN_ACCESS);

    const scope = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );
    const openedAt =
      query.from || query.to
        ? {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          }
        : undefined;

    const shifts = await this.prisma.shift.findMany({
      where: {
        ...(scope.branchId
          ? { branchId: scope.branchId }
          : { branch: { tenantId: scope.tenantId } }),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(openedAt ? { openedAt } : {}),
        ...(query.adminArchive
          ? { adminArchivedAt: query.adminArchive === "archived" ? { not: null } : null }
          : {}),
      },
      orderBy: { openedAt: "desc" },
      skip: query.offset,
      take: query.limit,
      include: {
        ...this.shiftInclude(),
      },
    });

    const openShifts = shifts.filter(
      (shift) => shift.status === ShiftStatus.OPEN,
    );
    const openShiftIds = openShifts.map((shift) => shift.id);
    const [orderCounts, cashTransactionTotals] = await Promise.all([
      countOrdersForShifts(
        this.prisma,
        shifts.map((shift) => shift.id),
      ),
      openShiftIds.length
        ? this.prisma.cashTransaction.groupBy({
            by: ["shiftId", "type"],
            where: {
              OR: openShifts.map((shift) => ({
                shiftId: shift.id,
                branchId: shift.branchId,
              })),
            },
            _sum: { amount: true },
          })
        : Promise.resolve([]),
    ]);
    const transactionsByShift = new Map<
      string,
      { amount: Prisma.Decimal; type: CashTransactionType }[]
    >();
    for (const total of cashTransactionTotals) {
      const transactions = transactionsByShift.get(total.shiftId) ?? [];
      transactions.push({
        type: total.type,
        amount: total._sum.amount ?? new Prisma.Decimal(0),
      });
      transactionsByShift.set(total.shiftId, transactions);
    }
    const shortageIds = shifts.filter(shift => shift.status === ShiftStatus.CLOSED && shift.cashDifference?.isNegative()).map(shift => shift.id);
    const shortages = shortageIds.length && hasPermission(user, PERMISSIONS.ADMIN_ACCESS) && hasPermission(user, PERMISSIONS.CASH_HANDOVER_FORCE)
      ? await this.prisma.shiftShortageResolution.groupBy({ by: ["sourceShiftId", "kind"], where: { sourceShiftId: { in: shortageIds } }, _sum: { amount: true } })
      : [];
    const shortageByShift = new Map<string, { kind: string; amount: Prisma.Decimal }[]>();
    for (const row of shortages) {
      const list = shortageByShift.get(row.sourceShiftId) ?? [];
      list.push({ kind: row.kind, amount: row._sum.amount ?? new Prisma.Decimal(0) });
      shortageByShift.set(row.sourceShiftId, list);
    }
    return shifts.map((shift) => ({
      ...shift,
      ...(shift.status === ShiftStatus.CLOSED && shift.cashDifference?.isNegative() && hasPermission(user, PERMISSIONS.ADMIN_ACCESS) && hasPermission(user, PERMISSIONS.CASH_HANDOVER_FORCE)
        ? { shortage: shortageSummary(shift.cashDifference, shortageByShift.get(shift.id) ?? []) }
        : {}),
      orderCount: orderCounts.get(shift.id) ?? 0,
      currentCash:
        shift.status === ShiftStatus.OPEN
          ? calculateCashBalance(
              shift.openingBalance,
              transactionsByShift.get(shift.id) ?? [],
            )
          : null,
    }));
  }

  async forceCashHandover(
    sourceShiftId: string,
    dto: ForceCashHandoverDto,
    user: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        if (sourceShiftId === dto.toShiftId) {
          throw new BadRequestException(
            "Manba va qabul qiluvchi smena bir xil bo'lmasligi kerak",
          );
        }

        for (const shiftId of [...new Set([sourceShiftId, dto.toShiftId])].sort()) {
          const locked = await tx.$queryRawUnsafe<{ id: string }[]>(
            'SELECT "id" FROM "shifts" WHERE "id" = $1 FOR UPDATE',
            shiftId,
          );
          if (locked.length !== 1) {
            throw new NotFoundException(
              shiftId === sourceShiftId
                ? "Source shift not found"
                : "Qabul qiluvchi smena topilmadi",
            );
          }
        }

        const source = await tx.shift.findUnique({
          where: { id: sourceShiftId },
        });
        if (!source) throw new NotFoundException("Source shift not found");
        if (source.status !== ShiftStatus.OPEN) {
          throw new BadRequestException(
            "Faqat ochiq smenadan pul topshiriladi",
          );
        }
        const tenantId = await assertBranchBelongsToActor(tx, user, source.branchId);
        const receiver = await tx.shift.findUnique({
          where: { id: dto.toShiftId },
          include: {
            employee: {
              select: {
                id: true,
                status: true,
                user: {
                  select: {
                    roles: { select: { role: { select: { code: true } } } },
                  },
                },
              },
            },
          },
        });
        if (!receiver || receiver.status !== ShiftStatus.OPEN) {
          throw new BadRequestException("Qabul qiluvchi smena ochiq emas");
        }
        if (receiver.branchId !== source.branchId) {
          throw new ForbiddenException(
            "Pulni faqat shu filialdagi smenaga topshirish mumkin",
          );
        }
        const receiverRoles =
          receiver.employee.user?.roles.map((item) => item.role.code) ?? [];
        if (
          receiver.employee.status !== "ACTIVE" ||
          !receiverRoles.some((role) =>
            ["CASHIER", "BRANCH_MANAGER", "SUPER_ADMIN"].includes(role),
          )
        ) {
          throw new BadRequestException(
            "Tanlangan xodim pul qabul qiluvchi kassir emas",
          );
        }

        const transactions = await tx.cashTransaction.findMany({
          where: { shiftId: source.id, branchId: source.branchId },
          select: { amount: true, type: true },
        });
        const balance = calculateCashBalance(
          source.openingBalance,
          transactions,
        );
        const amount = new Prisma.Decimal(dto.amount ?? balance);
        if (amount.lessThanOrEqualTo(0) || amount.greaterThan(balance)) {
          throw new BadRequestException(
            "Topshirish summasi kassadagi joriy naqd qoldiqdan oshmasligi kerak",
          );
        }

        const transfer = await tx.cashTransfer.create({
          data: {
            branchId: source.branchId,
            fromShiftId: source.id,
            toShiftId: receiver.id,
            status: CashTransferStatus.ACCEPTED,
            amount,
            reason: dto.reason?.trim() || "Admin majburiy naqd topshiruvi",
            createdById: user.id,
            acceptedById: user.id,
            acceptedAt: new Date(),
          },
        });
        await this.createTransferAllocations(
          tx,
          transfer.id,
          source.id,
          amount,
        );
        await tx.cashTransaction.create({
          data: {
            branchId: source.branchId,
            shiftId: source.id,
            employeeId: source.employeeId,
            cashTransferId: transfer.id,
            type: CashTransactionType.CASH_OUT,
            amount,
            reason: "Admin majburiy topshiruvi — manba smenadan chiqarildi",
            createdById: user.id,
          },
        });
        await tx.cashTransaction.create({
          data: {
            branchId: source.branchId,
            shiftId: receiver.id,
            employeeId: receiver.employeeId,
            cashTransferId: transfer.id,
            type: CashTransactionType.CASH_IN,
            amount,
            reason: "Admin majburiy topshiruvi — kassaga qabul qilindi",
            createdById: user.id,
          },
        });

        await writeAuditLog(tx, {
          tenantId,
          userId: user.id,
          action: "CASH_HANDOVER_FORCED",
          entity: "Shift",
          entityId: source.id,
          metadata: {
            branchId: source.branchId,
            transferId: transfer.id,
            fromShiftId: source.id,
            toShiftId: receiver.id,
            amount: amount.toString(),
            reason: transfer.reason,
          },
        });

        return tx.cashTransfer.findUniqueOrThrow({
          where: { id: transfer.id },
          include: {
            fromShift: { include: { employee: true } },
            toShift: { include: { employee: true } },
            allocations: this.transferAllocationInclude(),
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async openShift(
    dto: OpenShiftDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    const employeeId = this.resolveTargetEmployee(dto.employeeId, user);
    if (employeeId === user.employeeId && isStaffManagement(user.roles, user.permissions)) {
      throw new ForbiddenException("Boshqaruv roli bilan ishchi smenasini ochib bo‘lmaydi.");
    }
    const branchId = resolveRequiredBranchScope(user, dto.branchId);
    const tenantId = await assertBranchBelongsToActor(this.prisma, user, branchId);

    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    await this.assertEmployeeInBranch(this.prisma, employeeId, branchId);
    await this.assertDeviceInBranch(this.prisma, dto.deviceId, branchId);
    if (employeeId !== user.employeeId) {
      await this.assertDelegatedShiftTarget(this.prisma, employeeId, tenantId);
    }

    const idempotencyKey = context?.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;
    const requestHash = idempotencyKey
      ? hashCanonicalJson({
          branchId,
          employeeId,
          deviceId: dto.deviceId ?? null,
          openingBalance: dto.openingBalance,
        })
      : undefined;
    let decision: Awaited<ReturnType<IdempotencyService["start"]>> | undefined;

    if (idempotencyKey && requestHash) {
      if (!this.idempotency) {
        throw new BadRequestException("Shift idempotency is unavailable");
      }
      decision = await this.idempotency.start({
        scope: buildIdempotencyScope(
          "shift-open",
          branchId,
          employeeId,
          user.id,
        ),
        key: idempotencyKey,
        requestHash,
        correlationId: context?.correlationId ?? idempotencyKey,
        actorId: user.id,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });

      if (decision.kind === "REPLAY") {
        const resourceId = decision.record.resourceId;
        if (decision.record.resourceType !== "SHIFT" || !resourceId) {
          throw new BadRequestException(
            "Previous shift opening did not complete",
          );
        }
        const previous = await this.prisma.shift.findFirst({
          where: { id: resourceId, branchId, employeeId },
          include: this.shiftInclude(),
        });
        if (!previous) {
          throw new NotFoundException("Previous shift is unavailable");
        }
        return previous;
      }
    }

    const createShift = async (tx: Prisma.TransactionClient) => {
      await this.assertEmployeeInBranch(tx, employeeId, branchId);
      await this.assertDeviceInBranch(tx, dto.deviceId, branchId);

      /*
       * Smena raqami `MAX(shiftNumber) + 1` bilan olinadi — bu o'qib-yozish
       * poygasi (PHASE 6 H5). Prisma standart izolyatsiyasi Read Committed,
       * ya'ni bir filialda ikki kassir bir vaqtda smena ochsa ikkalasi bir xil
       * raqamni o'qiydi va `@@unique([branchId, shiftNumber])` biriga 500
       * qaytaradi.
       *
       * Filialga bog'langan maslahat qulfi ketma-ketlashtiradi: qulf tranzaksiya
       * oxirigacha ushlab turiladi va u tugagach avtomatik bo'shaydi. Naqsh
       * `orders/order-display-number.ts` dan olingan.
       *
       * Qulf ochiq smena tekshiruvidan OLDIN olinadi, aks holda ikki bir vaqtli
       * so'rov o'sha tekshiruvdan ham birga o'tib ketishi mumkin edi.
       */
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`shift-open:${branchId}`}))`;

      const existingOpenShift = await tx.shift.findFirst({
        where: {
          branchId,
          employeeId,
          status: ShiftStatus.OPEN,
        },
      });

      if (existingOpenShift) {
        throw new BadRequestException(
          "Employee already has an open shift in this branch",
        );
      }

      const latestShift = await tx.shift.findFirst({
        where: { branchId },
        orderBy: { shiftNumber: "desc" },
        select: { shiftNumber: true },
      });
      const shift = await tx.shift.create({
        data: {
          branchId,
          employeeId,
          deviceId: dto.deviceId ?? null,
          shiftNumber: (latestShift?.shiftNumber ?? 0) + 1,
          // Cash is owned by one employee shift. type is retained only
          // for legacy rows and must not create a second cash drawer.
          type: ShiftType.CASHIER,
          openingBalance: new Prisma.Decimal(dto.openingBalance),
        },
        include: this.shiftInclude(),
      });

      await tx.cashTransaction.create({
        data: {
          branchId,
          shiftId: shift.id,
          employeeId,
          type: CashTransactionType.OPENING_BALANCE,
          amount: shift.openingBalance,
          reason: "Shift opened",
          createdById: user.id,
        },
      });

      return shift;
    };

    if (!decision || decision.kind !== "CLAIMED" || !requestHash) {
      return this.prisma.$transaction(createShift);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const shift = await createShift(tx);
        await this.idempotency!.complete(
          decision.record.id,
          {
            requestHash,
            responseStatus: 201,
            responseBody: { shiftId: shift.id },
            resourceType: "SHIFT",
            resourceId: shift.id,
          },
          tx,
        );
        return shift;
      });
    } catch (error) {
      await this.idempotency!.fail(
        decision.record.id,
        requestHash,
        "SHIFT_OPEN_FAILED",
      ).catch(() => undefined);
      throw error;
    }
  }

  async closeShift(
    id: string,
    dto: CloseShiftDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    const employeeId = user.employeeId;
    const varianceNote = dto.varianceNote?.trim() || undefined;

    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const idempotencyKey = context?.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;
    let requestHash: string | undefined;
    let decision: Awaited<ReturnType<IdempotencyService["start"]>> | undefined;

    if (idempotencyKey) {
      const currentShift = await this.prisma.shift.findUnique({
        where: { id },
      });
      if (!currentShift) {
        throw new NotFoundException("Shift not found");
      }
      await assertBranchBelongsToActor(
        this.prisma,
        user,
        currentShift.branchId,
      );
      await this.assertEmployeeInBranch(
        this.prisma,
        employeeId,
        currentShift.branchId,
      );
      this.assertCanOperateShift(user, currentShift.employeeId);
      requestHash = hashCanonicalJson({
        shiftId: id,
        employeeId: currentShift.employeeId,
        closingBalance: dto.closingBalance,
        ...(varianceNote ? { varianceNote } : {}),
      });

      if (!this.idempotency) {
        throw new BadRequestException("Shift idempotency is unavailable");
      }
      decision = await this.idempotency.start({
        scope: buildIdempotencyScope("shift-close", id, user.id),
        key: idempotencyKey,
        requestHash,
        correlationId: context?.correlationId ?? idempotencyKey,
        actorId: user.id,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });

      if (decision.kind === "REPLAY") {
        const resourceId = decision.record.resourceId;
        if (decision.record.resourceType !== "SHIFT" || !resourceId) {
          throw new BadRequestException(
            "Previous shift close did not complete",
          );
        }
        const previous = await this.prisma.shift.findFirst({
          where: {
            id: resourceId,
            branchId: currentShift.branchId,
            employeeId: currentShift.employeeId,
            status: ShiftStatus.CLOSED,
          },
          include: this.shiftInclude(),
        });
        if (!previous) {
          throw new NotFoundException("Previous closed shift is unavailable");
        }
        return previous;
      }
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            await tx.$queryRawUnsafe(
              'SELECT "id" FROM "shifts" WHERE "id" = $1 FOR UPDATE',
              id,
            );
            const shift = await tx.shift.findUnique({ where: { id } });

            if (!shift) {
              throw new NotFoundException("Shift not found");
            }

            if (shift.status !== ShiftStatus.OPEN) {
              throw new BadRequestException("Shift is already closed");
            }

            const tenantId = await assertBranchBelongsToActor(tx, user, shift.branchId);
            await this.assertEmployeeInBranch(tx, employeeId, shift.branchId);
            this.assertCanOperateShift(user, shift.employeeId);

            const pendingTransfer = await tx.cashTransfer.findFirst({
              where: {
                fromShiftId: id,
                branchId: shift.branchId,
                status: CashTransferStatus.PENDING,
              },
              select: { id: true },
            });
            if (pendingTransfer) {
              throw new BadRequestException(
                "Pul topshirish hali tasdiqlanmagan. Avval kassir qabul qilishi yoki rad etishi kerak.",
              );
            }

            const pendingIncomingTransfer = await tx.cashTransfer.findFirst({
              where: {
                toShiftId: id,
                branchId: shift.branchId,
                status: CashTransferStatus.PENDING,
              },
              select: { id: true },
            });
            if (pendingIncomingTransfer) {
              throw new BadRequestException(
                "Kassaga kelgan pul topshiruvi hali hal qilinmagan. Avval qabul qiling yoki rad eting.",
              );
            }

            const snapshot = await this.loadShiftCloseSnapshot(tx, shift);
            const { totals, expectedCash } = snapshot;
            const closingBalance = new Prisma.Decimal(dto.closingBalance);
            const cashDifference = closingBalance.sub(expectedCash);

            const closed = await tx.shift.updateMany({
              where: { id, status: ShiftStatus.OPEN },
              data: {
                status: ShiftStatus.CLOSED,
                closedAt: new Date(),
                closingBalance,
                expectedCash,
                cashDifference,
                ...totals,
              },
            });

            if (closed.count !== 1) {
              throw new BadRequestException("Shift is already closed");
            }

            await tx.cashTransaction.create({
              data: {
                branchId: shift.branchId,
                shiftId: id,
                employeeId,
                type: CashTransactionType.CLOSING_BALANCE,
                amount: closingBalance,
                reason: "Shift closed",
                createdById: user.id,
              },
            });

            if (!cashDifference.isZero()) {
              await writeAuditLog(tx, {
                tenantId,
                userId: user.id,
                action: "SHIFT_CASH_VARIANCE_RECORDED",
                entity: "Shift",
                entityId: id,
                metadata: {
                  branchId: shift.branchId,
                  employeeId: shift.employeeId,
                  expectedCash: expectedCash.toString(),
                  countedCash: closingBalance.toString(),
                  variance: cashDifference.toString(),
                  kind: cashDifference.isNegative() ? "SHORTAGE" : "OVERAGE",
                  note: varianceNote ?? null,
                },
              });
            }

            const closedShift = await tx.shift.findUniqueOrThrow({
              where: { id },
              include: this.shiftInclude(),
            });
            if (decision?.kind === "CLAIMED" && requestHash) {
              await this.idempotency!.complete(
                decision.record.id,
                {
                  requestHash,
                  responseStatus: 200,
                  responseBody: { shiftId: closedShift.id, status: "CLOSED" },
                  resourceType: "SHIFT",
                  resourceId: closedShift.id,
                },
                tx,
              );
            }
            return closedShift;
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 15000,
          },
        );
      } catch (error) {
        if (this.isRetryableTransactionConflict(error) && attempt < 2) {
          continue;
        }

        if (decision?.kind === "CLAIMED" && requestHash) {
          await this.idempotency!.fail(
            decision.record.id,
            requestHash,
            "SHIFT_CLOSE_FAILED",
          ).catch(() => undefined);
        }

        throw error;
      }
    }

    throw new BadRequestException("Shift could not be closed");
  }

  async forceCloseShift(
    id: string,
    dto: ForceCloseShiftDto,
    user: AuthenticatedUser,
  ) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            await tx.$queryRawUnsafe(
              'SELECT "id" FROM "shifts" WHERE "id" = $1 FOR UPDATE',
              id,
            );
            const shift = await tx.shift.findUnique({ where: { id } });

            if (!shift) {
              throw new NotFoundException("Shift not found");
            }

            if (shift.status !== ShiftStatus.OPEN) {
              throw new BadRequestException("Shift is already closed");
            }

            const tenantId = await assertBranchBelongsToActor(tx, user, shift.branchId);

            const pendingTransfers = await tx.cashTransfer.updateMany({
              where: {
                fromShiftId: id,
                branchId: shift.branchId,
                status: CashTransferStatus.PENDING,
              },
              data: {
                status: CashTransferStatus.DISPUTED,
                reason:
                  dto.reason?.trim() ||
                  "Admin smenani majburiy yopgani uchun topshiruv yopildi",
                rejectedAt: new Date(),
              },
            });
            const pendingIncomingTransfers = await tx.cashTransfer.updateMany({
              where: {
                toShiftId: id,
                branchId: shift.branchId,
                status: CashTransferStatus.PENDING,
              },
              data: { toShiftId: null },
            });

            const snapshot = await this.loadShiftCloseSnapshot(tx, shift);
            const { totals, expectedCash, currentCash } = snapshot;
            const closingBalance =
              dto.closingBalance === undefined
                ? currentCash
                : new Prisma.Decimal(dto.closingBalance);
            const cashDifference = closingBalance.sub(expectedCash);

            const closed = await tx.shift.updateMany({
              where: { id, status: ShiftStatus.OPEN },
              data: {
                status: ShiftStatus.CLOSED,
                closedAt: new Date(),
                closingBalance,
                expectedCash,
                cashDifference,
                ...totals,
              },
            });

            if (closed.count !== 1) {
              throw new BadRequestException("Shift is already closed");
            }

            await tx.cashTransaction.create({
              data: {
                branchId: shift.branchId,
                shiftId: id,
                employeeId: shift.employeeId,
                type: CashTransactionType.CLOSING_BALANCE,
                amount: closingBalance,
                reason: dto.reason?.trim() || "Admin smenani majburiy yopdi",
                createdById: user.id,
              },
            });

            await writeAuditLog(tx, {
              tenantId,
              userId: user.id,
              action: "SHIFT_FORCE_CLOSED",
              entity: "Shift",
              entityId: id,
              metadata: {
                branchId: shift.branchId,
                employeeId: shift.employeeId,
                closingBalance: closingBalance.toString(),
                expectedCash: expectedCash.toString(),
                cashDifference: cashDifference.toString(),
                closingBalanceSource:
                  dto.closingBalance === undefined
                    ? "LEDGER_ESTIMATE"
                    : "PHYSICAL_COUNT",
                pendingTransfersDisputed: pendingTransfers.count,
                pendingIncomingTransfersUnassigned: pendingIncomingTransfers.count,
                reason: dto.reason?.trim() || null,
              },
            });

            return tx.shift.findUniqueOrThrow({
              where: { id },
              include: this.shiftInclude(),
            });
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 15000,
          },
        );
      } catch (error) {
        if (this.isRetryableTransactionConflict(error) && attempt < 2) {
          continue;
        }

        throw error;
      }
    }

    throw new BadRequestException("Shift could not be force closed");
  }

  async createCashTransaction(
    shiftId: string,
    dto: CreateCashTransactionDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    const employeeId = user.employeeId;

    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const manualCashTransactionTypes = new Set<CashTransactionType>([
      CashTransactionType.INCOME,
      CashTransactionType.EXPENSE,
      CashTransactionType.WITHDRAW,
    ]);
    if (!manualCashTransactionTypes.has(dto.type)) {
      throw new BadRequestException(
        "Faqat kirim, xarajat yoki kassadan chiqarish qo'lda kiritilishi mumkin",
      );
    }

    const idempotencyKey = context?.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;
    const requestHash = idempotencyKey
      ? hashCanonicalJson({ shiftId, dto })
      : undefined;
    let decision: Awaited<ReturnType<IdempotencyService["start"]>> | undefined;

    if (idempotencyKey && requestHash) {
      if (!this.idempotency) {
        throw new BadRequestException(
          "Cash transaction idempotency is unavailable",
        );
      }
      decision = await this.idempotency.start({
        scope: buildIdempotencyScope("cash-transaction", shiftId, user.id),
        key: idempotencyKey,
        requestHash,
        correlationId: context?.correlationId ?? idempotencyKey,
        actorId: user.id,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });

      if (decision.kind === "REPLAY") {
        const resourceId = decision.record.resourceId;
        if (
          decision.record.resourceType !== "CASH_TRANSACTION" ||
          !resourceId
        ) {
          throw new BadRequestException(
            "Previous cash transaction request did not complete",
          );
        }

        return this.prisma.$transaction(async (tx) => {
          const shift = await tx.shift.findUnique({ where: { id: shiftId } });
          if (!shift) throw new NotFoundException("Shift not found");
          await this.assertEmployeeInBranch(tx, employeeId, shift.branchId);
          await assertBranchBelongsToActor(tx, user, shift.branchId);
          this.assertCanOperateShift(user, shift.employeeId);

          const previous = await tx.cashTransaction.findFirst({
            where: {
              id: resourceId,
              shiftId,
              branchId: shift.branchId,
              createdById: user.id,
            },
          });
          if (!previous) {
            throw new NotFoundException(
              "Previous cash transaction is no longer available",
            );
          }
          return previous;
        });
      }
    }

    const createTransaction = async (tx: Prisma.TransactionClient) => {
      const shift = await tx.shift.findUnique({ where: { id: shiftId } });

      if (!shift) {
        throw new NotFoundException("Shift not found");
      }

      if (shift.status !== ShiftStatus.OPEN) {
        throw new BadRequestException(
          "Cash transactions require an open shift",
        );
      }

      await this.assertEmployeeInBranch(tx, employeeId, shift.branchId);
      const tenantId = await assertBranchBelongsToActor(
        tx,
        user,
        shift.branchId,
      );
      this.assertCanOperateShift(user, shift.employeeId);

      if (dto.orderId) {
        const order = await tx.order.findFirst({
          where: {
            id: dto.orderId,
            branchId: shift.branchId,
            branch: { tenantId },
          },
          select: { id: true },
        });
        if (!order) throw new NotFoundException("Order not found");
      }

      let paymentOrderId: string | undefined;
      if (dto.paymentId) {
        const payment = await tx.payment.findFirst({
          where: {
            id: dto.paymentId,
            order: { branchId: shift.branchId, branch: { tenantId } },
          },
          select: { orderId: true },
        });
        if (!payment) throw new NotFoundException("Payment not found");
        paymentOrderId = payment.orderId;
      }

      if (dto.orderId && paymentOrderId && dto.orderId !== paymentOrderId) {
        throw new BadRequestException("Payment does not belong to order");
      }

      const lockedShift = await tx.shift.updateMany({
        where: {
          id: shiftId,
          branchId: shift.branchId,
          employeeId: shift.employeeId,
          status: ShiftStatus.OPEN,
        },
        data: { updatedAt: new Date() },
      });
      if (lockedShift.count !== 1) {
        throw new BadRequestException(
          "Cash transactions require an open shift",
        );
      }

      const amount = new Prisma.Decimal(dto.amount);
      if (
        dto.type === CashTransactionType.EXPENSE ||
        dto.type === CashTransactionType.WITHDRAW
      ) {
        const cashTransactions = await tx.cashTransaction.findMany({
          where: { shiftId, branchId: shift.branchId },
          select: { amount: true, type: true },
        });
        const currentCash = calculateCashBalance(
          shift.openingBalance,
          cashTransactions,
        );
        if (amount.greaterThan(currentCash)) {
          throw new BadRequestException(
            `Kassada yetarli naqd pul yo'q. Joriy qoldiq: ${currentCash.toFixed(2)} so'm.`,
          );
        }
      }

      return tx.cashTransaction.create({
        data: {
          branchId: shift.branchId,
          shiftId,
          employeeId,
          orderId: dto.orderId ?? null,
          paymentId: dto.paymentId ?? null,
          type: dto.type,
          amount,
          reason: dto.reason ?? null,
          createdById: user.id,
        },
      });
    };

    if (!decision || decision.kind !== "CLAIMED" || !requestHash) {
      return this.prisma.$transaction(createTransaction);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const transaction = await createTransaction(tx);
        await this.idempotency!.complete(
          decision.record.id,
          {
            requestHash,
            responseStatus: 201,
            responseBody: { cashTransactionId: transaction.id },
            resourceType: "CASH_TRANSACTION",
            resourceId: transaction.id,
          },
          tx,
        );
        return transaction;
      });
    } catch (error) {
      await this.idempotency!.fail(
        decision.record.id,
        requestHash,
        "CASH_TRANSACTION_FAILED",
      ).catch(() => undefined);
      throw error;
    }
  }

  async openCourierShift(
    dto: OpenShiftDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    if (!user.employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    return this.openShift(
      { ...dto, employeeId: user.employeeId, type: ShiftType.CASHIER },
      user,
      context,
    );
  }

  async getCurrentCourierShift(user: AuthenticatedUser) {
    const employeeId = user.employeeId;
    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const scope = await resolveRestaurantScope(this.prisma, user);
    const shift = await this.prisma.shift.findFirst({
      where: {
        employeeId,
        status: ShiftStatus.OPEN,
        ...(scope.branchId
          ? { branchId: scope.branchId }
          : { branch: { tenantId: scope.tenantId } }),
      },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        employee: { select: { id: true, firstName: true, lastName: true } },
        cashTransactions: { orderBy: { occurredAt: "desc" } },
        outgoingCashTransfers: {
          where: { status: CashTransferStatus.PENDING },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { openedAt: "desc" },
    });

    if (!shift) {
      return null;
    }

    const cashTransactions = shift.cashTransactions.filter(
      (transaction) => transaction.branchId === shift.branchId,
    );
    const outgoingCashTransfers = shift.outgoingCashTransfers.filter(
      (transfer) => transfer.branchId === shift.branchId,
    );
    return {
      ...shift,
      currentCash: calculateCashBalance(
        shift.openingBalance,
        cashTransactions,
      ),
      cashTransactions: cashTransactions.slice(0, 200),
      outgoingCashTransfers,
    };
  }

  async createCashTransfer(
    dto: CreateCashTransferDto,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    const employeeId = user.employeeId;
    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const scope = await resolveRestaurantScope(this.prisma, user);
    const idempotencyKey = context?.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;
    const requestHash = idempotencyKey ? hashCanonicalJson(dto) : undefined;
    let decision: Awaited<ReturnType<IdempotencyService["start"]>> | undefined;

    if (idempotencyKey && requestHash) {
      if (!this.idempotency) {
        throw new BadRequestException(
          "Cash transfer idempotency is unavailable",
        );
      }
      decision = await this.idempotency.start({
        scope: buildIdempotencyScope("cash-transfer-create", user.id),
        key: idempotencyKey,
        requestHash,
        correlationId: context?.correlationId ?? idempotencyKey,
        actorId: user.id,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });

      if (decision.kind === "REPLAY") {
        const resourceId = decision.record.resourceId;
        if (decision.record.resourceType !== "CASH_TRANSFER" || !resourceId) {
          throw new BadRequestException(
            "Previous cash transfer request did not complete",
          );
        }
        const previous = await this.prisma.cashTransfer.findFirst({
          where: {
            id: resourceId,
            createdById: user.id,
            ...(scope.branchId
              ? { branchId: scope.branchId }
              : { branch: { tenantId: scope.tenantId } }),
          },
          include: {
            fromShift: { include: { employee: true } },
            toShift: { include: { employee: true } },
            allocations: this.transferAllocationInclude(),
          },
        });
        if (!previous) {
          throw new NotFoundException("Previous cash transfer is unavailable");
        }
        return previous;
      }
    }

    const createTransfer = async (tx: Prisma.TransactionClient) => {
      const shift = await tx.shift.findFirst({
        where: {
          employeeId,
          status: ShiftStatus.OPEN,
          ...(scope.branchId
            ? { branchId: scope.branchId }
            : { branch: { tenantId: scope.tenantId } }),
        },
        orderBy: { openedAt: "desc" },
      });
      if (!shift) {
        throw new BadRequestException("Xodim smenasi ochiq bo'lishi shart");
      }

      await this.assertEmployeeInBranch(tx, employeeId, shift.branchId);
      await assertBranchBelongsToActor(tx, user, shift.branchId);

      if (!dto.toShiftId) {
        throw new BadRequestException(
          "Pulni qabul qiladigan ochiq kassir smenasini tanlang",
        );
      }

      for (const shiftId of [...new Set([shift.id, dto.toShiftId])].sort()) {
        const locked = await tx.$queryRawUnsafe<{ id: string }[]>(
          'SELECT "id" FROM "shifts" WHERE "id" = $1 FOR UPDATE',
          shiftId,
        );
        if (locked.length !== 1) {
          throw new BadRequestException(
            "Tanlangan kassir smenasi ochiq emas. Ro'yxatni yangilang.",
          );
        }
      }

      const current = await tx.shift.findUnique({ where: { id: shift.id } });
      if (
        current?.status !== ShiftStatus.OPEN ||
        current.employeeId !== employeeId ||
        current.branchId !== shift.branchId
      ) {
        throw new BadRequestException(
          "Smena yopilgan. Pul topshirib bo'lmaydi.",
        );
      }

      const receiverShift = await tx.shift.findUnique({
        where: { id: dto.toShiftId },
        select: {
          id: true,
          branchId: true,
          employeeId: true,
          status: true,
          employee: {
            select: {
              status: true,
              firstName: true,
              lastName: true,
              user: {
                select: {
                  roles: { select: { role: { select: { code: true } } } },
                },
              },
            },
          },
        },
      });
      if (!receiverShift || receiverShift.status !== ShiftStatus.OPEN) {
        throw new BadRequestException(
          "Tanlangan kassir smenasi ochiq emas. Ro'yxatni yangilang.",
        );
      }
      if (receiverShift.branchId !== shift.branchId) {
        throw new ForbiddenException(
          "Pulni faqat shu filialdagi kassirga topshirish mumkin",
        );
      }
      if (receiverShift.employeeId === employeeId) {
        throw new BadRequestException(
          "O'zingizning smenangizni qabul qiluvchi sifatida tanlab bo'lmaydi",
        );
      }
      const receiverRoles =
        receiverShift.employee.user?.roles.map((item) => item.role.code) ?? [];
      if (
        receiverShift.employee.status !== "ACTIVE" ||
        !receiverRoles.some((role) =>
          ["CASHIER", "BRANCH_MANAGER", "SUPER_ADMIN"].includes(role),
        )
      ) {
        throw new BadRequestException(
          "Tanlangan xodim pul qabul qiluvchi kassir emas",
        );
      }

      const transactions = await tx.cashTransaction.findMany({
        where: { shiftId: current.id, branchId: current.branchId },
        select: { amount: true, type: true },
      });
      const balance = calculateCashBalance(
        current.openingBalance,
        transactions,
      );
      const amount = new Prisma.Decimal(dto.amount);
      if (balance.lessThan(amount)) {
        throw new BadRequestException(
          "Topshirish summasi kassadagi naqd puldan oshmasligi kerak",
        );
      }

      const transfer = await tx.cashTransfer.create({
        data: {
          branchId: shift.branchId,
          fromShiftId: shift.id,
          toShiftId: receiverShift.id,
          amount,
          reason: dto.reason ?? "Xodim naqd pulni kassirga topshirdi",
          createdById: user.id,
        },
      });

      await this.createTransferAllocations(tx, transfer.id, shift.id, amount);

      await tx.cashTransaction.create({
        data: {
          branchId: shift.branchId,
          shiftId: shift.id,
          employeeId,
          cashTransferId: transfer.id,
          type: CashTransactionType.CASH_OUT,
          amount,
          reason: "Cash transfer to cashier",
          createdById: user.id,
        },
      });

      return tx.cashTransfer.findUniqueOrThrow({
        where: { id: transfer.id },
        include: {
          fromShift: { include: { employee: true } },
          toShift: { include: { employee: true } },
          allocations: this.transferAllocationInclude(),
        },
      });
    };

    if (!decision || decision.kind !== "CLAIMED" || !requestHash) {
      return this.prisma.$transaction(createTransfer);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const transfer = await createTransfer(tx);
        await this.idempotency!.complete(
          decision.record.id,
          {
            requestHash,
            responseStatus: 201,
            responseBody: { cashTransferId: transfer.id },
            resourceType: "CASH_TRANSFER",
            resourceId: transfer.id,
          },
          tx,
        );
        return transfer;
      });
    } catch (error) {
      await this.idempotency!.fail(
        decision.record.id,
        requestHash,
        "CASH_TRANSFER_FAILED",
      ).catch(() => undefined);
      throw error;
    }
  }

  async getCashTransferDetail(id: string, user: AuthenticatedUser) {
    const scope = await resolveRestaurantScope(this.prisma, user);
    const transfer = await this.prisma.cashTransfer.findFirst({
      where: {
        id,
        ...(scope.branchId
          ? { branchId: scope.branchId }
          : { branch: { tenantId: scope.tenantId } }),
      },
      include: {
        branch: { select: { id: true, name: true } },
        fromShift: { include: { employee: true } },
        toShift: { include: { employee: true } },
        allocations: this.transferAllocationInclude(),
      },
    });

    if (!transfer) {
      throw new NotFoundException("Pul topshiruvi topilmadi");
    }

    await assertBranchBelongsToActor(this.prisma, user, transfer.branchId);
    await this.assertCanInspectCashTransfer(user, transfer);
    return transfer;
  }

  async listCashTransferReceivers(user: AuthenticatedUser) {
    const employeeId = user.employeeId;
    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const scope = await resolveRestaurantScope(this.prisma, user);
    const sourceShift = await this.prisma.shift.findFirst({
      where: {
        employeeId,
        status: ShiftStatus.OPEN,
        ...(scope.branchId
          ? { branchId: scope.branchId }
          : { branch: { tenantId: scope.tenantId } }),
      },
      orderBy: { openedAt: "desc" },
      select: { branchId: true },
    });
    if (!sourceShift) return [];

    await assertBranchBelongsToActor(this.prisma, user, sourceShift.branchId);
    const receiverShifts = await this.prisma.shift.findMany({
      where: {
        branchId: sourceShift.branchId,
        status: ShiftStatus.OPEN,
        employeeId: { not: employeeId },
        employee: {
          status: "ACTIVE",
          user: {
            roles: {
              some: {
                role: {
                  code: { in: ["CASHIER", "BRANCH_MANAGER", "SUPER_ADMIN"] },
                },
              },
            },
          },
        },
      },
      select: {
        id: true,
        employeeId: true,
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
      orderBy: [{ employee: { firstName: "asc" } }, { openedAt: "asc" }],
    });

    return receiverShifts.map((receiver) => ({
      shiftId: receiver.id,
      employeeId: receiver.employeeId,
      firstName: receiver.employee.firstName,
      lastName: receiver.employee.lastName,
      employeeCode: receiver.employee.employeeCode,
    }));
  }

  async listPendingCashTransfers(user: AuthenticatedUser) {
    this.assertCashReceiver(user);
    const employeeId = user.employeeId;
    if (!employeeId)
      throw new ForbiddenException("Employee profile is required");
    const scope = await resolveRestaurantScope(this.prisma, user);
    const receiverShift = await this.prisma.shift.findFirst({
      where: {
        employeeId,
        status: ShiftStatus.OPEN,
        ...(scope.branchId
          ? { branchId: scope.branchId }
          : { branch: { tenantId: scope.tenantId } }),
      },
      orderBy: { openedAt: "desc" },
      select: { id: true, branchId: true },
    });
    if (!receiverShift) return [];
    await assertBranchBelongsToActor(this.prisma, user, receiverShift.branchId);
    const transfers = await this.prisma.cashTransfer.findMany({
      where: {
        status: CashTransferStatus.PENDING,
        fromShift: { employeeId: { not: employeeId } },
        OR: [{ toShiftId: receiverShift.id }, { toShiftId: null }],
        branchId: receiverShift.branchId,
      },
      include: {
        fromShift: { include: { employee: true } },
        toShift: { include: { employee: true } },
        allocations: this.transferAllocationInclude(),
      },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    const assignedIds = transfers.filter((transfer) => transfer.toShiftId === receiverShift.id).map((transfer) => transfer.id);
    if (!assignedIds.length) return transfers.map((transfer) => ({ ...transfer, recountReason: undefined }));
    const reviews = await this.prisma.auditLog.findMany({
      where: { tenantId: scope.tenantId, entity: "CashTransfer", entityId: { in: assignedIds },
        action: "CASH_TRANSFER_VARIANCE_REVIEW", metadata: { path: ["branchId"], equals: receiverShift.branchId } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const latest = new Map<string, Prisma.JsonObject>();
    for (const review of reviews) {
      if (review.entityId && !latest.has(review.entityId) && review.metadata &&
          typeof review.metadata === "object" && !Array.isArray(review.metadata)) {
        latest.set(review.entityId, review.metadata);
      }
    }
    return transfers.map((transfer) => {
      const review = latest.get(transfer.id);
      const recountReason = review?.decision === "REQUEST_RECOUNT" && typeof review.reason === "string"
        ? review.reason : undefined;
      return { ...transfer, recountReason };
    });
  }

  async acceptCashTransfer(
    id: string,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string; countedAmount?: number; recordVarianceOnly?: boolean },
  ) {
    this.assertCashReceiver(user);
    const employeeId = user.employeeId;
    if (!employeeId) {
      throw new ForbiddenException(
        "Authenticated user is not linked to an employee",
      );
    }

    const { countedAmount, recordVarianceOnly } = context ?? {};
    if (recordVarianceOnly && countedAmount === undefined) {
      throw new BadRequestException("Sanalgan naqd summa kiritilishi shart.");
    }
    const counted = countedAmount === undefined ? null : new Prisma.Decimal(countedAmount);
    if (counted && (!counted.isFinite() || counted.lt(0) || counted.gt("9999999999.99") || counted.decimalPlaces() > 2)) {
      throw new BadRequestException("Sanalgan naqd summa noto\x27g\x27ri.");
    }

    const scope = await resolveRestaurantScope(this.prisma, user);
    const idempotencyKey = context?.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;
    const requestHash = idempotencyKey
      ? hashCanonicalJson({
          transferId: id,
          action: recordVarianceOnly ? "RECORD_VARIANCE" : "ACCEPT",
          ...(counted ? { countedAmount: counted.toFixed(2) } : {}),
        })
      : undefined;
    let decision: Awaited<ReturnType<IdempotencyService["start"]>> | undefined;

    if (idempotencyKey && requestHash) {
      if (!this.idempotency) {
        throw new BadRequestException(
          "Cash transfer idempotency is unavailable",
        );
      }
      decision = await this.idempotency.start({
        scope: buildIdempotencyScope("cash-transfer-accept", id, user.id),
        key: idempotencyKey,
        requestHash,
        correlationId: context?.correlationId ?? idempotencyKey,
        actorId: user.id,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });

      if (decision.kind === "REPLAY") {
        const resourceId = decision.record.resourceId;
        if (decision.record.resourceType === "CASH_TRANSFER_VARIANCE" && resourceId) {
          const evidence = await this.prisma.auditLog.findFirst({
            where: {
              id: resourceId,
              userId: user.id,
              tenantId: scope.tenantId,
              entity: "CashTransfer",
              entityId: id,
              action: { in: ["CASH_TRANSFER_COUNT_SHORTAGE", "CASH_TRANSFER_COUNT_OVERAGE"] },
              ...(scope.branchId
                ? { metadata: { path: ["branchId"], equals: scope.branchId } }
                : {}),
            },
            select: { action: true },
          });
          if (!evidence) throw new NotFoundException("Previous count is unavailable");
          if (recordVarianceOnly) return { id, status: "PENDING" as const, varianceRecorded: true };
          throw this.cashTransferVarianceError(evidence.action === "CASH_TRANSFER_COUNT_SHORTAGE");
        }
        if (decision.record.resourceType !== "CASH_TRANSFER" || !resourceId) {
          throw new BadRequestException(
            "Previous cash transfer acceptance did not complete",
          );
        }
        const previous = await this.prisma.cashTransfer.findFirst({
          where: {
            id: resourceId,
            status: CashTransferStatus.ACCEPTED,
            acceptedById: user.id,
            toShift: { is: { employeeId } },
            ...(scope.branchId
              ? { branchId: scope.branchId }
              : { branch: { tenantId: scope.tenantId } }),
          },
          include: {
            fromShift: { include: { employee: true } },
            toShift: { include: { employee: true } },
            allocations: this.transferAllocationInclude(),
          },
        });
        if (!previous) {
          throw new NotFoundException("Previous cash transfer is unavailable");
        }
        return previous;
      }
    }

    const acceptTransfer = async (tx: Prisma.TransactionClient) => {
      const cashierShift = await tx.shift.findFirst({
        where: {
          employeeId,
          status: ShiftStatus.OPEN,
          ...(user.branchId ? { branchId: user.branchId } : {}),
        },
        orderBy: { openedAt: "desc" },
      });
      if (!cashierShift) {
        throw new BadRequestException("Xodim smenasi ochiq bo'lishi shart");
      }

      await this.assertEmployeeInBranch(tx, employeeId, cashierShift.branchId);
      const tenantId = await assertBranchBelongsToActor(tx, user, cashierShift.branchId);
      await tx.$queryRawUnsafe(
        'SELECT "id" FROM "shifts" WHERE "id" = $1 FOR UPDATE',
        cashierShift.id,
      );
      const current = await tx.shift.findUnique({
        where: { id: cashierShift.id },
      });
      if (current?.status !== ShiftStatus.OPEN)
        throw new BadRequestException("Kassir smenasi yopilgan");
      const locked = await tx.$queryRawUnsafe<{ id: string }[]>(
        'SELECT "id" FROM "cash_transfers" WHERE "id" = $1 FOR UPDATE',
        id,
      );
      if (locked.length !== 1) {
        throw new NotFoundException("Cash transfer not found");
      }

      const transfer = await tx.cashTransfer.findFirst({
        where: { id, branchId: cashierShift.branchId },
        include: { fromShift: true },
      });
      if (!transfer) {
        throw new NotFoundException("Cash transfer not found");
      }
      if (transfer.status !== CashTransferStatus.PENDING) {
        throw new BadRequestException("Cash transfer is already processed");
      }
      if (transfer.branchId !== cashierShift.branchId) {
        throw new ForbiddenException("Cash transfer belongs to another branch");
      }
      if (transfer.fromShift.employeeId === employeeId) {
        throw new ForbiddenException(
          "O'zingiz topshirgan pulni o'zingiz qabul qila olmaysiz",
        );
      }
      if (transfer.toShiftId && transfer.toShiftId !== cashierShift.id) {
        throw new ForbiddenException(
          "Bu topshiriq boshqa kassir smenasiga biriktirilgan",
        );
      }

      if (counted) {
        const declared = new Prisma.Decimal(transfer.amount);
        if (!counted.eq(declared)) {
          const shortage = counted.lt(declared);
          const action = shortage ? "CASH_TRANSFER_COUNT_SHORTAGE" : "CASH_TRANSFER_COUNT_OVERAGE";
          const metadata = {
            branchId: transfer.branchId,
            fromShiftId: transfer.fromShiftId,
            receiverShiftId: cashierShift.id,
            declaredAmount: declared.toFixed(2),
            countedAmount: counted.toFixed(2),
            varianceAmount: counted.minus(declared).toFixed(2),
            currency: "UZS",
          };
          // An unassigned transfer has no confirmed receiver for the evidence
          // trail. Existing callers can still use the usual mismatch error.
          if (!transfer.toShiftId) {
            if (recordVarianceOnly) throw new BadRequestException("Tafovutni qayd etish uchun qabul qiluvchi biriktirilishi shart.");
            return { kind: "VARIANCE" as const, shortage };
          }
          const existing = !idempotencyKey
            ? await tx.auditLog.findFirst({
                where: {
                  tenantId,
                  userId: user.id,
                  action,
                  entity: "CashTransfer",
                  entityId: transfer.id,
                  AND: [
                    { metadata: { path: ["receiverShiftId"], equals: cashierShift.id } },
                    { metadata: { path: ["countedAmount"], equals: metadata.countedAmount } },
                  ],
                },
                select: { id: true },
              })
            : null;
          const evidence = existing ?? await writeAuditLog(tx, {
            tenantId,
            userId: user.id,
            action,
            entity: "CashTransfer",
            entityId: transfer.id,
            metadata,
          });
          // Commit evidence but do not post cash. The HTTP error is raised
          // after the transaction, not inside it (which would roll it back).
          return { kind: "VARIANCE" as const, shortage, evidenceId: evidence.id };
        }
        if (recordVarianceOnly) throw new BadRequestException("Sanalgan summa mos. Tafovut aniqlanmadi.");
        await writeAuditLog(tx, {
          tenantId,
          userId: user.id,
          action: "CASH_TRANSFER_COUNT_MATCHED",
          entity: "CashTransfer",
          entityId: transfer.id,
          metadata: {
            branchId: transfer.branchId,
            fromShiftId: transfer.fromShiftId,
            receiverShiftId: cashierShift.id,
            declaredAmount: declared.toFixed(2),
            countedAmount: counted.toFixed(2),
          },
        });
      }

      await tx.cashTransaction.create({
        data: {
          branchId: cashierShift.branchId,
          shiftId: cashierShift.id,
          employeeId,
          cashTransferId: transfer.id,
          type: CashTransactionType.CASH_IN,
          amount: transfer.amount,
          reason: "Cash transfer accepted",
          createdById: user.id,
        },
      });

      const accepted = await tx.cashTransfer.update({
        where: { id },
        data: {
          status: CashTransferStatus.ACCEPTED,
          toShiftId: cashierShift.id,
          acceptedById: user.id,
          acceptedAt: new Date(),
        },
        include: {
          fromShift: { include: { employee: true } },
          toShift: { include: { employee: true } },
          allocations: this.transferAllocationInclude(),
        },
      });
      return { kind: "ACCEPTED" as const, accepted };
    };

    let outcome: Awaited<ReturnType<typeof acceptTransfer>>;
    if (!decision || decision.kind !== "CLAIMED" || !requestHash) {
      outcome = await this.prisma.$transaction(acceptTransfer);
    } else {
      try {
        outcome = await this.prisma.$transaction(async (tx) => {
          const result = await acceptTransfer(tx);
          if (result.kind === "VARIANCE" && !result.evidenceId) {
            throw this.cashTransferVarianceError(result.shortage);
          }
          await this.idempotency!.complete(
            decision.record.id,
            result.kind === "ACCEPTED" ? {
              requestHash,
              responseStatus: 200,
              responseBody: { cashTransferId: result.accepted.id, status: "ACCEPTED" },
              resourceType: "CASH_TRANSFER",
              resourceId: result.accepted.id,
            } : {
              requestHash,
              responseStatus: recordVarianceOnly ? 201 : 400,
              responseBody: { cashTransferId: id, status: "PENDING" },
              resourceType: "CASH_TRANSFER_VARIANCE",
              resourceId: result.evidenceId,
            },
            tx,
          );
          return result;
        });
      } catch (error) {
        await this.idempotency!.fail(
          decision.record.id,
          requestHash,
          "CASH_TRANSFER_ACCEPT_FAILED",
        ).catch(() => undefined);
        throw error;
      }
    }
    if (outcome.kind === "VARIANCE") {
      if (recordVarianceOnly) return { id, status: "PENDING" as const, varianceRecorded: true };
      throw this.cashTransferVarianceError(outcome.shortage);
    }
    return outcome.accepted;
  }

  private cashTransferVarianceError(shortage: boolean): BadRequestException {
    return new BadRequestException(shortage
      ? "Kamomad bor. Pul kassaga kirim qilinmadi. Qayta sanang."
      : "Ortiqcha pul bor. Pul kassaga kirim qilinmadi. Qayta sanang.");
  }

  async rejectCashTransfer(
    id: string,
    reason: string | undefined,
    user: AuthenticatedUser,
    context?: { idempotencyKey?: string; correlationId?: string },
  ) {
    this.assertCashReceiver(user);
    const receiverEmployeeId = user.employeeId;
    if (!receiverEmployeeId) {
      throw new ForbiddenException("Employee profile is required");
    }
    const scope = await resolveRestaurantScope(this.prisma, user);
    const idempotencyKey = context?.idempotencyKey
      ? normalizeIdempotencyKey(context.idempotencyKey)
      : undefined;
    const requestHash = idempotencyKey
      ? hashCanonicalJson({
          transferId: id,
          action: "REJECT",
          reason: reason ?? null,
        })
      : undefined;
    let decision: Awaited<ReturnType<IdempotencyService["start"]>> | undefined;

    if (idempotencyKey && requestHash) {
      if (!this.idempotency) {
        throw new BadRequestException(
          "Cash transfer idempotency is unavailable",
        );
      }
      decision = await this.idempotency.start({
        scope: buildIdempotencyScope("cash-transfer-reject", id, user.id),
        key: idempotencyKey,
        requestHash,
        correlationId: context?.correlationId ?? idempotencyKey,
        actorId: user.id,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });

      if (decision.kind === "REPLAY") {
        const resourceId = decision.record.resourceId;
        if (decision.record.resourceType !== "CASH_TRANSFER" || !resourceId) {
          throw new BadRequestException(
            "Previous cash transfer rejection did not complete",
          );
        }
        const previous = await this.prisma.cashTransfer.findFirst({
          where: {
            id: resourceId,
            status: {
              in: [CashTransferStatus.REJECTED, CashTransferStatus.DISPUTED],
            },
            rejectedAt: { not: null },
            ...(scope.branchId
              ? { branchId: scope.branchId }
              : { branch: { tenantId: scope.tenantId } }),
          },
          include: {
            fromShift: { include: { employee: true } },
            toShift: { include: { employee: true } },
          },
        });
        if (!previous) {
          throw new NotFoundException("Previous cash transfer is unavailable");
        }
        return previous;
      }
    }

    const rejectTransfer = async (tx: Prisma.TransactionClient) => {
      const candidate = await tx.cashTransfer.findFirst({
        where: {
          id,
          ...(scope.branchId
            ? { branchId: scope.branchId }
            : { branch: { tenantId: scope.tenantId } }),
        },
        include: { fromShift: true },
      });
      if (!candidate) {
        throw new NotFoundException("Cash transfer not found");
      }

      const sourceLock = await tx.$queryRawUnsafe<{ id: string }[]>(
        'SELECT "id" FROM "shifts" WHERE "id" = $1 FOR UPDATE',
        candidate.fromShiftId,
      );
      if (sourceLock.length !== 1) {
        throw new NotFoundException("Cash transfer source shift not found");
      }

      const transferLock = await tx.$queryRawUnsafe<{ id: string }[]>(
        'SELECT "id" FROM "cash_transfers" WHERE "id" = $1 FOR UPDATE',
        id,
      );
      if (transferLock.length !== 1) {
        throw new NotFoundException("Cash transfer not found");
      }

      const transfer = await tx.cashTransfer.findFirst({
        where: {
          id,
          ...(scope.branchId
            ? { branchId: scope.branchId }
            : { branch: { tenantId: scope.tenantId } }),
        },
        include: { fromShift: true },
      });
      if (!transfer) {
        throw new NotFoundException("Cash transfer not found");
      }
      if (transfer.status !== CashTransferStatus.PENDING) {
        throw new BadRequestException("Cash transfer is already processed");
      }

      await assertBranchBelongsToActor(tx, user, transfer.branchId);
      if (transfer.fromShift.employeeId === receiverEmployeeId) {
        throw new ForbiddenException(
          "O'zingizning topshirig'ingizni rad eta olmaysiz",
        );
      }
      if (transfer.toShiftId) {
        const receiverShift = await tx.shift.findFirst({
          where: {
            id: transfer.toShiftId,
            employeeId: receiverEmployeeId,
            status: ShiftStatus.OPEN,
          },
          select: { id: true },
        });
        if (!receiverShift) {
          throw new ForbiddenException(
            "Bu topshiriq boshqa kassir smenasiga biriktirilgan",
          );
        }
      }
      const sourceShift = await tx.shift.findUniqueOrThrow({
        where: { id: transfer.fromShiftId },
      });
      if (sourceShift.status === ShiftStatus.OPEN) {
        await tx.cashTransaction.create({
          data: {
            branchId: transfer.branchId,
            shiftId: transfer.fromShiftId,
            employeeId: transfer.fromShift.employeeId,
            cashTransferId: transfer.id,
            type: CashTransactionType.CASH_IN,
            amount: transfer.amount,
            reason: reason ?? "Cash transfer rejected and returned",
            createdById: user.id,
          },
        });
      }

      return tx.cashTransfer.update({
        where: { id },
        data: {
          status:
            sourceShift.status === ShiftStatus.OPEN
              ? CashTransferStatus.REJECTED
              : CashTransferStatus.DISPUTED,
          reason: reason ?? transfer.reason,
          rejectedAt: new Date(),
        },
        include: {
          fromShift: { include: { employee: true } },
          toShift: { include: { employee: true } },
        },
      });
    };

    if (!decision || decision.kind !== "CLAIMED" || !requestHash) {
      return this.prisma.$transaction(rejectTransfer);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const rejected = await rejectTransfer(tx);
        await this.idempotency!.complete(
          decision.record.id,
          {
            requestHash,
            responseStatus: 200,
            responseBody: {
              cashTransferId: rejected.id,
              status: rejected.status,
            },
            resourceType: "CASH_TRANSFER",
            resourceId: rejected.id,
          },
          tx,
        );
        return rejected;
      });
    } catch (error) {
      await this.idempotency!.fail(
        decision.record.id,
        requestHash,
        "CASH_TRANSFER_REJECT_FAILED",
      ).catch(() => undefined);
      throw error;
    }
  }

  private assertCashReceiver(user: AuthenticatedUser) {
    if (
      !user.employeeId ||
      !user.roles.some((role) =>
        ["CASHIER", "BRANCH_MANAGER", "SUPER_ADMIN"].includes(role),
      )
    ) {
      throw new ForbiddenException(
        "Pulni faqat kassir yoki mas'ul menejer qabul qiladi",
      );
    }
  }

  /**
   * Free cash is reconstructed as FIFO source buckets. Every debit consumes
   * the oldest remaining source; the new handover snapshots the exact buckets
   * it consumes. This makes partial handovers explainable without rewriting
   * historical orders or payments.
   */
  private async createTransferAllocations(
    tx: Prisma.TransactionClient,
    cashTransferId: string,
    shiftId: string,
    requestedAmount: Prisma.Decimal,
  ) {
    const shift = await tx.shift.findUniqueOrThrow({
      where: { id: shiftId },
      select: { branchId: true, openingBalance: true },
    });
    const transactions = await tx.cashTransaction.findMany({
      where: { shiftId, branchId: shift.branchId },
      orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        type: true,
        amount: true,
        orderId: true,
        paymentId: true,
        cashTransferId: true,
        reason: true,
        order: {
          select: {
            orderNumber: true,
            displayOrderNumber: true,
          },
        },
        cashTransfer: {
          select: {
            allocations: {
              orderBy: { createdAt: "asc" },
              select: {
                sourceTransactionId: true,
                orderId: true,
                paymentId: true,
                sourceType: true,
                sourceLabel: true,
                amount: true,
              },
            },
          },
        },
      },
    });

    type Bucket = {
      sourceTransactionId: string | null;
      orderId: string | null;
      paymentId: string | null;
      sourceType: string;
      sourceLabel: string | null;
      remaining: Prisma.Decimal;
    };
    const buckets: Bucket[] = [];
    const hasOpeningEntry = transactions.some(
      (item) =>
        item.type === CashTransactionType.OPENING ||
        item.type === CashTransactionType.OPENING_BALANCE,
    );
    if (!hasOpeningEntry && shift.openingBalance.greaterThan(0)) {
      buckets.push({
        sourceTransactionId: null,
        orderId: null,
        paymentId: null,
        sourceType: "OPENING_BALANCE",
        sourceLabel: "Smena boshlang'ich qoldig'i",
        remaining: shift.openingBalance,
      });
    }

    const creditTypes: CashTransactionType[] = [
      CashTransactionType.OPENING,
      CashTransactionType.OPENING_BALANCE,
      CashTransactionType.SALE,
      CashTransactionType.INCOME,
      CashTransactionType.CASH_IN,
    ];
    const debitTypes: CashTransactionType[] = [
      CashTransactionType.REFUND,
      CashTransactionType.EXPENSE,
      CashTransactionType.WITHDRAW,
      CashTransactionType.CASH_OUT,
    ];

    const consume = (amount: Prisma.Decimal) => {
      let remainder = amount;
      for (const bucket of buckets) {
        if (remainder.lessThanOrEqualTo(0)) break;
        if (bucket.remaining.lessThanOrEqualTo(0)) continue;
        const used = Prisma.Decimal.min(bucket.remaining, remainder);
        bucket.remaining = bucket.remaining.sub(used);
        remainder = remainder.sub(used);
      }
      return remainder;
    };

    for (const item of transactions) {
      if (creditTypes.includes(item.type)) {
        if (
          item.type === CashTransactionType.CASH_IN &&
          item.cashTransferId &&
          item.cashTransfer?.allocations.length
        ) {
          for (const allocation of item.cashTransfer.allocations) {
            buckets.push({
              sourceTransactionId: allocation.sourceTransactionId,
              orderId: allocation.orderId,
              paymentId: allocation.paymentId,
              sourceType: allocation.sourceType,
              sourceLabel: allocation.sourceLabel,
              remaining: allocation.amount,
            });
          }
          continue;
        }
        const orderNumber =
          item.order?.displayOrderNumber ?? item.order?.orderNumber;
        buckets.push({
          sourceTransactionId: item.id,
          orderId: item.orderId,
          paymentId: item.paymentId,
          sourceType: item.type,
          sourceLabel: orderNumber
            ? `Buyurtma #${orderNumber}`
            : item.reason?.trim() || this.cashSourceLabel(item.type),
          remaining: item.amount,
        });
      } else if (debitTypes.includes(item.type)) {
        consume(item.amount);
      }
    }

    let remainder = requestedAmount;
    const allocations: Array<{
      cashTransferId: string;
      sourceTransactionId: string | null;
      orderId: string | null;
      paymentId: string | null;
      sourceType: string;
      sourceLabel: string | null;
      amount: Prisma.Decimal;
    }> = [];
    for (const bucket of buckets) {
      if (remainder.lessThanOrEqualTo(0)) break;
      if (bucket.remaining.lessThanOrEqualTo(0)) continue;
      const used = Prisma.Decimal.min(bucket.remaining, remainder);
      allocations.push({
        cashTransferId,
        sourceTransactionId: bucket.sourceTransactionId,
        orderId: bucket.orderId,
        paymentId: bucket.paymentId,
        sourceType: bucket.sourceType,
        sourceLabel: bucket.sourceLabel,
        amount: used,
      });
      remainder = remainder.sub(used);
    }

    if (remainder.greaterThan(0)) {
      throw new BadRequestException(
        "Pul tarkibi joriy qoldiq bilan mos kelmadi. Smenani yangilab qayta urinib ko'ring.",
      );
    }

    if (allocations.length > 0) {
      await tx.cashTransferAllocation.createMany({ data: allocations });
    }
  }

  private cashSourceLabel(type: CashTransactionType): string {
    const labels: Partial<Record<CashTransactionType, string>> = {
      OPENING: "Smena ochilishi",
      OPENING_BALANCE: "Boshlang'ich qoldiq",
      SALE: "Naqd savdo",
      INCOME: "Boshqa kirim",
      CASH_IN: "Xodimdan qabul qilingan naqd",
    };
    return labels[type] ?? type;
  }

  private async assertCanInspectCashTransfer(
    user: AuthenticatedUser,
    transfer: {
      branchId: string;
      fromShift: { employeeId: string };
      toShift: { employeeId: string } | null;
      toShiftId: string | null;
      status: CashTransferStatus;
    },
  ): Promise<void> {
    if (
      user.employeeId === transfer.fromShift.employeeId ||
      user.employeeId === transfer.toShift?.employeeId ||
      hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH)
    ) {
      return;
    }

    if (
      transfer.status === CashTransferStatus.PENDING &&
      !transfer.toShiftId &&
      user.employeeId
    ) {
      this.assertCashReceiver(user);
      const receiverShift = await this.prisma.shift.findFirst({
        where: {
          employeeId: user.employeeId,
          branchId: transfer.branchId,
          status: ShiftStatus.OPEN,
        },
        select: { id: true },
      });
      if (receiverShift) return;
    }

    throw new ForbiddenException("Boshqa xodim smenasini ko'rish mumkin emas");
  }

  private transferAllocationInclude() {
    return {
      include: {
        sourceTransaction: {
          select: { id: true, type: true, occurredAt: true, reason: true },
        },
        order: {
          select: {
            id: true,
            orderNumber: true,
            displayOrderNumber: true,
            total: true,
            createdAt: true,
          },
        },
        payment: {
          select: {
            id: true,
            amount: true,
            status: true,
            method: { select: { code: true, name: true } },
          },
        },
      },
    } as const;
  }

  private calculateShiftTotals(
    payments: ShiftPayment[],
    cashTransactions: ShiftCashItem[],
    orderCount: number,
  ) {
    const paymentTotals = calculateShiftPaymentTotals(payments, cashTransactions);
    const expensesTotal = this.sumCashTransactions(cashTransactions, [
      CashTransactionType.EXPENSE,
    ]);
    const incomeTotal = this.sumCashTransactions(cashTransactions, [
      CashTransactionType.INCOME,
      CashTransactionType.CASH_IN,
    ]);
    const refundsTotal = this.sumCashTransactions(cashTransactions, [
      CashTransactionType.REFUND,
    ]);

    return {
      ...paymentTotals,
      expensesTotal,
      incomeTotal,
      refundsTotal,
      orderCount,
    };
  }

  private async loadShiftCloseSnapshot(
    tx: Prisma.TransactionClient,
    shift: { id: string; branchId: string; openingBalance: Prisma.Decimal },
  ) {
    const shiftRevenue = { shiftId: shift.id, branchId: shift.branchId };
    const payments = await readShiftSalePayments(tx, shift);
    const cashTransactions = await tx.cashTransaction.findMany({
      where: shiftRevenue,
      select: { amount: true, paymentId: true, type: true, ...shiftCashOrderStatus },
    });
    const orderCount = await tx.order.count({
      where: {
        branchId: shift.branchId,
        AND: [
          {
            OR: [
              { shiftId: shift.id },
              { revenueRecords: { some: shiftRevenue } },
            ],
          },
        ],
      },
    });
    const totals = this.calculateShiftTotals(
      payments,
      cashTransactions,
      orderCount,
    );

    return {
      totals,
      expectedCash: this.calculateExpectedCash(
        shift.openingBalance,
        // Voiding a sale does not itself remove physical cash. Refund/withdrawal
        // ledger entries, not the report filter, reconcile the drawer.
        {
          ...totals,
          cashTotal: calculateShiftPaymentTotals(payments, cashTransactions, {
            includeCancelled: true,
          }).cashTotal,
        },
        cashTransactions,
      ),
      currentCash: calculateCashBalance(
        shift.openingBalance,
        cashTransactions,
      ),
    };
  }

  private calculateExpectedCash(
    openingBalance: Prisma.Decimal,
    totals: {
      cashTotal: Prisma.Decimal;
      expensesTotal: Prisma.Decimal;
      incomeTotal: Prisma.Decimal;
      refundsTotal: Prisma.Decimal;
    },
    cashTransactions: { amount: Prisma.Decimal; type: CashTransactionType }[],
  ) {
    const withdrawalsTotal = this.sumCashTransactions(cashTransactions, [
      CashTransactionType.WITHDRAW,
      CashTransactionType.CASH_OUT,
    ]);

    return openingBalance
      .add(totals.cashTotal)
      .add(totals.incomeTotal)
      .sub(totals.expensesTotal)
      .sub(totals.refundsTotal)
      .sub(withdrawalsTotal);
  }

  private sumCashTransactions(
    cashTransactions: { amount: Prisma.Decimal; type: CashTransactionType }[],
    types: CashTransactionType[],
  ) {
    return cashTransactions.reduce(
      (total, transaction) =>
        types.includes(transaction.type)
          ? total.add(transaction.amount)
          : total,
      new Prisma.Decimal(0),
    );
  }

  private async assertDelegatedShiftTarget(
    tx: Prisma.TransactionClient,
    employeeId: string,
    tenantId: string,
  ): Promise<void> {
    const roleSelection = {
      where: { role: { isActive: true } },
      select: { role: { select: {
        code: true,
        permissions: { select: { permission: { select: { code: true } } } },
      } } },
    } as const;
    const membership = await tx.tenantMembership.findFirst({
      where: { tenantId, status: "ACTIVE", user: { employee: { id: employeeId } } },
      select: { roles: roleSelection },
    });
    const legacy = membership ? null : await tx.user.findFirst({
      where: { employee: { id: employeeId } },
      select: { roles: roleSelection },
    });
    const roles = (membership ?? legacy)?.roles.map(({ role }) => role) ?? [];
    if (isStaffManagement(
      roles.map((role) => role.code),
      roles.flatMap((role) => role.permissions.map(({ permission }) => permission.code)),
    )) {
      throw new ForbiddenException("Boshqaruv roli bilan ishchi smenasini ochib bo‘lmaydi.");
    }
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

  private async assertDeviceInBranch(
    tx: Prisma.TransactionClient,
    deviceId: string | undefined,
    branchId: string,
  ): Promise<void> {
    if (!deviceId) {
      return;
    }

    const device = await tx.device.findFirst({
      where: { id: deviceId, branchId, isActive: true },
    });

    if (!device) {
      throw new NotFoundException("Device not found");
    }
  }

  private resolveTargetEmployee(
    employeeId: string | undefined,
    user: AuthenticatedUser,
  ): string | undefined {
    if (!employeeId || employeeId === user.employeeId) {
      return user.employeeId;
    }

    if (this.canManageBranchShift(user)) {
      return employeeId;
    }

    throw new ForbiddenException("Cannot operate another employee shift");
  }

  private assertCanOperateShift(
    user: AuthenticatedUser,
    shiftEmployeeId: string,
  ): void {
    if (
      shiftEmployeeId === user.employeeId ||
      this.canManageBranchShift(user)
    ) {
      return;
    }

    throw new ForbiddenException("Cannot operate another employee shift");
  }

  private canManageBranchShift(user: AuthenticatedUser): boolean {
    return hasPermission(user, PERMISSIONS.SHIFT_VIEW_BRANCH);
  }

  private isRetryableTransactionConflict(error: unknown): boolean {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      return true;
    }

    if (
      error instanceof Prisma.PrismaClientUnknownRequestError &&
      /write conflict|deadlock|could not serialize access/i.test(error.message)
    ) {
      return true;
    }

    if (
      error instanceof Error &&
      /write conflict|deadlock|could not serialize access/i.test(error.message)
    ) {
      return true;
    }

    return false;
  }

  private shiftInclude() {
    return {
      branch: { select: { id: true, code: true, name: true } },
      employee: { select: { id: true, firstName: true, lastName: true } },
      device: { select: { id: true, name: true, type: true } },
    } satisfies Prisma.ShiftInclude;
  }
}
