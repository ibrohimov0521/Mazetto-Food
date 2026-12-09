import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  hasAllPermissions,
  hasPermission,
} from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";

type EmployeeEvidence = {
  id: string;
  firstName: string;
  lastName: string | null;
  branch: { tenantId: string };
};
type UserEvidence = { id: string; displayName: string | null };
type RecordedActor = {
  id: string;
  name: string | null;
  kind: "EMPLOYEE" | "ACCOUNT";
};
type Moment = { at: Date | null; actor: RecordedActor | null };
const employeeSelect = {
  id: true,
  firstName: true,
  lastName: true,
  branch: { select: { tenantId: true } },
} as const;
const accountSelect = { id: true, displayName: true } as const;
const orderMilestones = [
  "CONFIRMED",
  "PREPARING",
  "READY",
  "SERVED",
  "COMPLETED",
] as const;
const kitchenMilestones = [
  "KitchenTicketMarkedReady",
  "KitchenTicketHandedOff",
];
const openingTypes = ["OPENING_BALANCE", "OPENING"] as const;
const closingTypes = ["CLOSING_BALANCE", "CLOSING"] as const;

function employeeActor(
  value: EmployeeEvidence | null | undefined,
  tenantId: string,
): RecordedActor | null {
  if (!value || value.branch.tenantId !== tenantId) return null;
  return {
    id: value.id,
    name:
      [value.firstName, value.lastName].filter(Boolean).join(" ").trim() ||
      null,
    kind: "EMPLOYEE",
  };
}

function accountActor(
  id: string | null,
  value?: UserEvidence | null,
): RecordedActor | null {
  if (!id) return null;
  return { id, name: value?.displayName?.trim() || null, kind: "ACCOUNT" };
}

// If multiple rows claim the same lifecycle transition, do not infer an actor.
function uniqueActor<
  T extends { createdById: string | null; createdBy: UserEvidence | null },
>(matches: T[]) {
  const row = matches.length === 1 ? matches[0] : undefined;
  return row ? accountActor(row.createdById, row.createdBy) : null;
}

@Injectable()
export class OperationsHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async order(id: string, actor: AuthenticatedUser) {
    if (
      !hasAllPermissions(actor, [
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.ORDER_VIEW,
      ])
    ) {
      throw new ForbiddenException();
    }
    return this.prisma.$transaction(
      async (tx) => {
        const { tenantId, branchId } = await resolveRestaurantScope(tx, actor);
        const order = await tx.order.findFirst({
          where: {
            id,
            tenantId,
            branch: { tenantId },
            ...(branchId ? { branchId } : {}),
          },
          select: {
            id: true,
            type: true,
            createdAt: true,
            acceptedAt: true,
            createdBy: { select: employeeSelect },
            acceptedBy: { select: employeeSelect },
            statusHistory: {
              where: { toStatus: { in: [...orderMilestones] } },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              select: {
                toStatus: true,
                createdAt: true,
                changedByEmployee: { select: employeeSelect },
                changedByUser: { select: accountSelect },
                changedByUserId: true,
              },
            },
          },
        });
        if (!order) throw new NotFoundException("Buyurtma topilmadi.");
        const moment = (status: (typeof orderMilestones)[number]): Moment => {
          const row = order.statusHistory.find(
            (event) => event.toStatus === status,
          );
          return {
            at: row?.createdAt ?? null,
            actor:
              employeeActor(row?.changedByEmployee, tenantId) ??
              accountActor(row?.changedByUserId ?? null, row?.changedByUser),
          };
        };
        const accepted = moment("CONFIRMED");
        const milestones = {
          created: {
            at: order.createdAt,
            actor: employeeActor(order.createdBy, tenantId),
          },
          accepted: {
            at: order.acceptedAt ?? accepted.at,
            actor: employeeActor(order.acceptedBy, tenantId) ?? accepted.actor,
          },
          preparing: moment("PREPARING"),
          ready: moment("READY"),
          served: moment("SERVED"),
          completed: moment("COMPLETED"),
        };

        const kitchenEnabled =
          hasPermission(actor, PERMISSIONS.KITCHEN_VIEW) &&
          (await tx.tenantFeature.findFirst({
            where: { tenantId, code: "KITCHEN_DISPLAY", isEnabled: true },
            select: { id: true },
          }));
        if (!kitchenEnabled) return { type: order.type, milestones };

        const kitchen = await tx.kitchenTicketEvent.findMany({
          where: {
            ticket: { orderId: order.id },
            eventType: { in: kitchenMilestones },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            createdAt: true,
            actorId: true,
            eventType: true,
            ticket: { select: { ticketNumber: true, revisionNumber: true } },
          },
        });
        const ids = [
          ...new Set(
            kitchen.flatMap((event) => (event.actorId ? [event.actorId] : [])),
          ),
        ];
        const accounts = ids.length
          ? await tx.user.findMany({
              where: {
                id: { in: ids },
                tenantMemberships: { some: { tenantId } },
              },
              select: accountSelect,
            })
          : [];
        const names = new Map(accounts.map((account) => [account.id, account]));
        return {
          type: order.type,
          milestones,
          kitchen: kitchen.map((event) => ({
            event:
              event.eventType === "KitchenTicketHandedOff"
                ? "HANDOFF"
                : "READY",
            at: event.createdAt,
            actor: accountActor(
              event.actorId,
              event.actorId ? names.get(event.actorId) : null,
            ),
            ticket: event.ticket,
          })),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async shift(id: string, actor: AuthenticatedUser) {
    if (
      !hasAllPermissions(actor, [
        PERMISSIONS.ADMIN_ACCESS,
        PERMISSIONS.SHIFT_VIEW_BRANCH,
        PERMISSIONS.AUDIT_VIEW,
      ])
    ) {
      throw new ForbiddenException();
    }
    return this.prisma.$transaction(
      async (tx) => {
        const { tenantId, branchId } = await resolveRestaurantScope(tx, actor);
        const shift = await tx.shift.findFirst({
          where: {
            id,
            branch: { tenantId },
            ...(branchId ? { branchId } : {}),
          },
          select: {
            id: true,
            branchId: true,
            status: true,
            openedAt: true,
            closedAt: true,
            orderCount: true,
          },
        });
        if (!shift) throw new NotFoundException("Smena topilmadi.");
        const ledger = await tx.cashTransaction.findMany({
          where: {
            shiftId: shift.id,
            branchId: shift.branchId,
            type: { in: [...openingTypes, ...closingTypes] },
          },
          select: {
            type: true,
            createdById: true,
            createdBy: { select: accountSelect },
          },
        });
        const shiftLink = { shiftId: shift.id, branchId: shift.branchId };
        const where: Prisma.OrderWhereInput = {
          tenantId,
          branchId: shift.branchId,
          OR: [{ shiftId: shift.id }, { revenueRecords: { some: shiftLink } }],
        };
        const groups = await tx.order.groupBy({
          where,
          by: ["status", "paymentStatus"],
          _count: { _all: true },
        });
        const counts = { linked: 0, completed: 0, cancelled: 0, paid: 0 };
        for (const group of groups) {
          const size = group._count._all;
          counts.linked += size;
          if (group.status === "COMPLETED") counts.completed += size;
          if (group.status === "CANCELLED") counts.cancelled += size;
          if (
            group.paymentStatus === "PAID" ||
            group.paymentStatus === "SUCCESS"
          )
            counts.paid += size;
        }
        return {
          opened: {
            at: shift.openedAt,
            actor: uniqueActor(
              ledger.filter(
                (row) =>
                  row.type === "OPENING" || row.type === "OPENING_BALANCE",
              ),
            ),
          },
          closed: {
            at: shift.closedAt,
            actor: shift.closedAt
              ? uniqueActor(
                  ledger.filter(
                    (row) =>
                      row.type === "CLOSING" || row.type === "CLOSING_BALANCE",
                  ),
                )
              : null,
          },
          counts,
          orderCountAtClose:
            shift.status === "CLOSED" && shift.closedAt
              ? shift.orderCount
              : null,
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
}
