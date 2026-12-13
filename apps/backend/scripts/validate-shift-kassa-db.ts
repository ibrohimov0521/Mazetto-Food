import {
  CashTransactionType,
  EmployeeStatus,
  OrderSource,
  OrderType,
  PaymentStatus,
  Prisma,
  RevenueRecordSource,
  ShiftStatus,
} from "@prisma/client";
import * as assert from "node:assert/strict";
import { CashRegisterService } from "../src/modules/cash-register/cash-register.service";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { KitchenService } from "../src/modules/kitchen/kitchen.service";
import { OrdersService } from "../src/modules/orders/orders.service";
import type { CreatePosCheckoutDto } from "../src/modules/orders/dto/pos-checkout.dto";
import { ShiftsService } from "../src/modules/shifts/shifts.service";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { PrismaService } from "../src/prisma/prisma.service";
import { loadEnvironmentFile } from "../src/config/env";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";

// Skriptlar `tsx` ostida ishlaydi va `.env` ni o'zi yuklamaydi — Nest
// bootstrap'i bu yerda ishtirok etmaydi (7-bosqich Q3.1).
loadEnvironmentFile();

type Fixture = {
  runId: string;
  branchId: string;
  tenantId: string;
  otherBranchId: string;
  otherTenantId: string;
  cashier: AuthenticatedUser;
  otherCashier: AuthenticatedUser;
  productId: string;
};

async function main(): Promise<void> {
  assertIsolatedDatabase();

  const prisma = new PrismaService();
  await prisma.$connect();

  try {
    const shiftsService = new ShiftsService(prisma);
    const cashRegisterService = new CashRegisterService(prisma, shiftsService);
    const kitchenService = new KitchenService(prisma, {
      emitOrderCreated: () => undefined,
      emitOrderConfirmed: () => undefined,
      emitOrderSentToKitchen: () => undefined,
      emitOrderStatusChanged: () => undefined,
    } as never);
    const ordersService = new OrdersService(prisma, new InventoryService(prisma), kitchenService);
    const fixture = await createFixture(prisma);

    await assert.rejects(
      () => ordersService.createPosCheckout(posDto(fixture, "without-shift", 1, 12000), fixture.cashier),
      /xodim smenasi ochiq bo'lishi shart/i,
    );

    const opened = await cashRegisterService.openShift({ openingBalance: 100000 }, fixture.cashier);
    assert.equal(opened.branchId, fixture.branchId);
    assert.equal(opened.employeeId, fixture.cashier.employeeId);
    assert.equal(opened.status, ShiftStatus.OPEN);

    await assert.rejects(
      () => cashRegisterService.openShift({ openingBalance: 0 }, fixture.cashier),
      /already has an open shift/i,
    );

    const otherCashierShift = await cashRegisterService.openShift({ openingBalance: 50000 }, fixture.otherCashier);
    assert.equal(otherCashierShift.branchId, fixture.branchId);
    assert.equal(otherCashierShift.employeeId, fixture.otherCashier.employeeId);
    assert.equal(otherCashierShift.status, ShiftStatus.OPEN);
    assert.equal(
      await prisma.shift.count({ where: { branchId: fixture.branchId, status: ShiftStatus.OPEN } }),
      2,
    );

    const sale = await ordersService.createPosCheckout(posDto(fixture, "sale", 2, 30000), fixture.cashier);
    assert.equal(sale.order.source, OrderSource.POS);
    assert.equal(sale.order.paymentStatus, PaymentStatus.PAID);
    assert.equal(sale.order.total.toFixed(0), "24000");
    const persistedSale = await prisma.order.findUniqueOrThrow({ where: { id: sale.order.id } });
    assert.equal(persistedSale.shiftId, opened.id);

    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: sale.order.id } });
    assert.equal(
      await prisma.revenueRecord.count({ where: { orderId: sale.order.id, shiftId: opened.id } }),
      1,
    );

    const retry = await ordersService.createPosCheckout(posDto(fixture, "sale", 2, 30000), fixture.cashier);
    assert.equal(retry.order.id, sale.order.id);

    const legacyOrder = await prisma.order.create({
      data: {
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        orderNumber: `SHIFT_LEGACY_${fixture.runId}`,
        source: OrderSource.WEB,
        type: OrderType.DELIVERY,
        paymentStatus: PaymentStatus.PAID,
        total: new Prisma.Decimal(6100),
      },
    });
    assert.equal(await prisma.revenueRecord.count({ where: { orderId: sale.order.id, shiftId: opened.id } }), 1);
    assert.equal(await prisma.cashTransaction.count({ where: { orderId: sale.order.id, shiftId: opened.id, type: CashTransactionType.SALE } }), 1);

    await prisma.revenueRecord.create({
      data: {
        branchId: fixture.branchId,
        orderId: legacyOrder.id,
        shiftId: opened.id,
        employeeId: fixture.cashier.employeeId ?? null,
        source: RevenueRecordSource.ORDER,
        amount: new Prisma.Decimal(5000),
      },
    });

    await assert.rejects(
      () => cashRegisterService.closeShift(opened.id, { closingBalance: 124000 }, fixture.otherCashier),
      /another employee shift/i,
    );
    await assert.rejects(
      () => cashRegisterService.openShift({ branchId: fixture.otherBranchId, openingBalance: 0 }, fixture.cashier),
      /boshqa filialga kirish huquqi yo'q/i,
    );
    assert.equal(
      await prisma.cashTransaction.count({
        where: { orderId: sale.order.id, paymentId: payment.id, shiftId: opened.id, type: CashTransactionType.SALE },
      }),
      1,
    );

    // One order split between card and the two non-cash providers. This
    // verifies the actual Prisma relations as well as close and history totals.
    for (const [code, amount] of [["CARD", 2000], ["CLICK", 1300], ["PAYME", 1700], ["FAMILIAR", 1100]] as const) {
      const method = await prisma.paymentMethod.create({
        data: { branchId: fixture.branchId, code, name: code },
      });
      const tender = await prisma.payment.create({
        data: { orderId: legacyOrder.id, paymentMethodId: method.id, methodCode: code,
          // Reports are gross (before refunds). A partially refunded row
          // must still appear once in its own noncash tender bucket.
          status: code === "FAMILIAR" ? PaymentStatus.PARTIALLY_REFUNDED : PaymentStatus.PAID,
          amount, paidAt: new Date() },
      });
      await prisma.revenueRecord.create({
        data: { branchId: fixture.branchId, orderId: legacyOrder.id, paymentId: tender.id, shiftId: opened.id,
          employeeId: fixture.cashier.employeeId ?? null, source: RevenueRecordSource.ORDER, amount },
      });
    }
    const current = await cashRegisterService.getCurrentShift(fixture.cashier);
    assert.ok(current);
    assert.equal(current.orderCount, 2);
    assert.equal(current.cashSales.toFixed(0), "24000");
    assert.equal(current.cashTotal.toFixed(0), "24000");
    assert.equal(current.terminalTotal.toFixed(0), "2000");
    assert.equal(current.clickTotal.toFixed(0), "1300");
    assert.equal(current.paymeTotal.toFixed(0), "1700");
    assert.equal(current.familiarTotal.toFixed(0), "1100");
    assert.equal(current.otherPaymentTotal.toFixed(0), "0");
    assert.equal(current.salesTotal.toFixed(0), "30100");
    assert.equal(current.expectedCash.toFixed(0), "124000");
    const currentOrders = await cashRegisterService.getShiftOrders(opened.id, {}, fixture.cashier);
    assert.deepEqual(new Set(currentOrders.map(({ id }) => id)), new Set([sale.order.id, legacyOrder.id]));

    assert.equal((await cashRegisterService.getShiftHistoryDetail(opened.id, fixture.cashier)).terminalTotal.toFixed(0), "2000");
    for (const paymentMethod of ["CARD", "CLICK", "PAYME", "FAMILIAR"]) {
      const matches = await cashRegisterService.getShiftOrders(opened.id, {
        paymentMethod, search: "#" + legacyOrder.orderNumber,
      }, fixture.cashier);
      assert.deepEqual(matches.map(({ id }) => id), [legacyOrder.id]);
    }
    assert.deepEqual(await cashRegisterService.getShiftOrders(opened.id, {
      paymentMethod: "OTHER",
    }, fixture.cashier), []);
    const exactMiss = await cashRegisterService.getShiftOrders(opened.id, {
      paymentMethod: "CARD", search: "#" + legacyOrder.orderNumber.slice(0, -1),
    }, fixture.cashier);
    assert.equal(exactMiss.length, 0);
    const sorted = await Promise.all([0, 1, 2].map((offset) =>
      cashRegisterService.getShiftOrders(opened.id, {
        sort: "payment-method", limit: "1", offset: String(offset),
      }, fixture.cashier),
    ));
    assert.deepEqual(sorted.flat().map(({ id }) => id), [sale.order.id, legacyOrder.id]);

    const cashierEmployeeId = fixture.cashier.employeeId;
    assert.ok(cashierEmployeeId);
    const foreignOrder = await prisma.order.create({
      data: {
        tenantId: fixture.otherTenantId,
        branchId: fixture.otherBranchId,
        shiftId: opened.id,
        orderNumber: `SHIFT_FOREIGN_${fixture.runId}`,
        source: OrderSource.WEB,
        type: OrderType.DELIVERY,
        paymentStatus: PaymentStatus.PAID,
        total: new Prisma.Decimal(500000),
      },
    });
    const cashMethod = await prisma.paymentMethod.findFirstOrThrow({
      where: { code: "CASH" },
    });
    const foreignPayment = await prisma.payment.create({
      data: {
        orderId: foreignOrder.id,
        paymentMethodId: cashMethod.id,
        status: PaymentStatus.PAID,
        amount: new Prisma.Decimal(500000),
        methodCode: "CASH",
        paidAt: new Date(),
      },
    });
    await prisma.revenueRecord.create({
      data: {
        branchId: fixture.otherBranchId,
        orderId: foreignOrder.id,
        paymentId: foreignPayment.id,
        shiftId: opened.id,
        employeeId: cashierEmployeeId,
        source: RevenueRecordSource.ORDER,
        amount: new Prisma.Decimal(500000),
      },
    });
    await prisma.cashTransaction.create({
      data: {
        branchId: fixture.otherBranchId,
        shiftId: opened.id,
        employeeId: cashierEmployeeId,
        orderId: foreignOrder.id,
        paymentId: foreignPayment.id,
        type: CashTransactionType.EXPENSE,
        amount: new Prisma.Decimal(700000),
        reason: "cross-branch regression fixture",
      },
    });

    const isolatedCurrent = await cashRegisterService.getCurrentShift(fixture.cashier);
    assert.equal(isolatedCurrent?.orderCount, 2);
    assert.equal(isolatedCurrent?.cashSales.toFixed(0), "24000");
    assert.equal(isolatedCurrent?.expectedCash.toFixed(0), "124000");
    assert.equal(isolatedCurrent?.currentBalance.toFixed(0), "124000");
    const currentOrdersAfterForeignRows = await cashRegisterService.getShiftOrders(
      opened.id,
      {},
      fixture.cashier,
    );
    assert.deepEqual(
      new Set(currentOrdersAfterForeignRows.map(({ id }) => id)),
      new Set([sale.order.id, legacyOrder.id]),
    );
    const currentEmployeeOrders = await cashRegisterService.getCurrentShiftOrders(
      {},
      fixture.cashier,
    );
    assert.ok(
      !currentEmployeeOrders.some(({ id }) => id === foreignOrder.id),
      "current cashier order list must not include another branch's order",
    );
    const shiftTransactions = await cashRegisterService.getTransactions(
      opened.id,
      { limit: "200" },
      fixture.cashier,
    );
    assert.ok(!Array.isArray(shiftTransactions));
    if (!Array.isArray(shiftTransactions)) {
      assert.ok(
        !shiftTransactions.items.some(({ paymentId }) => paymentId === foreignPayment.id),
      );
    }
    const closed = await cashRegisterService.closeShift(opened.id, { closingBalance: 125500 }, fixture.cashier);
    assert.equal(closed.status, ShiftStatus.CLOSED);
    assert.equal(closed.expectedCash?.toFixed(0), "124000");
    assert.equal(closed.cashDifference?.toFixed(0), "1500");
    assert.equal(closed.orderCount, 2);
    assert.equal(closed.cashTotal.toFixed(0), "24000");
    assert.equal(closed.terminalTotal.toFixed(0), "2000");
    assert.equal(closed.clickTotal.toFixed(0), "1300");
    assert.equal(closed.paymeTotal.toFixed(0), "1700");
    assert.equal(closed.familiarTotal.toFixed(0), "1100");
    assert.equal(closed.salesTotal.toFixed(0), "30100");
    const historyDetail = await cashRegisterService.getShiftHistoryDetail(opened.id, fixture.cashier);
    assert.equal(historyDetail.orderCount, 2);
    assert.equal(historyDetail.salesTotal.toFixed(0), "30100");
    assert.equal(historyDetail.familiarTotal.toFixed(0), "1100");
    assert.equal(historyDetail.clickTotal.toFixed(0), "1300");
    const ownShift = (await cashRegisterService.listOwnShifts({}, fixture.cashier)).find(({ id }) => id === opened.id);
    assert.equal(ownShift?.orderCount, 2);
    assert.equal(await prisma.cashTransaction.count({ where: { shiftId: opened.id, type: CashTransactionType.CLOSING_BALANCE } }), 1);
    await assert.rejects(
      () => cashRegisterService.closeShift(opened.id, { closingBalance: 125500 }, fixture.cashier),
      /already closed/i,
    );
    assert.equal(await prisma.cashTransaction.count({ where: { shiftId: opened.id, type: CashTransactionType.CLOSING_BALANCE } }), 1);

    await assert.rejects(
      () => ordersService.createPosCheckout(posDto(fixture, "after-close", 1, 12000), fixture.cashier),
      /xodim smenasi ochiq bo'lishi shart/i,
    );

    const reopened = await cashRegisterService.openShift({ openingBalance: 0 }, fixture.cashier);
    assert.equal(reopened.status, ShiftStatus.OPEN);
    assert.notEqual(reopened.id, opened.id);
    const zero = await cashRegisterService.closeShift(reopened.id, { closingBalance: 0 }, fixture.cashier);
    assert.equal(zero.cashDifference?.toFixed(0), "0");

    const negativeShift = await cashRegisterService.openShift({ openingBalance: 1000 }, fixture.cashier);
    const negative = await cashRegisterService.closeShift(negativeShift.id, { closingBalance: 500 }, fixture.cashier);
    assert.equal(negative.cashDifference?.toFixed(0), "-500");

    await proveConcurrentOpen(prisma, cashRegisterService);
    await proveConcurrentClose(prisma, cashRegisterService);
    await proveSaleVsCloseRace(prisma, ordersService, cashRegisterService);

    console.info("Shift/Kassa DB-backed validation passed");
  } finally {
    await prisma.onModuleDestroy();
  }
}

async function createFixture(prisma: PrismaService): Promise<Fixture> {
  const runId = Date.now().toString();
  const branch = await prisma.branch.create({
    data: { code: `SHIFT_${runId}`, name: "Shift Sergeli", isActive: true, acceptsOrders: true },
  });
  const otherBranch = await prisma.branch.create({
    data: { code: `SHIFT_OTHER_${runId}`, name: "Shift Other", isActive: true, acceptsOrders: true },
  });
  const category = await prisma.category.create({
    data: { code: `SHIFT_CAT_${runId}`, name: "Shift Lavash", isActive: true },
  });
  const product = await prisma.product.create({
    data: {
      categoryId: category.id,
      code: "CLASSIC_LAVASH",
      name: `Shift Lavash ${runId}`,
      sellingPrice: new Prisma.Decimal(12000),
      isAvailable: true,
    },
  });
  await prisma.paymentMethod.create({ data: { code: "CASH", name: "Naqd", isActive: true } });
  const user = await prisma.user.create({ data: { email: `shift-${runId}@example.test`, displayName: "Shift Cashier" } });
  const employee = await prisma.employee.create({
    data: {
      branchId: branch.id,
      userId: user.id,
      employeeCode: `SHIFT-CASH-${runId}`,
      firstName: "Shift",
      lastName: "Cashier",
      status: EmployeeStatus.ACTIVE,
    },
  });
  const otherUser = await prisma.user.create({ data: { email: `shift-other-${runId}@example.test`, displayName: "Other Cashier" } });
  const otherEmployee = await prisma.employee.create({
    data: {
      branchId: branch.id,
      userId: otherUser.id,
      employeeCode: `SHIFT-OTHER-${runId}`,
      firstName: "Other",
      lastName: "Cashier",
      status: EmployeeStatus.ACTIVE,
    },
  });

  return {
    runId,
    branchId: branch.id,
    tenantId: branch.tenantId,
    otherBranchId: otherBranch.id,
    otherTenantId: otherBranch.tenantId,
    productId: product.id,
    cashier: {
      id: user.id,
      employeeId: employee.id,
      branchId: branch.id,
      roles: ["CASHIER"],
      permissions: ["POS_USE", "SHIFT_VIEW_OWN", "SHIFT_OPEN", "SHIFT_CLOSE"],
    },
    otherCashier: {
      id: otherUser.id,
      employeeId: otherEmployee.id,
      branchId: branch.id,
      roles: ["CASHIER"],
      permissions: ["POS_USE", "SHIFT_VIEW_OWN", "SHIFT_OPEN", "SHIFT_CLOSE"],
    },
  };
}

async function proveConcurrentOpen(
  prisma: PrismaService,
  cashRegisterService: CashRegisterService,
): Promise<void> {
  const fixture = await createFixture(prisma);
  const results = await Promise.allSettled([
    cashRegisterService.openShift({ openingBalance: 0 }, fixture.cashier),
    cashRegisterService.openShift({ openingBalance: 0 }, fixture.cashier),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(
    await prisma.shift.count({
      where: {
        branchId: fixture.branchId,
        ...(fixture.cashier.employeeId ? { employeeId: fixture.cashier.employeeId } : {}),
        status: ShiftStatus.OPEN,
      },
    }),
    1,
  );
}

async function proveConcurrentClose(
  prisma: PrismaService,
  cashRegisterService: CashRegisterService,
): Promise<void> {
  const fixture = await createFixture(prisma);
  const opened = await cashRegisterService.openShift({ openingBalance: 1000 }, fixture.cashier);
  const results = await Promise.allSettled([
    cashRegisterService.closeShift(opened.id, { closingBalance: 1000 }, fixture.cashier),
    cashRegisterService.closeShift(opened.id, { closingBalance: 1000 }, fixture.cashier),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(await prisma.cashTransaction.count({ where: { shiftId: opened.id, type: CashTransactionType.CLOSING_BALANCE } }), 1);
  const closed = await prisma.shift.findUniqueOrThrow({ where: { id: opened.id } });
  assert.equal(closed.status, ShiftStatus.CLOSED);
  assert.equal(closed.expectedCash?.toFixed(0), "1000");
}

async function proveSaleVsCloseRace(
  prisma: PrismaService,
  ordersService: OrdersService,
  cashRegisterService: CashRegisterService,
): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    const fixture = await createFixture(prisma);
    const opened = await cashRegisterService.openShift({ openingBalance: 1000 }, fixture.cashier);
    const results = await Promise.allSettled([
      ordersService.createPosCheckout(posDto(fixture, `race-${index}`, 1, 12000), fixture.cashier),
      cashRegisterService.closeShift(opened.id, { closingBalance: 13000 }, fixture.cashier),
    ]);
    const orders = await prisma.order.findMany({ where: { shiftId: opened.id }, include: { revenueRecords: true, cashTransactions: true } });
    const shift = await prisma.shift.findUniqueOrThrow({ where: { id: opened.id } });

    if (orders.length === 1) {
      assert.equal(orders[0]?.revenueRecords.length, 1);
      assert.equal(orders[0]?.cashTransactions.length, 1);
      assert.equal(shift.status, ShiftStatus.CLOSED);
      assert.equal(shift.cashTotal.toFixed(0), "12000");
      assert.equal(shift.expectedCash?.toFixed(0), "13000");
    } else {
      assert.equal(orders.length, 0);
      assert.ok(results.some((result) => result.status === "rejected"));
      assert.equal(shift.status, ShiftStatus.CLOSED);
      assert.equal(shift.cashTotal.toFixed(0), "0");
      assert.equal(shift.expectedCash?.toFixed(0), "1000");
    }
  }
}

function posDto(
  fixture: Fixture,
  suffix: string,
  quantity: number,
  cashReceived: number,
): CreatePosCheckoutDto {
  return {
    idempotencyKey: `${fixture.runId}-${suffix}`,
    cashReceived,
    items: [{ productId: fixture.productId, quantity }],
  };
}

function assertIsolatedDatabase(): void {
  if (process.env.MAZETTO_SHIFT_DB_SMOKE !== "1") {
    throw new Error("MAZETTO_SHIFT_DB_SMOKE=1 is required");
  }

  const databaseUrl = process.env.DATABASE_URL ?? "";
  assertDisposableLoopbackDatabase(databaseUrl, "shift_qa");
}

void main();
