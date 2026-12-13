import assert from "node:assert/strict";
import test from "node:test";
import { CashTransactionType, Prisma } from "@prisma/client";
import { calculateCashBalance } from "../src/modules/cash-register/cash-balance";
import { ShiftsService } from "../src/modules/shifts/shifts.service";

test("legacy OPENING ledger rows are included once in the current cash balance", () => {
  const currentCash = calculateCashBalance(new Prisma.Decimal(100000), [
    { amount: new Prisma.Decimal(100000), type: CashTransactionType.OPENING },
    { amount: new Prisma.Decimal(25000), type: CashTransactionType.SALE },
    { amount: new Prisma.Decimal(10000), type: CashTransactionType.EXPENSE },
  ]);

  assert.equal(currentCash.toFixed(0), "115000");
});

test("smena hisobotida Uzcard va Humo terminalga, naqd esa kassaga yoziladi", () => {
  const service = new ShiftsService({} as never);
  const calculate = (
    service as unknown as {
      calculateShiftTotals: (
        payments: {
          amount: Prisma.Decimal;
          method: { code: string };
        }[],
        cashTransactions: never[],
        orderCount: number,
      ) => Record<string, Prisma.Decimal | number>;
    }
  ).calculateShiftTotals.bind(service);
  const totals = calculate(
    [
      { amount: new Prisma.Decimal(10000), method: { code: "CASH" } },
      { amount: new Prisma.Decimal(20000), method: { code: "CARD" } },
      { amount: new Prisma.Decimal(30000), method: { code: "UZCARD" } },
      { amount: new Prisma.Decimal(40000), method: { code: "HUMO" } },
      { amount: new Prisma.Decimal(5000), method: { code: "CLICK" } },
      { amount: new Prisma.Decimal(7000), method: { code: "ONLINE" } },
      { amount: new Prisma.Decimal(911), method: { code: "FAMILIAR" } },
    ],
    [],
    7,
  );

  assert.equal((totals.cashTotal as Prisma.Decimal).toFixed(0), "10000");
  assert.equal((totals.terminalTotal as Prisma.Decimal).toFixed(0), "90000");
  assert.equal((totals.clickTotal as Prisma.Decimal).toFixed(0), "5000");
  assert.equal((totals.otherPaymentTotal as Prisma.Decimal).toFixed(0), "7000");
  assert.equal((totals.familiarTotal as Prisma.Decimal).toFixed(0), "911");
  assert.equal((totals.salesTotal as Prisma.Decimal).toFixed(0), "112911");
  assert.equal(totals.orderCount, 7);
});

test("smena jami eski SALE va yangi to'lovlarni aynan bir marta sanaydi", () => {
  type Totals = {
    salesTotal: Prisma.Decimal;
    cashTotal: Prisma.Decimal;
    expensesTotal: Prisma.Decimal;
    incomeTotal: Prisma.Decimal;
    refundsTotal: Prisma.Decimal;
  };
  type ShiftTotals = {
    calculateShiftTotals: (
      payments: {
        id: string;
        amount: Prisma.Decimal;
        method: { code: string };
      }[],
      transactions: {
        amount: Prisma.Decimal;
        paymentId: string | null;
        type: CashTransactionType;
      }[],
      orderCount: number,
    ) => Totals;
    calculateExpectedCash: (
      openingBalance: Prisma.Decimal,
      totals: Totals,
      transactions: {
        amount: Prisma.Decimal;
        paymentId: string | null;
        type: CashTransactionType;
      }[],
    ) => Prisma.Decimal;
  };
  const service = new ShiftsService({} as never);
  const methods = service as unknown as ShiftTotals;
  const payments = [
    {
      id: "cash-linked",
      amount: new Prisma.Decimal(10_000),
      method: { code: "CASH" },
    },
    {
      id: "cash-no-sale-row",
      amount: new Prisma.Decimal(5_000),
      method: { code: "CASH" },
    },
    {
      id: "card",
      amount: new Prisma.Decimal(20_000),
      method: { code: "CARD" },
    },
  ];
  const transactions = [
    {
      type: CashTransactionType.SALE,
      paymentId: "cash-linked",
      amount: new Prisma.Decimal(10_000),
    },
    {
      type: CashTransactionType.SALE,
      paymentId: null,
      amount: new Prisma.Decimal(4_000),
    },
    {
      type: CashTransactionType.SALE,
      paymentId: "missing-payment",
      amount: new Prisma.Decimal(3_000),
    },
    {
      type: CashTransactionType.INCOME,
      paymentId: null,
      amount: new Prisma.Decimal(3_000),
    },
    {
      type: CashTransactionType.EXPENSE,
      paymentId: null,
      amount: new Prisma.Decimal(1_000),
    },
    {
      type: CashTransactionType.REFUND,
      paymentId: null,
      amount: new Prisma.Decimal(2_000),
    },
    {
      type: CashTransactionType.WITHDRAW,
      paymentId: null,
      amount: new Prisma.Decimal(500),
    },
  ];
  const totals = methods.calculateShiftTotals(payments, transactions, 3);
  const expectedCash = methods.calculateExpectedCash(
    new Prisma.Decimal(10_000),
    totals,
    transactions,
  );

  assert.equal(totals.salesTotal.toFixed(0), "42000");
  assert.equal(totals.cashTotal.toFixed(0), "22000");
  assert.equal(expectedCash.toFixed(0), "31500");
});

test("smena yopilishi to'lovsiz zal buyurtmasini sanaydi va keyingi refundni qayta qo'shmaydi", async () => {
  const shiftState: Record<string, unknown> = {
    id: "shift-b",
    branchId: "branch-a",
    employeeId: "employee-a",
    status: "OPEN",
    openingBalance: new Prisma.Decimal(50_000),
  };
  let closeData: Record<string, unknown> | undefined;
  const tx = {
    $queryRawUnsafe: async () => [],
    restaurantTenant: {
      findFirst: async () => ({ id: "tenant-a" }),
    },
    branch: {
      findFirst: async () => ({ id: "branch-a" }),
    },
    shift: {
      findUnique: async () => ({ ...shiftState }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        closeData = data;
        Object.assign(shiftState, data);
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({ ...shiftState }),
    },
    employee: { findFirst: async () => ({ id: "employee-a" }) },
    cashTransfer: { findFirst: async () => null },
    payment: {
      findMany: async (args: {
        where: {
          revenueRecords: {
            some: { shiftId: string; branchId: string; source: string };
          };
        };
      }) => {
        assert.deepEqual(args.where.revenueRecords.some, {
          shiftId: "shift-b",
          branchId: "branch-a",
          source: "ORDER",
        });
        return [];
      },
    },
    cashTransaction: {
      findMany: async () => [
        { type: "REFUND", amount: new Prisma.Decimal(24_000) },
      ],
      create: async () => ({ id: "closing-row-b" }),
    },
    order: {
      count: async (args: { where: { branchId: string; AND: unknown[] } }) => {
        assert.deepEqual(args.where, {
          branchId: "branch-a",
          AND: [
            {
              OR: [
                { shiftId: "shift-b" },
                {
                  revenueRecords: {
                    some: { shiftId: "shift-b", branchId: "branch-a" },
                  },
                },
              ],
            },
          ],
        });
        // The direct shift order is an unpaid DINE_IN order; the other is a
        // legacy/refund-linked order that only has a revenue-record relation.
        return 2;
      },
    },
  };
  const prisma = {
    $transaction: async <T>(callback: (database: typeof tx) => Promise<T>) =>
      callback(tx),
  };
  const service = new ShiftsService(prisma as never);

  await service.closeShift(
    "shift-b",
    { closingBalance: 26_000 },
    {
      id: "cashier-a",
      employeeId: "employee-a",
      branchId: "branch-a",
      tenantId: "tenant-a",
      membershipId: "membership-a",
      isGlobalScope: false,
      roles: ["CASHIER"],
      permissions: ["SHIFT_CLOSE"],
    },
  );

  assert.ok(closeData);
  assert.equal((closeData.expectedCash as Prisma.Decimal).toFixed(0), "26000");
  assert.equal((closeData.cashTotal as Prisma.Decimal).toFixed(0), "0");
  assert.equal((closeData.refundsTotal as Prisma.Decimal).toFixed(0), "24000");
  assert.equal((closeData.salesTotal as Prisma.Decimal).toFixed(0), "0");
  assert.equal(closeData.orderCount, 2);
  assert.equal((closeData.cashDifference as Prisma.Decimal).toFixed(0), "0");
});

test("shift close rejects a branch outside the actor tenant before writes", async () => {
  let shiftCloseWrites = 0;
  let cashTransactionWrites = 0;
  const shift = {
    id: "foreign-shift",
    branchId: "branch-b",
    employeeId: "employee-b",
    status: "OPEN",
    openingBalance: new Prisma.Decimal(0),
  };
  const tx = {
    $queryRawUnsafe: async () => [],
    restaurantTenant: {
      findFirst: async () => ({ id: "tenant-a" }),
    },
    branch: {
      findFirst: async () => null,
    },
    shift: {
      findUnique: async () => shift,
      updateMany: async () => {
        shiftCloseWrites += 1;
        return { count: 1 };
      },
    },
    employee: {
      findFirst: async () => ({ id: "employee-a" }),
    },
    cashTransaction: {
      create: async () => {
        cashTransactionWrites += 1;
        return { id: "closing-row" };
      },
    },
  };
  const service = new ShiftsService({
    $transaction: async <T>(callback: (database: typeof tx) => Promise<T>) =>
      callback(tx),
  } as never);

  await assert.rejects(
    () =>
      service.closeShift(
        "foreign-shift",
        { closingBalance: 0 },
        {
          id: "restaurant-admin-a",
          employeeId: "employee-a",
          tenantId: "tenant-a",
          membershipId: "membership-a",
          isGlobalScope: true,
          roles: ["SUPER_ADMIN"],
          permissions: ["SHIFT_CLOSE"],
        },
      ),
    /Branch not found/,
  );

  assert.equal(shiftCloseWrites, 0);
  assert.equal(cashTransactionWrites, 0);
});

test("closing count snapshots are not movements in the shared cash balance", () => {
  const inputs = [
    { amount: "100000", type: CashTransactionType.OPENING_BALANCE },
    { amount: "50000", type: CashTransactionType.SALE },
    { amount: "10000", type: CashTransactionType.CASH_IN },
    { amount: "12000", type: CashTransactionType.EXPENSE },
    { amount: "5000", type: CashTransactionType.REFUND },
    { amount: "8000", type: CashTransactionType.CASH_OUT },
    { amount: "130000", type: CashTransactionType.CLOSING },
    { amount: "134000", type: CashTransactionType.CLOSING_BALANCE },
  ];
  const balance = calculateCashBalance(
    new Prisma.Decimal("100000"),
    inputs.map(({ amount, type }) => ({ amount: new Prisma.Decimal(amount), type })),
  );
  assert.equal(balance.toFixed(2), "135000.00");
});
