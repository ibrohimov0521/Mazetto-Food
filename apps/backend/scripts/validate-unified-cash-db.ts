import { IdempotencyService } from "../src/common/idempotency/idempotency.service";
import "reflect-metadata";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";
import { PERMISSIONS } from "../src/common/auth/permissions";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  IngredientUnit,
  KitchenTicketStatus,
  OrderSource,
  OrderStatus,
  PaymentStatus,
  Prisma,
  StockMovementType,
} from "@prisma/client";
import { CourierOrderStatus } from "../src/modules/customers/dto/list-customers.dto";
import { PrismaService } from "../src/prisma/prisma.service";
import { ShiftsService } from "../src/modules/shifts/shifts.service";
import { CashRegisterService } from "../src/modules/cash-register/cash-register.service";
import { KitchenService } from "../src/modules/kitchen/kitchen.service";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { OrdersService } from "../src/modules/orders/orders.service";
import { PaymentsService } from "../src/modules/payments/payments.service";
import { SettingsService } from "../src/modules/settings/settings.service";
import { CustomerCourierService } from "../src/modules/customers/customer-courier.service";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";

// This integration calls service methods directly. Give each actor the
// relevant permissions from the production role rather than a super-admin
// wildcard, which would conceal meaningful authorization differences.
const P = PERMISSIONS;
const fixtureRolePermissions: Readonly<Record<string, readonly string[]>> = {
  CASHIER: [
    P.POS_USE, P.ORDER_VIEW, P.ORDER_CREATE, P.ORDER_UPDATE, P.PAYMENT_CREATE,
    P.RECEIPT_VIEW, P.RECEIPT_PRINT, P.SHIFT_VIEW_OWN, P.SHIFT_OPEN,
    P.SHIFT_CLOSE, P.CASH_TRANSACTION_CREATE,
  ],
  KITCHEN: [P.KITCHEN_VIEW, P.KITCHEN_ACCEPT, P.KITCHEN_STATUS_UPDATE],
  COURIER: [
    P.COURIER_DELIVERY_VIEW, P.COURIER_DELIVERY_UPDATE, P.SHIFT_VIEW_OWN,
    P.SHIFT_OPEN, P.SHIFT_CLOSE, P.CASH_TRANSACTION_CREATE,
  ],
  WAITER: [P.TABLE_VIEW, P.ORDER_VIEW, P.ORDER_CREATE, P.ORDER_UPDATE, P.ORDER_SEND_KITCHEN],
  BRANCH_MANAGER: [
    P.ADMIN_ACCESS, P.SHIFT_VIEW_BRANCH, P.SHIFT_OPEN, P.SHIFT_CLOSE,
    P.CASH_HANDOVER_FORCE, P.CASH_TRANSACTION_CREATE, P.PAYMENT_REFUND,
  ],
  ADMIN: [P.ADMIN_ACCESS],
  ACCOUNTANT: [P.DASHBOARD_VIEW, P.PAYMENT_VIEW, P.REPORT_EXPENSES_VIEW],
};

async function main() {
  assert.equal(process.env.MAZETTO_CASH_DB_SMOKE, "1");
  assertDisposableLoopbackDatabase(process.env.DATABASE_URL, "cash_qa", [
    "5432",
    "5433",
    "15432",
  ]);
  const prisma = new PrismaService();
  await prisma.$connect();
  try {
    const id = Date.now().toString();
    const branch = await prisma.branch.create({
      data: {
        code: "CASHQA" + id,
        name: "Cash QA",
        isActive: true,
        acceptsOrders: true,
      },
    });
    const actor = async (
      name: string,
      roles: string[],
    ): Promise<AuthenticatedUser> => {
      const user = await prisma.user.create({
        data: { email: name + id + "@example.test", displayName: name },
      });
      const employee = await prisma.employee.create({
        data: {
          userId: user.id,
          branchId: branch.id,
          employeeCode: name + id,
          firstName: name,
          status: "ACTIVE",
        },
      });
      for (const code of roles) {
        const role = await prisma.role.upsert({
          where: { code },
          update: {},
          create: { code, name: code },
        });
        await prisma.userRole.create({
          data: { userId: user.id, roleId: role.id },
        });
      }
      return {
        id: user.id,
        employeeId: employee.id,
        branchId: branch.id,
        roles,
        permissions: [...new Set(roles.flatMap((role) => {
          const permissions = fixtureRolePermissions[role];
          assert.ok(permissions, "Unexpected integration fixture role: " + role);
          return permissions;
        }))],
      };
    };
    const worker = await actor("Worker", ["KITCHEN", "CASHIER", "COURIER"]);
    const receiver = await actor("Receiver", ["CASHIER"]);
    const branchManager = await actor("Manager", ["BRANCH_MANAGER"]);
    const cashOperator = await actor("CashOperator", ["CASHIER"]);
    const category = await prisma.category.create({
      data: { code: "CASHQA" + id, name: "QA" },
    });
    const product =
      (await prisma.product.findFirst({ where: { code: "CLASSIC_LAVASH" } })) ??
      (await prisma.product.create({
        data: {
          code: "CLASSIC_LAVASH",
          categoryId: category.id,
          name: "QA item",
          sellingPrice: 10000,
          isAvailable: true,
        },
      }));
    await prisma.paymentMethod.create({
      data: { branchId: branch.id, code: "CASH", name: "Cash", isActive: true },
    });
    await prisma.paymentMethod.create({
      data: { branchId: branch.id, code: "CARD", name: "Card", isActive: true },
    });
    const customer = await prisma.customer.create({
      data: {
        tenantId: branch.tenantId,
        phone: "qa-cash-" + id,
        name: "QA customer",
      },
    });
    const shifts = new ShiftsService(prisma, new IdempotencyService(prisma));
    const cash = new CashRegisterService(prisma, shifts);
    const settings = new SettingsService(prisma, {
      getClient: () => null,
    } as never);
    const kitchen = new KitchenService(
      prisma,
      {
        emitOrderCreated() {},
        emitOrderConfirmed() {},
        emitOrderSentToKitchen() {},
        emitOrderStatusChanged() {},
      } as never,
    );
    const payments = new PaymentsService(prisma, settings);
    const courier = new CustomerCourierService(prisma, kitchen, payments);
    const posEvents: string[] = [];
    const observedKitchen = new Proxy(kitchen, {
      get(target, property) {
        const value = Reflect.get(target, property, target);
        if (typeof value === "function") {
          const event =
            property === "emitOrderCreated"
              ? "created"
              : property === "emitOrderConfirmed"
                ? "confirmed"
                : property === "emitOrderSentToKitchen"
                  ? "sent-to-kitchen"
                  : null;
          if (event) {
            return (...args: unknown[]) => {
              posEvents.push(event);
              return Reflect.apply(value, target, args);
            };
          }
          return value.bind(target);
        }
        return value;
      },
    });
    const inventory = new InventoryService(prisma);
    const replayWarehouse = await prisma.warehouse.create({
      data: { branchId: branch.id, name: "Replay QA " + id },
    });
    const replayIngredient = await prisma.ingredient.create({
      data: { tenantId: branch.tenantId, name: "Replay QA " + id, unit: IngredientUnit.KG },
    });
    const replayMovement = {
      ingredientId: replayIngredient.id,
      warehouseId: replayWarehouse.id,
      type: StockMovementType.IN,
      quantity: new Prisma.Decimal(3),
      reason: "Concurrent replay test",
      sourceType: "QA_ORDER_ITEM",
      sourceId: "QA" + id,
      sourceItemId: "QA_ORDER_ITEM_" + id,
    };
    const replayResults = await Promise.all([
      prisma.$transaction((tx) =>
        inventory.applyStockMovement(tx, replayMovement),
      ),
      prisma.$transaction((tx) =>
        inventory.applyStockMovement(tx, replayMovement),
      ),
    ]);
    const [replayStock, replayMovementCount] = await Promise.all([
      prisma.stock.findUnique({
        where: {
          warehouseId_ingredientId: {
            warehouseId: replayWarehouse.id,
            ingredientId: replayIngredient.id,
          },
        },
      }),
      prisma.stockMovement.count({
        where: {
          sourceType: replayMovement.sourceType,
          sourceItemId: replayMovement.sourceItemId,
          ingredientId: replayIngredient.id,
          warehouseId: replayWarehouse.id,
        },
      }),
    ]);
    assert.equal(replayResults[0]!.id, replayResults[1]!.id);
    assert.equal(replayStock?.quantity.toFixed(3), "3.000");
    assert.equal(replayMovementCount, 1);

    const orders = new OrdersService(
      prisma,
      inventory,
      observedKitchen as never,
      undefined,
      undefined,
      settings,
    );
    // Existing legacy mixed assignments must not open a new own work shift
    // through either entry point, even when the actor has SHIFT_OPEN.
    const adminCashier = await actor("LegacyAdminCashier", ["ADMIN", "CASHIER"]);
    const accountantCourier = await actor("LegacyAccountantCourier", ["ACCOUNTANT", "COURIER"]);
    for (const manager of [branchManager, adminCashier, accountantCourier]) {
      assert.ok(manager.permissions.includes(P.SHIFT_OPEN));
      await assert.rejects(() => cash.openShift({ openingBalance: 0 }, manager), /ishchi smenasini/);
      await assert.rejects(() => cash.openCourierShift({ openingBalance: 0 }, manager), /ishchi smenasini/);
    }
    await assert.rejects(() => cash.openShift({
      employeeId: adminCashier.employeeId!,
      openingBalance: 0,
    }, branchManager), /ishchi smenasini/);
    assert.equal(await prisma.shift.count({
      where: { employeeId: { in: [branchManager, adminCashier, accountantCourier].map(({ employeeId }) => employeeId!) } },
    }), 0, "rejected management actions must not write any shift");

    const sourceShift = await shifts.openShift({ openingBalance: 0 }, worker);
    const targetShift = await shifts.openShift({ openingBalance: 0 }, receiver);
    const cashOperatorShift = await shifts.openShift(
      { openingBalance: 0 },
      cashOperator,
    );
    const parallelCashierA = await actor("ParallelCashierA", ["CASHIER"]);
    const parallelCashierB = await actor("ParallelCashierB", ["CASHIER"]);
    const concurrentOpenings = await Promise.all([
      shifts.openShift({ openingBalance: 0 }, parallelCashierA),
      shifts.openShift({ openingBalance: 0 }, parallelCashierB),
    ]);
    assert.notEqual(
      concurrentOpenings[0]!.shiftNumber,
      concurrentOpenings[1]!.shiftNumber,
      "parallel cashiers must receive distinct branch shift numbers",
    );

    const duplicateOpeningCashier = await actor("DuplicateOpening", [
      "CASHIER",
    ]);
    const duplicateOpenings = await Promise.allSettled([
      shifts.openShift({ openingBalance: 0 }, duplicateOpeningCashier),
      shifts.openShift({ openingBalance: 0 }, duplicateOpeningCashier),
    ]);
    assert.equal(
      duplicateOpenings.filter((result) => result.status === "fulfilled")
        .length,
      1,
      "one employee must not open two shifts concurrently",
    );
    assert.match(
      String(
        duplicateOpenings.find((result) => result.status === "rejected")
          ?.reason,
      ),
      /already has an open shift/,
    );

    let releaseShiftLock!: () => void;
    let signalShiftLocked!: () => void;
    const shiftLockReleased = new Promise<void>((resolve) => {
      releaseShiftLock = resolve;
    });
    const shiftLocked = new Promise<void>((resolve) => {
      signalShiftLocked = resolve;
    });
    const lockOwner = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "shifts" WHERE "id" = ${cashOperatorShift.id} FOR UPDATE`;
      signalShiftLocked();
      await shiftLockReleased;
    });
    await shiftLocked;
    let cashEntrySettled = false;
    const cashEntry = shifts
      .createCashTransaction(
        cashOperatorShift.id,
        { type: "INCOME", amount: 1234 },
        cashOperator,
      )
      .then(
        (entry) => {
          cashEntrySettled = true;
          return entry;
        },
        (error: unknown) => {
          cashEntrySettled = true;
          throw error;
        },
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const cashEntryWaitedForShiftLock = !cashEntrySettled;
    releaseShiftLock();
    await lockOwner;
    await cashEntry;
    assert.equal(
      cashEntryWaitedForShiftLock,
      true,
      "manual cash entries must serialize with shift close and transfers",
    );
    await assert.rejects(() =>
      shifts.openCourierShift({ openingBalance: 0 }, worker),
    );
    const balance = async (user = worker) =>
      (await cash.getCurrentShift(user))!.expectedCash.toNumber();
    const online = async (
      type: "DELIVERY" | "TAKEAWAY",
      total: number,
      status: OrderStatus = OrderStatus.READY,
    ) => {
      const order = await prisma.order.create({
        data: {
          tenantId: branch.tenantId,
          branchId: branch.id,
          source: OrderSource.WEB,
          type,
          status,
          total,
          subtotal: total,
          orderNumber: "QA" + crypto.randomUUID(),
          ...(type === "DELIVERY" ? { servedById: worker.employeeId! } : {}),
          kitchenTickets: {
            create: {
              status: "READY",
              ticketNumber: "QA" + crypto.randomUUID(),
            },
          },
        },
      });
      const link = await prisma.customerOrder.create({
        data: {
          orderId: order.id,
          branchId: branch.id,
          customerId: customer.id,
          type: type === "DELIVERY" ? "DELIVERY" : "PICKUP",
          paymentMethod: "CASH",
        },
      });
      return { order, link };
    };

    const posIdempotencyKey = "cash-qa-pos-race-" + id;
    const posInput = {
      idempotencyKey: posIdempotencyKey,
      cashReceived: 10000,
      items: [{ productId: product.id, quantity: 1 }],
    };
    const posRetries = await Promise.all([
      orders.createPosCheckout(posInput, worker),
      orders.createPosCheckout(posInput, worker),
    ]);
    const pos = posRetries[0]!;
    assert.equal(posRetries[1]!.order.id, pos.order.id);
    assert.deepEqual(posEvents, ["created", "confirmed", "sent-to-kitchen"]);
    assert.equal(await prisma.order.count({ where: { id: pos.order.id } }), 1);
    assert.equal(
      await prisma.paymentOperation.count({
        where: { idempotencyKey: "POS_CHECKOUT:" + posIdempotencyKey },
      }),
      1,
    );
    assert.equal(
      await prisma.payment.count({ where: { orderId: pos.order.id } }),
      1,
    );
    assert.equal(
      await prisma.kitchenTicket.count({ where: { orderId: pos.order.id } }),
      1,
    );
    assert.equal(await balance(), 10000);
    const unpaidHallOrder = await prisma.order.create({
      data: {
        tenantId: branch.tenantId,
        branchId: branch.id,
        shiftId: sourceShift.id,
        orderNumber: "QA" + crypto.randomUUID(),
        source: OrderSource.POS,
        type: "DINE_IN",
        status: OrderStatus.NEW,
        paymentStatus: PaymentStatus.PENDING,
        subtotal: 7000,
        total: 7000,
        createdById: worker.employeeId!,
        acceptedById: worker.employeeId!,
      },
    });
    assert.equal(
      await prisma.payment.count({ where: { orderId: unpaidHallOrder.id } }),
      0,
    );
    await orders.addItem(
      unpaidHallOrder.id,
      { productId: product.id, quantity: 1 },
      worker,
    );
    const unpaidHallItem = await prisma.orderItem.findFirstOrThrow({
      where: { orderId: unpaidHallOrder.id },
      select: { id: true, quantity: true },
    });
    await prisma.$transaction((tx) =>
      orders.confirmOrderForPreparation(tx, {
        orderId: unpaidHallOrder.id,
        userId: worker.id,
        employeeId: worker.employeeId,
        source: "POS",
      }),
    );
    await assert.rejects(
      () =>
        orders.addItem(
          unpaidHallOrder.id,
          { productId: product.id, quantity: 1 },
          worker,
        ),
      /Oshxonaga yuborilgan/,
    );
    await assert.rejects(
      () =>
        orders.updateItem(
          unpaidHallOrder.id,
          unpaidHallItem.id,
          { quantity: 2 },
          worker,
        ),
      /Oshxonaga yuborilgan/,
    );
    assert.equal(
      (await prisma.orderItem.findUniqueOrThrow({
        where: { id: unpaidHallItem.id },
      })).quantity.toNumber(),
      1,
    );
    assert.equal(
      await prisma.kitchenTicket.count({
        where: { orderId: unpaidHallOrder.id },
      }),
      1,
    );
    const pickup = await online("TAKEAWAY", 20000);
    const ticket = await prisma.kitchenTicket.findFirstOrThrow({
      where: { orderId: pickup.order.id },
    });
    await assert.rejects(
      () => kitchen.completeTicket(ticket.id, worker),
      /kassada to'lovni qabul qiling/,
    );
    assert.equal(await balance(), 10000);
    assert.equal(
      await prisma.payment.count({ where: { orderId: pickup.order.id } }),
      0,
    );
    const pickupPayment = {
      orderId: pickup.order.id,
      idempotencyKey: "qa-pickup-" + id,
      shiftId: sourceShift.id,
      payments: [{ paymentMethodCode: "CASH", amount: 20000 }],
    };
    await payments.processOrderPayment(pickupPayment, worker);
    await payments.processOrderPayment(pickupPayment, worker);
    assert.equal(await balance(), 30000);
    assert.equal(
      await prisma.payment.count({ where: { orderId: pickup.order.id } }),
      1,
    );
    await kitchen.completeTicket(ticket.id, worker);
    assert.equal(await balance(), 30000);
    assert.equal(
      await prisma.payment.count({ where: { orderId: pickup.order.id } }),
      1,
    );

    const delivery = await online("DELIVERY", 30000, OrderStatus.SERVED);
    await assert.rejects(
      () =>
        courier.updateCourierOrderStatus(
          delivery.link.id,
          { status: CourierOrderStatus.COMPLETED },
          receiver,
        ),
      /boshqa kuryer/,
    );
    await assert.rejects(
      () =>
        courier.updateCourierOrderStatus(
          delivery.link.id,
          { status: CourierOrderStatus.COMPLETED, amount: 1000 },
          worker,
        ),
      /to'liq/,
    );
    assert.equal(
      await prisma.payment.count({ where: { orderId: delivery.order.id } }),
      0,
    );
    const notReady = await online("DELIVERY", 30000, OrderStatus.PREPARING);
    await assert.rejects(
      () =>
        courier.updateCourierOrderStatus(
          notReady.link.id,
          { status: CourierOrderStatus.COMPLETED },
          worker,
        ),
      /tayyor bo'lmagan/,
    );
    assert.equal(
      await prisma.payment.count({ where: { orderId: notReady.order.id } }),
      0,
    );

    class FailingPayments extends PaymentsService {
      override async processOrderPayment(
        ...args: Parameters<PaymentsService["processOrderPayment"]>
      ): Promise<never> {
        await super.processOrderPayment(...args);
        throw new Error("QA failure after payment write");
      }
    }
    const broken = new CustomerCourierService(
      prisma,
      kitchen,
      new FailingPayments(prisma),
    );
    await assert.rejects(
      () =>
        broken.updateCourierOrderStatus(
          delivery.link.id,
          { status: CourierOrderStatus.COMPLETED },
          worker,
        ),
      /QA failure/,
    );
    assert.equal(
      await prisma.payment.count({ where: { orderId: delivery.order.id } }),
      0,
    );
    assert.equal(
      (
        await prisma.order.findUniqueOrThrow({
          where: { id: delivery.order.id },
        })
      ).status,
      "SERVED",
    );
    const completions = await Promise.allSettled([
      courier.updateCourierOrderStatus(
        delivery.link.id,
        { status: CourierOrderStatus.COMPLETED },
        worker,
      ),
      courier.updateCourierOrderStatus(
        delivery.link.id,
        { status: CourierOrderStatus.COMPLETED },
        worker,
      ),
    ]);
    assert.equal(
      completions.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(await balance(), 60000);
    assert.equal(
      await prisma.payment.count({ where: { orderId: delivery.order.id } }),
      1,
    );
    assert.equal(
      await prisma.revenueRecord.count({ where: { shiftId: sourceShift.id } }),
      3,
    );

    const transfer = await shifts.createCashTransfer(
      { amount: 60000, toShiftId: targetShift.id },
      worker,
    );
    await assert.rejects(
      () => shifts.acceptCashTransfer(transfer.id, worker),
      /o'zingiz qabul/,
    );
    await assert.rejects(
      () => shifts.closeShift(sourceShift.id, { closingBalance: 0 }, worker),
      /hali tasdiqlanmagan/,
    );
    for (const countedAmount of [0, 59999.99, 60000.01]) {
      await assert.rejects(
        () => shifts.acceptCashTransfer(transfer.id, receiver, { countedAmount }),
        /Kamomad|Ortiqcha/,
      );
    }
    const report = { countedAmount: 60000.02, recordVarianceOnly: true, idempotencyKey: "qa-explicit-count-variance" };
    const reported = await shifts.acceptCashTransfer(transfer.id, receiver, report);
    assert.deepEqual(reported, { id: transfer.id, status: "PENDING", varianceRecorded: true });
    assert.deepEqual(await shifts.acceptCashTransfer(transfer.id, receiver, report), reported);
    await assert.rejects(() => shifts.acceptCashTransfer(transfer.id, receiver, {
      countedAmount: 60000, recordVarianceOnly: true,
    }), /Sanalgan summa mos/);
    assert.equal(await balance(receiver), 0);
    assert.equal((await prisma.cashTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).status, "PENDING");

    const queue = await shifts.listHandoverVariances(branchManager, branch.id);
    const evidence = queue.find((item) => item.transferId === transfer.id && item.varianceAmount === "0.02");
    assert.ok(evidence?.canReview);
    const review = { branchId: branch.id, decision: "REQUEST_RECOUNT" as const, reason: "Qayta sanang" };
    assert.ok(worker.employeeId);
    for (const participant of [worker, receiver, { ...branchManager, employeeId: worker.employeeId }]) {
      // Deliberately authorize the reviewer at this call site to reach the
      // independent participant check, without elevating worker/receiver elsewhere.
      const participantWithReviewPermission = {
        ...participant,
        permissions: [P.SHIFT_VIEW_BRANCH, P.CASH_HANDOVER_FORCE],
      };
      await assert.rejects(
        () => shifts.reviewHandoverVariance(participantWithReviewPermission, evidence.id, review),
        /qatnashgan/,
      );
    }
    await assert.rejects(() => shifts.listHandoverVariances({ ...receiver, permissions: ["SHIFT_VIEW_BRANCH"] }, branch.id), /Missing required permission/);
    const otherBranch = await prisma.branch.create({ data: { code: "CASHQAREVIEW" + id, name: "Other QA Branch" } });
    await assert.rejects(() => shifts.listHandoverVariances(branchManager, otherBranch.id), /Boshqa filial/);
    await assert.rejects(() => shifts.reviewHandoverVariance(branchManager, evidence.id, { ...review, reason: " " }), /izohni/);
    const concurrent = await Promise.all([
      shifts.reviewHandoverVariance(branchManager, evidence.id, review),
      shifts.reviewHandoverVariance(branchManager, evidence.id, review),
    ]);
    assert.equal(concurrent[0].id, concurrent[1].id);
    await assert.rejects(() => shifts.reviewHandoverVariance(branchManager, evidence.id, { ...review, reason: "Different reason" }), /avval/);
    assert.equal((await shifts.listPendingCashTransfers(receiver)).find((item) => item.id === transfer.id)?.recountReason, review.reason);
    await shifts.reviewHandoverVariance(branchManager, evidence.id, { ...review, decision: "REVIEWED", reason: "Sanoq nazorat qilindi" });
    assert.equal((await shifts.listPendingCashTransfers(receiver)).find((item) => item.id === transfer.id)?.recountReason, undefined);
    const checked = (await shifts.listHandoverVariances(branchManager, branch.id)).find((item) => item.id === evidence.id);
    assert.deepEqual(checked?.history.map((item) => item.decision), ["REQUEST_RECOUNT", "REVIEWED"]);
    assert.equal(checked?.canReview, false);
    assert.equal(await balance(receiver), 0);
    assert.equal((await prisma.cashTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).status, "PENDING");
    await assert.rejects(() => shifts.closeShift(sourceShift.id, { closingBalance: 0 }, worker), /hali tasdiqlanmagan/);
    const accepted = await Promise.allSettled([
      shifts.acceptCashTransfer(transfer.id, receiver, { countedAmount: 60000 }),
      shifts.acceptCashTransfer(transfer.id, receiver, { countedAmount: 60000 }),
    ]);
    const variance = await prisma.auditLog.findMany({
      where: {
        entity: "CashTransfer",
        entityId: transfer.id,
        action: { in: ["CASH_TRANSFER_COUNT_SHORTAGE", "CASH_TRANSFER_COUNT_OVERAGE"] },
      },
    });
    assert.equal(variance.length, 4);
    assert.deepEqual(variance.map((row) => (row.metadata as { varianceAmount: string }).varianceAmount).sort(),
      ["-0.01", "-60000.00", "0.01", "0.02"]);
    assert.equal(await prisma.auditLog.count({
      where: { action: "CASH_TRANSFER_COUNT_MATCHED", entity: "CashTransfer", entityId: transfer.id },
    }), 1);
    assert.equal(
      accepted.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(await balance(), 0);
    assert.equal(await balance(receiver), 60000);
    assert.equal(
      await prisma.revenueRecord.count({ where: { shiftId: targetShift.id } }),
      0,
      "handover is not another sale",
    );
    assert.equal(
      await prisma.cashTransaction.count({
        where: { cashTransferId: transfer.id, type: "CASH_IN" },
      }),
      1,
    );

    await shifts.createCashTransaction(
      sourceShift.id,
      { type: "INCOME", amount: 15000 },
      worker,
    );
    const attempts = await Promise.allSettled([
      shifts.createCashTransfer(
        { amount: 10000, toShiftId: targetShift.id },
        worker,
      ),
      shifts.createCashTransfer(
        { amount: 10000, toShiftId: targetShift.id },
        worker,
      ),
    ]);
    assert.equal(
      attempts.filter((result) => result.status === "fulfilled").length,
      1,
      "parallel submissions cannot overdraw",
    );
    const pending = await prisma.cashTransfer.findFirstOrThrow({
      where: { fromShiftId: sourceShift.id, status: "PENDING" },
    });
    await shifts.rejectCashTransfer(pending.id, "QA returned", receiver);
    await assert.rejects(() =>
      shifts.rejectCashTransfer(pending.id, undefined, receiver),
    );
    assert.equal(await balance(), 15000);
    await prisma.cashTransaction.createMany({
      data: Array.from({ length: 250 }, () => ({
        branchId: branch.id,
        employeeId: worker.employeeId!,
        shiftId: sourceShift.id,
        type: "CASH_IN" as const,
        amount: 1,
      })),
    });
    assert.equal(
      await balance(),
      15250,
      "older ledger entries must remain in the balance",
    );
    const activeShiftSummary = (await cash.getCurrentShift(worker))!;
    assert.equal(activeShiftSummary.cashTransactions.length, 50);
    assert.equal(activeShiftSummary.cashSales.toNumber(), 60000);
    assert.equal(activeShiftSummary.orderCount, 4);
    assert.equal(
      new Set(activeShiftSummary.revenueRecords.map(({ orderId }) => orderId))
        .size,
      4,
      "offline replay order IDs must stay compact and unique",
    );
    assert.ok(
      activeShiftSummary.revenueRecords.some(
        ({ orderId }) => orderId === unpaidHallOrder.id,
      ),
      "directly assigned unpaid hall orders must be counted before payment",
    );
    assert.equal(
      (await shifts.getCurrentCourierShift(worker))!.currentCash.toNumber(),
      15250,
    );

    const recoveryTransfer = await shifts.createCashTransfer(
      { amount: 5000, toShiftId: targetShift.id },
      worker,
    );
    assert.equal(await balance(), 10250);
    await shifts.forceCloseShift(
      targetShift.id,
      { reason: "QA pending incoming transfer recovery" },
      branchManager,
    );
    const unassignedTransfer = await prisma.cashTransfer.findUniqueOrThrow({
      where: { id: recoveryTransfer.id },
    });
    assert.equal(unassignedTransfer.status, "PENDING");
    assert.equal(unassignedTransfer.toShiftId, null);

    const replacementTargetShift = await shifts.openShift(
      { openingBalance: 0 },
      receiver,
    );
    const receiverQueue = await shifts.listPendingCashTransfers(receiver);
    assert.ok(receiverQueue.some(({ id }) => id === recoveryTransfer.id));
    const recovered = await shifts.acceptCashTransfer(
      recoveryTransfer.id,
      receiver,
    );
    assert.equal(recovered.status, "ACCEPTED");
    assert.equal(recovered.toShiftId, replacementTargetShift.id);
    assert.equal(await balance(receiver), 5000);
    assert.equal(
      await prisma.cashTransaction.count({
        where: { cashTransferId: recoveryTransfer.id, type: "CASH_IN" },
      }),
      1,
    );

    const card = await online("TAKEAWAY", 10000);
    await assert.rejects(
      () => payments.processOrderPayment(
        {
          orderId: card.order.id,
          idempotencyKey: "qa-card-no-shift-" + id,
          payments: [{ paymentMethodCode: "CARD", amount: 10000 }],
        },
        worker,
      ),
      /Card payments require an open employee shift/,
    );
    await payments.processOrderPayment(
      {
        orderId: card.order.id,
        idempotencyKey: "qa-card-" + id,
        shiftId: sourceShift.id,
        payments: [{ paymentMethodCode: "CARD", amount: 10000 }],
      },
      worker,
    );
    const cardPayment = await prisma.payment.findFirstOrThrow({
      where: { orderId: card.order.id, methodCode: "CARD" },
    });
    assert.equal(cardPayment.amount.toNumber(), 10000);
    assert.equal(
      await prisma.cashTransaction.count({ where: { paymentId: cardPayment.id } }),
      0,
    );
    assert.equal(await prisma.revenueRecord.count({
      where: { shiftId: sourceShift.id, paymentId: cardPayment.id },
    }), 1);
    assert.equal(await balance(), 10250, "card revenue is not physical cash");
    const cardCheckout = await orders.createPosCheckout(
      {
        items: posInput.items,
        idempotencyKey: "qa-pos-card-" + id,
        payments: [{ paymentMethodCode: "CARD", amount: 10000 }],
      },
      worker,
    );
    const checkoutPayment = await prisma.payment.findFirstOrThrow({
      where: { orderId: cardCheckout.order.id, methodCode: "CARD" },
    });
    assert.equal(checkoutPayment.amount.toNumber(), 10000);
    assert.equal(await prisma.cashTransaction.count({
      where: { paymentId: checkoutPayment.id },
    }), 0);
    assert.equal(await balance(), 10250);
    const refundOperator = await actor("RefundOperator", ["CASHIER"]);
    const refundShift = await shifts.openShift(
      { openingBalance: 0 },
      refundOperator,
    );
    const refundableOrder = await online("TAKEAWAY", 9000);
    await payments.processOrderPayment(
      {
        orderId: refundableOrder.order.id,
        idempotencyKey: "qa-refund-sale-" + id,
        shiftId: refundShift.id,
        payments: [{ paymentMethodCode: "CASH", amount: 9000 }],
      },
      refundOperator,
    );
    const refundablePayment = await prisma.payment.findFirstOrThrow({
      where: { orderId: refundableOrder.order.id },
    });
    const refundAttempts = await Promise.allSettled([
      payments.refundPayment(
        refundablePayment.id,
        {
          shiftId: refundShift.id,
          amount: 7000,
          reason: "QA parallel refund A",
          idempotencyKey: "qa-refund-a-" + id,
        },
        refundOperator,
      ),
      payments.refundPayment(
        refundablePayment.id,
        {
          shiftId: refundShift.id,
          amount: 7000,
          reason: "QA parallel refund B",
          idempotencyKey: "qa-refund-b-" + id,
        },
        refundOperator,
      ),
    ]);
    assert.equal(
      refundAttempts.filter((result) => result.status === "fulfilled").length,
      1,
      "concurrent refunds cannot both consume the same refundable balance",
    );
    const refundRows = await prisma.paymentRefund.findMany({
      where: { paymentId: refundablePayment.id },
    });
    const totalRefunded = refundRows.reduce(
      (total, refund) => total + refund.amount.toNumber(),
      0,
    );
    assert.equal(totalRefunded, 7000);
    assert.equal(await balance(refundOperator), 2000);
    assert.equal(
      (
        await prisma.order.findUniqueOrThrow({
          where: { id: refundableOrder.order.id },
        })
      ).paymentStatus,
      PaymentStatus.PENDING,
    );

    const otherCashier = await actor("RefundOther", ["CASHIER"]);
    const otherCashierShift = await shifts.openShift(
      { openingBalance: 5000 },
      otherCashier,
    );
    const restrictedRefundActor: AuthenticatedUser = {
      ...refundOperator,
      permissions: ["PAYMENT_REFUND"],
    };
    const crossShiftRequest = {
      shiftId: otherCashierShift.id,
      amount: 1000,
      reason: "QA cross-shift authorization",
      idempotencyKey: "qa-refund-cross-shift-" + id,
    };
    await assert.rejects(
      () =>
        payments.refundPayment(
          refundablePayment.id,
          crossShiftRequest,
          restrictedRefundActor,
        ),
      /another employee's shift/,
    );
    assert.equal(
      await prisma.paymentRefund.count({
        where: { paymentId: refundablePayment.id },
      }),
      1,
    );
    const authorizedRefundManager: AuthenticatedUser = {
      ...branchManager,
      permissions: ["PAYMENT_REFUND", "SHIFT_VIEW_BRANCH"],
    };
    const crossShiftRefund = await payments.refundPayment(
      refundablePayment.id,
      crossShiftRequest,
      authorizedRefundManager,
    );
    assert.ok(crossShiftRefund.id);
    await assert.rejects(
      () =>
        payments.refundPayment(
          refundablePayment.id,
          crossShiftRequest,
          restrictedRefundActor,
        ),
      /another employee's shift/,
    );
    assert.equal(
      await prisma.paymentRefund.count({
        where: { paymentId: refundablePayment.id },
      }),
      2,
    );
    assert.equal(await balance(otherCashier), 4000);

    const retryOperator = await actor("RefundRetry", ["CASHIER"]);
    const retryShift = await shifts.openShift(
      { openingBalance: 0 },
      retryOperator,
    );
    const retryOrder = await online("TAKEAWAY", 4000);
    await payments.processOrderPayment(
      {
        orderId: retryOrder.order.id,
        idempotencyKey: "qa-refund-retry-sale-" + id,
        shiftId: retryShift.id,
        payments: [{ paymentMethodCode: "CASH", amount: 4000 }],
      },
      retryOperator,
    );
    const retryPayment = await prisma.payment.findFirstOrThrow({
      where: { orderId: retryOrder.order.id },
    });
    const retryRequest = {
      shiftId: retryShift.id,
      amount: 1000,
      reason: "QA concurrent duplicate refund",
      idempotencyKey: "qa-refund-same-key-" + id,
    };
    const duplicateRefunds = await Promise.allSettled([
      payments.refundPayment(retryPayment.id, retryRequest, retryOperator),
      payments.refundPayment(retryPayment.id, retryRequest, retryOperator),
    ]);
    const duplicateRefundResults = duplicateRefunds.map((result) =>
      result.status === "fulfilled" ? result.value.id : String(result.reason),
    );
    assert.equal(
      duplicateRefunds.filter((result) => result.status === "fulfilled").length,
      2,
      `concurrent retries with one idempotency key should both resolve: ${duplicateRefundResults.join("; ")}`,
    );
    const duplicateRefundIds = new Set(
      duplicateRefunds.flatMap((result) =>
        result.status === "fulfilled" ? [result.value.id] : [],
      ),
    );
    assert.equal(duplicateRefundIds.size, 1);
    assert.equal(
      await prisma.paymentRefund.count({
        where: { paymentId: retryPayment.id },
      }),
      1,
    );
    assert.equal(await balance(retryOperator), 3000);

    const closed = await shifts.closeShift(
      sourceShift.id,
      { closingBalance: 10250 },
      worker,
    );
    assert.equal(closed.cashDifference?.toNumber(), 0);
    assert.equal(closed.cashTotal.toNumber(), 60000);
    assert.equal(closed.terminalTotal.toNumber(), 20000);
    assert.equal(closed.salesTotal.toNumber(), 80000);
    const closedShiftOrders = await cash.getShiftOrders(
      sourceShift.id,
      {},
      worker,
    );
    assert.ok(closedShiftOrders.some(({ id }) => id === unpaidHallOrder.id));
    assert.equal(closed.orderCount, closedShiftOrders.length);
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: pos.order.id } }))
        .shiftId,
      sourceShift.id,
    );

    const roleCodes = ["KITCHEN", "COURIER"];
    const permissionCodes = [
      "SHIFT_VIEW_OWN",
      "SHIFT_OPEN",
      "SHIFT_CLOSE",
      "CASH_TRANSACTION_CREATE",
    ];
    for (const code of roleCodes)
      await prisma.role.upsert({
        where: { code },
        update: {},
        create: { code, name: code },
      });
    for (const code of permissionCodes)
      await prisma.permission.upsert({
        where: { code },
        update: {},
        create: { code, name: code },
      });
    const sql = readFileSync(
      resolve(
        "prisma/migrations/20260911170000_employee_cash_permissions/migration.sql",
      ),
      "utf8",
    );
    await prisma.$executeRawUnsafe(sql);
    await prisma.$executeRawUnsafe(sql);
    assert.equal(
      await prisma.rolePermission.count({
        where: {
          role: { code: { in: roleCodes } },
          permission: { code: { in: permissionCodes } },
        },
      }),
      8,
    );
    const waiter = await actor("Waiter", ["WAITER"]);
    assert.ok(waiter.employeeId);
    assert.ok(receiver.employeeId);
    const legacyPosCashier = await actor("POSLegacyCashier", ["CASHIER"]);
    const legacyPosShift = await shifts.openShift(
      { openingBalance: 0 },
      legacyPosCashier,
    );
    const legacyPosOrder = await prisma.order.create({
      data: {
        tenantId: branch.tenantId,
        branchId: branch.id,
        source: OrderSource.POS,
        type: "DINE_IN",
        status: OrderStatus.READY,
        paymentStatus: PaymentStatus.PENDING,
        total: 6000,
        subtotal: 6000,
        orderNumber: "QA" + crypto.randomUUID(),
        createdById: legacyPosCashier.employeeId!,
        kitchenTickets: {
          create: {
            status: KitchenTicketStatus.READY,
            ticketNumber: "QA" + crypto.randomUUID(),
          },
        },
      },
    });
    await payments.processOrderPayment(
      {
        orderId: legacyPosOrder.id,
        idempotencyKey: "qa-legacy-pos-" + id,
        shiftId: legacyPosShift.id,
        payments: [{ paymentMethodCode: "CASH", amount: 6000 }],
      },
      legacyPosCashier,
    );
    const legacyPosResult = await prisma.order.findUniqueOrThrow({
      where: { id: legacyPosOrder.id },
      select: { status: true },
    });
    assert.equal(
      legacyPosResult.status,
      OrderStatus.READY,
      "POS collection must not close a live kitchen ticket, even with legacy settings",
    );
    assert.equal(
      await prisma.kitchenTicket.count({
        where: {
          orderId: legacyPosOrder.id,
          status: KitchenTicketStatus.READY,
        },
      }),
      1,
    );
    assert.equal(await balance(legacyPosCashier), 6000);
    const legacyTicket = await prisma.kitchenTicket.findFirstOrThrow({
      where: { orderId: legacyPosOrder.id },
    });
    await kitchen.completeTicket(legacyTicket.id, worker);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: legacyPosOrder.id } })).status, OrderStatus.COMPLETED);
    await prisma.setting.upsert({
      where: {
        tenantId_key: {
          tenantId: branch.tenantId,
          key: "kitchen_pos_orders_enabled",
        },
      },
      update: { value: "true" },
      create: {
        tenantId: branch.tenantId,
        key: "kitchen_pos_orders_enabled",
        value: "true",
      },
    });
    const diningOrder = await prisma.order.create({
      data: {
        tenantId: branch.tenantId,
        branchId: branch.id,
        source: OrderSource.POS,
        type: "DINE_IN",
        status: OrderStatus.READY,
        total: 7000,
        subtotal: 7000,
        orderNumber: "QA" + crypto.randomUUID(),
        createdById: waiter.employeeId,
        waiterId: waiter.employeeId,
        kitchenTickets: {
          create: {
            status: "READY",
            ticketNumber: "QA" + crypto.randomUUID(),
          },
        },
      },
    });
    const diningPayment = {
      orderId: diningOrder.id,
      idempotencyKey: "qa-waiter-" + id,
      shiftId: replacementTargetShift.id,
      payments: [{ paymentMethodCode: "CASH", amount: 7000 }],
    };
    await payments.processOrderPayment(diningPayment, receiver);
    await payments.processOrderPayment(diningPayment, receiver);
    assert.equal(await balance(receiver), 12000);
    assert.equal(
      await prisma.payment.count({ where: { orderId: diningOrder.id } }),
      1,
    );
    assert.equal(
      await prisma.cashTransaction.count({
        where: {
          orderId: diningOrder.id,
          shiftId: replacementTargetShift.id,
          employeeId: receiver.employeeId,
        },
      }),
      1,
    );
    const diningAfterPayment = await prisma.order.findUniqueOrThrow({
      where: { id: diningOrder.id },
      select: { status: true },
    });
    assert.equal(
      diningAfterPayment.status,
      OrderStatus.READY,
      "cash settlement must not mark a dine-in order complete before kitchen handoff",
    );
    const diningTicket = await prisma.kitchenTicket.findFirstOrThrow({
      where: { orderId: diningOrder.id },
    });
    assert.equal(
      diningTicket.status,
      KitchenTicketStatus.READY,
      "cash settlement must not close the kitchen ticket",
    );
    const cashBeforeKitchenHandoff = await balance(receiver);
    await kitchen.completeTicket(diningTicket.id, worker);
    const diningAfterHandoff = await prisma.order.findUniqueOrThrow({
      where: { id: diningOrder.id },
      select: { status: true },
    });
    assert.equal(diningAfterHandoff.status, OrderStatus.COMPLETED);
    assert.equal(
      await prisma.kitchenTicket.count({
        where: {
          id: diningTicket.id,
          status: KitchenTicketStatus.COMPLETED,
        },
      }),
      1,
    );
    assert.equal(
      await balance(receiver),
      cashBeforeKitchenHandoff,
      "kitchen handoff must not add the same order to cash a second time",
    );
    assert.equal(
      await prisma.cashTransaction.count({
        where: { orderId: diningOrder.id, type: "SALE" },
      }),
      1,
    );
    assert.equal(
      await prisma.revenueRecord.count({
        where: { orderId: diningOrder.id },
      }),
      1,
    );
    const mixedCashier = await actor("MixedCashier", ["CASHIER"]);
    const mixedShift = await shifts.openShift({ openingBalance: 0 }, mixedCashier);
    const mixedTenders = [
      { paymentMethodCode: "CASH", amount: 4000 },
      { paymentMethodCode: "CARD", amount: 6000 },
    ];
    const mixedInput = {
      idempotencyKey: "qa-mixed-checkout-" + id,
      items: posInput.items,
      payments: mixedTenders,
      cashReceived: 4000,
    };
    const mixedSale = await orders.createPosCheckout(mixedInput, mixedCashier);
    assert.equal((await orders.createPosCheckout(mixedInput, mixedCashier)).order.id, mixedSale.order.id);
    const mixedOrder = await online("TAKEAWAY", 10000);
    const mixedCollection = {
      idempotencyKey: "qa-mixed-collection-" + id,
      orderId: mixedOrder.order.id,
      shiftId: mixedShift.id,
      payments: mixedTenders,
    };
    await payments.processOrderPayment(mixedCollection, mixedCashier);
    await payments.processOrderPayment(mixedCollection, mixedCashier);
    for (const orderId of [mixedSale.order.id, mixedOrder.order.id]) {
      const tenders = await prisma.payment.findMany({ where: { orderId }, orderBy: { methodCode: "asc" } });
      assert.deepEqual(tenders.map(({ methodCode, amount }) => [methodCode, amount.toNumber()]), [
        ["CARD", 6000], ["CASH", 4000],
      ]);
      assert.equal(await prisma.cashTransaction.count({ where: { orderId, type: "SALE" } }), 1);
    }
    assert.equal(await balance(mixedCashier), 8000);
    const mixedClose = await shifts.closeShift(mixedShift.id, { closingBalance: 8000 }, mixedCashier);
    assert.equal(mixedClose.cashTotal.toNumber(), 8000);
    assert.equal(mixedClose.terminalTotal.toNumber(), 12000);
    assert.equal(mixedClose.salesTotal.toNumber(), 20000);
    console.info(
      "PASS: POS/pickup/delivery/waiter cash, ownership, rollback, duplicate/race protection, concurrent refund bounds, idempotent retries, cross-shift refund access and replay, transfers, disabled-provider protection, full ledger balance, closing and idempotent permission migration",
    );
  } finally {
    await prisma.onModuleDestroy();
  }
}
void main();
