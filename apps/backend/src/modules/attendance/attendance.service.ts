import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import {
  attendanceStateAfter,
  attendanceTransition,
  type AttendanceAction,
} from "./attendance-policy";

const featureCode = "STAFF_ATTENDANCE";
const pageSize = 50;
const uuidV4 =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const eventFields = {
  sequence: true,
  action: true,
  occurredAt: true,
} satisfies Prisma.AttendanceEventSelect;

@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  private scope(user: AuthenticatedUser) {
    if (process.env.MAZETTO_ATTENDANCE_ENABLED !== "true") {
      throw new NotFoundException();
    }

    const { tenantId, membershipId, employeeId, branchId, id: userId } = user;
    if (!tenantId || !membershipId || !employeeId || !branchId) {
      throw new ForbiddenException(
        "Bu amal faol filial xodimiga ruxsat etiladi",
      );
    }

    return { tenantId, membershipId, employeeId, branchId, userId };
  }

  private async assertAssigned(
    db: Prisma.TransactionClient,
    scope: ReturnType<AttendanceService["scope"]>,
  ) {
    const { tenantId, membershipId, employeeId, branchId, userId } = scope;
    const assignment = await db.tenantMembership.findFirst({
      where: {
        id: membershipId,
        tenantId,
        userId,
        branchId,
        status: "ACTIVE",
        tenant: { status: "ACTIVE" },
        branch: { id: branchId, tenantId, isActive: true },
        roles: {
          some: {
            role: {
              isActive: true,
              code: { not: { startsWith: "PLATFORM_" } },
            },
          },
        },
        user: {
          isActive: true,
          employee: { id: employeeId, branchId, status: "ACTIVE" },
        },
      },
      select: {
        branch: { select: { timezone: true } },
        tenant: {
          select: {
            features: {
              where: { code: featureCode, isEnabled: true },
              select: { id: true },
            },
          },
        },
      },
    });
    if (!assignment?.branch) {
      throw new ForbiddenException(
        "Bu amal faol filial xodimiga ruxsat etiladi",
      );
    }
    if (assignment.tenant.features.length === 0) {
      throw new NotFoundException();
    }
    return assignment.branch.timezone;
  }

  async history(user: AuthenticatedUser, before?: number) {
    const scope = this.scope(user);
    return this.prisma.$transaction(
      async (tx) => {
        const timezone = await this.assertAssigned(tx, scope);
        const { tenantId, employeeId, branchId } = scope;
        const self = { tenantId, employeeId };
        const latest = await tx.attendanceEvent.findFirst({
          where: self,
          orderBy: { sequence: "desc" },
          select: { action: true, branchId: true },
        });
        const rows = await tx.attendanceEvent.findMany({
          where: {
            ...self,
            branchId,
            ...(before === undefined ? {} : { sequence: { lt: before } }),
          },
          orderBy: { sequence: "desc" },
          take: pageSize + 1,
          select: eventFields,
        });
        const state = attendanceStateAfter(latest?.action);
        const requiresReview = Boolean(
          latest && latest.branchId !== branchId && state !== "OFF_DUTY",
        );
        const events = rows.slice(0, pageSize);
        return {
          state: requiresReview ? "TRANSFER_REVIEW" : state,
          timezone,
          events,
          nextBefore:
            rows.length > pageSize ? (events.at(-1)?.sequence ?? null) : null,
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async record(
    user: AuthenticatedUser,
    action: AttendanceAction,
    suppliedKey?: string,
  ) {
    const scope = this.scope(user);
    if (typeof suppliedKey !== "string" || !uuidV4.test(suppliedKey)) {
      throw new BadRequestException("Idempotency-Key UUID v4 bo‘lishi kerak");
    }
    const idempotencyKey = suppliedKey.toLowerCase();
    const { tenantId, employeeId, branchId, userId } = scope;
    const self = { tenantId, employeeId };

    return this.prisma.$transaction(
      async (tx) => {
        // The employee row serializes attendance actions across API instances and shifts.
        const employee = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} AND "userId" = ${userId} FOR UPDATE
      `;
        if (employee.length !== 1) {
          throw new ForbiddenException(
            "Bu amal faol filial xodimiga ruxsat etiladi",
          );
        }
        await this.assertAssigned(tx, scope);

        const replay = await tx.attendanceEvent.findUnique({
          where: {
            tenantId_employeeId_idempotencyKey: { ...self, idempotencyKey },
          },
          select: { ...eventFields, branchId: true },
        });
        if (replay) {
          if (replay.action !== action || replay.branchId !== branchId) {
            throw new ConflictException(
              "Bu amal kaliti boshqa davomat hodisasi uchun ishlatilgan",
            );
          }
          const { sequence, action: savedAction, occurredAt } = replay;
          return {
            event: { sequence, action: savedAction, occurredAt },
            replayed: true,
          };
        }

        const previous = await tx.attendanceEvent.findFirst({
          where: self,
          orderBy: { sequence: "desc" },
          select: { sequence: true, action: true, branchId: true },
        });
        const state = attendanceStateAfter(previous?.action);
        if (
          previous &&
          previous.branchId !== branchId &&
          state !== "OFF_DUTY"
        ) {
          throw new ConflictException("Avvalgi filialda davomat yakunlanmagan");
        }
        if (!attendanceTransition(state, action)) {
          throw new ConflictException(
            "Hozirgi holatda bu davomat amali mumkin emas",
          );
        }

        const event = await tx.attendanceEvent.create({
          data: {
            ...self,
            branchId,
            sequence: (previous?.sequence ?? 0) + 1,
            action,
            idempotencyKey,
          },
          select: eventFields,
        });
        return { event, replayed: false };
      },
      { isolationLevel: "ReadCommitted" },
    );
  }
}
