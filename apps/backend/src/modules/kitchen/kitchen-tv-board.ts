import { ForbiddenException } from "@nestjs/common";
import { KitchenTicketStatus, OrderSource, OrderStatus, OrderType, Prisma } from "@prisma/client";
import { assertBranchBelongsToActor } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { PrismaService } from "../../prisma/prisma.service";
import type { SettingsService } from "../settings/settings.service";

export const kitchenTvSettings = [
  "kitchen_tv_dine_in",
  "kitchen_tv_takeaway",
  "kitchen_tv_telegram",
] as const;

export function kitchenTvChannels(dineIn: boolean, takeaway: boolean, telegram: boolean): Prisma.OrderWhereInput[] {
  return [
    ...(dineIn ? [{ type: OrderType.DINE_IN }] : []),
    ...(takeaway ? [{ type: OrderType.TAKEAWAY, source: { not: OrderSource.TELEGRAM } }] : []),
    ...(telegram ? [{ type: OrderType.TAKEAWAY, source: OrderSource.TELEGRAM }] : []),
  ];
}

export async function readKitchenTvBoard(
  prisma: PrismaService,
  settings: SettingsService | undefined,
  actor: AuthenticatedUser,
) {
  const { id, branchId, employeeId } = actor;
  if (actor.roles.length !== 1 || actor.roles[0] !== "KITCHEN_TV" || !branchId || !employeeId || actor.isGlobalScope) {
    throw new ForbiddenException("Bu ekran alohida filial TV hisobiga mo'ljallangan.");
  }
  const tenantId = await assertBranchBelongsToActor(prisma, actor, branchId);
  const [feature, employee] = await Promise.all([
    prisma.tenantFeature.findUnique({
      where: { tenantId_code: { tenantId, code: "TV_DISPLAY" } },
      select: { isEnabled: true },
    }),
    prisma.employee.findFirst({
      where: { id: employeeId, userId: id, branchId, status: "ACTIVE" },
      select: { id: true },
    }),
  ]);
  if (!feature?.isEnabled || !employee) throw new ForbiddenException("Bu hisob uchun TV ekrani mavjud emas.");

  const enabled = settings
    ? await Promise.all(kitchenTvSettings.map((key) => settings.getBool(key, tenantId)))
    : [true, true, false];
  const channels = kitchenTvChannels(enabled[0] === true, enabled[1] === true, enabled[2] === true);
  if (!channels.length) return { queued: [], ready: [] };

  const readColumn = (status: OrderStatus[], tickets: KitchenTicketStatus[], ready: boolean) =>
    prisma.order.findMany({
      where: {
        tenantId, branchId, type: { not: OrderType.DELIVERY }, OR: channels, status: { in: status },
        kitchenTickets: { some: { status: { in: tickets } } },
      },
      select: { displayOrderNumber: true, orderNumber: true },
      orderBy: ready ? [{ updatedAt: "desc" }, { id: "asc" }] : [{ createdAt: "asc" }, { id: "asc" }],
      take: 48,
    });

  // A single snapshot avoids showing an order in both columns when it becomes ready mid-refresh.
  const [queued, ready] = await prisma.$transaction([
    readColumn(
      [OrderStatus.NEW, OrderStatus.CONFIRMED, OrderStatus.PREPARING],
      [KitchenTicketStatus.NEW, KitchenTicketStatus.ACCEPTED, KitchenTicketStatus.COOKING, KitchenTicketStatus.READY],
      false,
    ),
    readColumn([OrderStatus.READY], [KitchenTicketStatus.READY], true),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const numbers = (orders: typeof queued) => orders.map((row) => row.displayOrderNumber || row.orderNumber);
  return { queued: numbers(queued), ready: numbers(ready) };
}
