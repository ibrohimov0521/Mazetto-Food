import assert from "node:assert/strict";
import { KitchenTicketStatus, OrderSource, OrderStatus, OrderType } from "@prisma/client";
import { PrismaService } from "../src/prisma/prisma.service";
import { readKitchenTvBoard } from "../src/modules/kitchen/kitchen-tv-board";
import { SettingsService } from "../src/modules/settings/settings.service";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";

async function main() {
  assertDisposableLoopbackDatabase(process.env.DATABASE_URL, "kitchen_tv_qa", "15433");
  const prisma = new PrismaService();
  await prisma.$connect();
  try {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: "KITCHEN_TV" }, include: { permissions: true } });
    assert.ok(role.isSystem && role.isBranchScoped);
    assert.equal(role.permissions.length, 0);
    const branch = await prisma.branch.create({ data: { name: "TV test", code: "TVTEST" } });
    const otherBranch = await prisma.branch.create({ data: { name: "Other branch", code: "TVTEST2", tenantId: branch.tenantId } });
    const user = await prisma.user.create({ data: { email: "tv-test@example.test", displayName: "TV test" } });
    const employee = await prisma.employee.create({ data: {
      userId: user.id, branchId: branch.id, employeeCode: "TVTEST", firstName: "TV", status: "ACTIVE",
    } });
    const actor: AuthenticatedUser = { id: user.id, branchId: branch.id, employeeId: employee.id, roles: ["KITCHEN_TV"], permissions: [] };
    const feature = { tenantId: branch.tenantId, code: "TV_DISPLAY" };
    const settings = new SettingsService(prisma, { getClient: () => null } as never);
    const board = () => readKitchenTvBoard(prisma, settings, actor);
    await assert.rejects(board, /mavjud emas/);
    await prisma.tenantFeature.upsert({
      where: { tenantId_code: feature }, update: { isEnabled: true }, create: { ...feature, isEnabled: true },
    });
    async function add(number: string, type: OrderType, source: OrderSource,
      status: OrderStatus = OrderStatus.PREPARING, branchId = branch.id, ticket = true) {
      return prisma.order.create({ data: {
        tenantId: branch.tenantId, branchId, type, source, status,
        orderNumber: "internal-" + number, displayOrderNumber: number,
        customerName: "Not for TV", customerPhone: "+998900000000", deliveryAddress: "Not for TV",
        ...(ticket ? { kitchenTickets: { create: { ticketNumber: "T-" + number,
          status: status === OrderStatus.READY ? KitchenTicketStatus.READY : KitchenTicketStatus.COOKING } } } : {}),
      } });
    }
    const dine = await add("Z101", OrderType.DINE_IN, OrderSource.POS);
    await add("S102", OrderType.TAKEAWAY, OrderSource.POS, OrderStatus.READY);
    await add("T103", OrderType.TAKEAWAY, OrderSource.TELEGRAM);
    await add("D104", OrderType.DELIVERY, OrderSource.TELEGRAM, OrderStatus.READY);
    await add("X105", OrderType.DINE_IN, OrderSource.POS, OrderStatus.CANCELLED);
    await add("X106", OrderType.DINE_IN, OrderSource.POS, OrderStatus.PREPARING, otherBranch.id);
    await add("X107", OrderType.DINE_IN, OrderSource.POS, OrderStatus.PREPARING, branch.id, false);
    assert.deepEqual(await board(), { queued: ["Z101"], ready: ["S102"] });
    const admin = { ...actor, roles: ["SUPER_ADMIN"], permissions: ["*"] };
    await settings.updateSetting("kitchen_tv_dine_in", "false", admin);
    await settings.updateSetting("kitchen_tv_telegram", "true", admin);
    assert.deepEqual(await board(), { queued: ["T103"], ready: ["S102"] });
    await settings.updateSetting("kitchen_tv_dine_in", "true", admin);
    await settings.updateSetting("kitchen_tv_takeaway", "false", admin);
    await settings.updateSetting("kitchen_tv_telegram", "false", admin);
    await prisma.order.update({ where: { id: dine.id }, data: { status: OrderStatus.READY } });
    await prisma.kitchenTicket.updateMany({ where: { orderId: dine.id }, data: { status: KitchenTicketStatus.READY } });
    assert.deepEqual(await board(), { queued: [], ready: ["Z101"] });
    await prisma.order.update({ where: { id: dine.id }, data: { status: OrderStatus.COMPLETED } });
    assert.deepEqual(await board(), { queued: [], ready: [] });
    await assert.rejects(() => readKitchenTvBoard(prisma, settings, admin), /TV hisobiga/);
    await assert.rejects(() => readKitchenTvBoard(prisma, settings, { ...actor, roles: ["KITCHEN_TV", "KITCHEN"] }), /TV hisobiga/);
    await assert.rejects(() => readKitchenTvBoard(prisma, settings, { ...actor, branchId: otherBranch.id }), /mavjud emas/);
    await prisma.employee.update({ where: { id: employee.id }, data: { status: "TERMINATED" } });
    await assert.rejects(board, /mavjud emas/);
    console.log("PASS: dedicated role, scoped queues, channel settings, ready transition, no private fields");
  } finally {
    await prisma.onModuleDestroy();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
