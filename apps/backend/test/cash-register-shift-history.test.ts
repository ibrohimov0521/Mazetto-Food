import assert from "node:assert/strict";
import test from "node:test";
import { CashTransactionType, Prisma, ShiftStatus } from "@prisma/client";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { CashRegisterService } from "../src/modules/cash-register/cash-register.service";

const cashier: AuthenticatedUser = {
  id: "cashier-a",
  employeeId: "employee-a",
  branchId: "branch-a",
  roles: ["CASHIER"],
  permissions: ["SHIFT_VIEW_OWN"],
};

async function getCurrentCash(
  openingBalance: number,
  cashTransactions: { amount: number; type: CashTransactionType }[],
  revenueRecords: {
    orderId: string | null;
    amount: number;
    methodCode: string | null;
  }[] = [],
  directlyAssignedOrderIds: string[] = [],
  captured?: {
    shiftQuery?: Record<string, unknown>;
    cashTransactionQuery?: Record<string, unknown>;
    cashSalesQuery?: Record<string, unknown>;
    shiftOrdersQuery?: Record<string, unknown>;
    transactionOptions?: Record<string, unknown>;
  },
) {
  const totals = new Map<
    CashTransactionType,
    { amount: Prisma.Decimal; count: number }
  >();
  for (const transaction of cashTransactions) {
    const total = totals.get(transaction.type) ?? {
      amount: new Prisma.Decimal(0),
      count: 0,
    };
    total.amount = total.amount.add(transaction.amount);
    total.count += 1;
    totals.set(transaction.type, total);
  }
  const db = {
    branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
    shift: {
      findFirst: async (query: Record<string, unknown>) => {
        if (captured) captured.shiftQuery = query;
        return {
          id: "shift-a",
          branchId: "branch-a",
          employeeId: "employee-a",
          openingBalance: new Prisma.Decimal(openingBalance),
          cashTransactions: cashTransactions
            .slice(0, 50)
            .map((transaction) => ({
              ...transaction,
              amount: new Prisma.Decimal(transaction.amount),
            })),
          outgoingCashTransfers: [],
        };
      },
    },
    payment: {
      findMany: async () => revenueRecords
        .filter((record) => record.orderId && record.methodCode)
        .map((record, index) => ({ id: "p" + index, amount: new Prisma.Decimal(record.amount), method: { code: record.methodCode } })),
    },
    cashTransaction: {
      findMany: async () => cashTransactions
        .filter((transaction) => transaction.type === CashTransactionType.SALE)
        .map((transaction) => ({ ...transaction, amount: new Prisma.Decimal(transaction.amount) })),
      groupBy: async (query: Record<string, unknown>) => {
        if (captured) captured.cashTransactionQuery = query;
        return [...totals].map(([type, total]) => ({
          type,
          _sum: { amount: total.amount },
          _count: { _all: total.count },
        }));
      },
    },
    revenueRecord: {
      aggregate: async (query: Record<string, unknown>) => {
        if (captured) captured.cashSalesQuery = query;
        return {
          _sum: {
            amount: revenueRecords
              .filter(
                (record) => record.orderId && record.methodCode === "CASH",
              )
              .reduce(
                (total, record) => total.add(record.amount),
                new Prisma.Decimal(0),
              ),
          },
        };
      },
    },
    order: {
      findMany: async (query: Record<string, unknown>) => {
        if (captured) captured.shiftOrdersQuery = query;
        return [
          ...new Set([
            ...directlyAssignedOrderIds,
            ...revenueRecords
              .filter((record) => record.orderId && record.methodCode)
              .map((record) => record.orderId as string),
          ]),
        ]
          .sort()
          .map((id) => ({ id }));
      },
    },
  };
  const prisma = {
    ...db,
    $transaction: async (
      operation: (tx: typeof db) => Promise<unknown>,
      options: Record<string, unknown>,
    ) => {
      if (captured) captured.transactionOptions = options;
      return operation(db);
    },
  };
  const service = new CashRegisterService(prisma as never, {} as never);

  return service.getCurrentShift(cashier);
}

test("current shift balance includes the opening float for a legacy shift without an opening ledger row", async () => {
  const shift = await getCurrentCash(100000, [
    { amount: 25000, type: CashTransactionType.SALE },
    { amount: 10000, type: CashTransactionType.EXPENSE },
  ]);

  assert.equal(shift?.currentBalance.toFixed(0), "115000");
});

test("current shift balance does not count the opening float twice when its ledger row exists", async () => {
  const shift = await getCurrentCash(100000, [
    { amount: 100000, type: CashTransactionType.OPENING_BALANCE },
    { amount: 25000, type: CashTransactionType.SALE },
    { amount: 10000, type: CashTransactionType.EXPENSE },
  ]);

  assert.equal(shift?.currentBalance.toFixed(0), "115000");
});

test("current shift balance does not double count a legacy OPENING ledger row", async () => {
  const shift = await getCurrentCash(100000, [
    { amount: 100000, type: CashTransactionType.OPENING },
    { amount: 25000, type: CashTransactionType.SALE },
    { amount: 10000, type: CashTransactionType.EXPENSE },
  ]);

  assert.equal(shift?.currentBalance.toFixed(0), "115000");
});

test("current shift summary counts direct and revenue-linked orders without loading full ledger history", async () => {
  const captured: {
    shiftQuery?: Record<string, unknown>;
    cashTransactionQuery?: Record<string, unknown>;
    cashSalesQuery?: Record<string, unknown>;
    shiftOrdersQuery?: Record<string, unknown>;
    transactionOptions?: Record<string, unknown>;
  } = {};
  const shift = await getCurrentCash(
    50000,
    [
      { amount: 20000, type: CashTransactionType.SALE },
      { amount: 5000, type: CashTransactionType.REFUND },
    ],
    [
      { orderId: "order-a", amount: 30000, methodCode: "CASH" },
      { orderId: "order-a", amount: 10000, methodCode: "CASH" },
      { orderId: "order-b", amount: 25000, methodCode: "UZCARD" },
      { orderId: "unpaid", amount: 10000, methodCode: null },
    ],
    ["order-c"],
    captured,
  );

  assert.equal(shift?.currentBalance.toFixed(0), "65000");
  assert.equal(shift?.cashSales.toFixed(0), "40000");
  assert.equal(shift?.cashTotal.toFixed(0), "60000"); // Includes the distinct legacy SALE row.
  assert.equal(shift?.terminalTotal.toFixed(0), "25000");
  assert.equal(shift?.salesTotal.toFixed(0), "85000");
  assert.equal(shift?.orderCount, 3);
  assert.deepEqual(shift?.revenueRecords, [
    { orderId: "order-a" },
    { orderId: "order-b" },
    { orderId: "order-c" },
  ]);
  const include = captured.shiftQuery?.include as {
    cashTransactions: Record<string, unknown>;
  };
  assert.equal(include.cashTransactions.take, 50);
  assert.equal("revenueRecords" in include, false);
  assert.deepEqual(captured.cashTransactionQuery, {
    by: ["type"],
    where: { shiftId: "shift-a", branchId: "branch-a" },
    _sum: { amount: true },
    _count: { _all: true },
  });
  assert.deepEqual(captured.cashSalesQuery, {
    where: {
      shiftId: "shift-a",
      branchId: "branch-a",
      payment: { method: { code: "CASH" } },
    },
    _sum: { amount: true },
  });
  assert.deepEqual(captured.shiftOrdersQuery, {
    where: {
      branchId: "branch-a",
      OR: [
        { shiftId: "shift-a" },
        {
          revenueRecords: {
            some: {
              shiftId: "shift-a",
              branchId: "branch-a",
            },
          },
        },
      ],
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  assert.deepEqual(captured.transactionOptions, {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
});

test("current shift summaries ignore ledger rows assigned across branches", async () => {
  const captured: Record<string, Record<string, unknown>> = {};
  const db = {
    shift: {
      findFirst: async () => ({
        id: "shift-a",
        branchId: "branch-a",
        employeeId: "employee-a",
        openingBalance: new Prisma.Decimal(0),
        cashTransactions: [
          { id: "local", branchId: "branch-a", amount: new Prisma.Decimal(10) },
          {
            id: "foreign",
            branchId: "branch-b",
            amount: new Prisma.Decimal(900000),
          },
        ],
        outgoingCashTransfers: [
          { id: "local-transfer", branchId: "branch-a" },
          { id: "foreign-transfer", branchId: "branch-b" },
        ],
      }),
    },
    payment: { findMany: async () => [] },
    cashTransaction: {
      findMany: async () => [],
      groupBy: async (query: Record<string, unknown>) => {
        captured.cashTransactions = query;
        return [];
      },
    },
    revenueRecord: {
      aggregate: async (query: Record<string, unknown>) => {
        captured.revenueRecords = query;
        return { _sum: { amount: new Prisma.Decimal(0) } };
      },
    },
    order: {
      findMany: async (query: Record<string, unknown>) => {
        captured.orders = query;
        return [];
      },
    },
  };
  const service = new CashRegisterService(
    {
      ...db,
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      $transaction: async (operation: (tx: typeof db) => Promise<unknown>) =>
        operation(db),
    } as never,
    {} as never,
  );

  const shift = await service.getCurrentShift(cashier);

  assert.deepEqual(
    (shift?.cashTransactions as { id: string }[]).map(({ id }) => id),
    ["local"],
  );
  assert.deepEqual(
    (shift?.outgoingCashTransfers as { id: string }[]).map(({ id }) => id),
    ["local-transfer"],
  );
  assert.deepEqual(captured.cashTransactions?.where, {
    shiftId: "shift-a",
    branchId: "branch-a",
  });
  assert.deepEqual(
    (captured.revenueRecords?.where as Record<string, unknown>).branchId,
    "branch-a",
  );
  const orderWhere = captured.orders?.where as Record<string, unknown>;
  assert.equal(orderWhere.branchId, "branch-a");
  assert.deepEqual(
    (
      (orderWhere.OR as Record<string, unknown>[])[1]?.revenueRecords as {
        some: Record<string, unknown>;
      }
    ).some,
    { shiftId: "shift-a", branchId: "branch-a" },
  );
});

test("cashier can read their own shift order history with requested filters", async () => {
  const captured: { orderQuery?: Record<string, unknown> } = {};
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async () => ({
          id: "shift-a",
          branchId: "branch-a",
          employeeId: "employee-a",
        }),
      },
      order: {
        findMany: async (query: Record<string, unknown>) => {
          captured.orderQuery = query;
          return [];
        },
      },
    } as never,
    {} as never,
  );

  assert.deepEqual(
    await service.getShiftOrders(
      "shift-a",
      { status: "CANCELLED", search: "WEB101", limit: "20", offset: "40" },
      cashier,
    ),
    [],
  );
  const where = captured.orderQuery?.where as Record<string, unknown>;
  assert.deepEqual(where.AND, [
    {
      OR: [
        { shiftId: "shift-a" },
        {
          revenueRecords: {
            some: { shiftId: "shift-a", branchId: "branch-a" },
          },
        },
      ],
    },
  ]);
  assert.equal(where.branchId, "branch-a");
  assert.deepEqual(where.branch, { tenantId: "tenant-a" });
  assert.ok(
    Array.isArray(where.OR),
    "Search must not replace the shift membership condition",
  );
  assert.deepEqual(captured.orderQuery?.orderBy, [
    { createdAt: "desc" },
    { id: "desc" },
  ]);
  const include = captured.orderQuery?.include as {
    payments: { include: { refunds: unknown } };
  };
  assert.deepEqual(include.payments.include.refunds, {
    select: {
      id: true,
      orderItemId: true,
      amount: true,
      reason: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
  assert.equal(captured.orderQuery?.skip, 40);
  assert.equal(captured.orderQuery?.take, 20);
  assert.equal(
    (captured.orderQuery?.where as { status: string }).status,
    "CANCELLED",
  );
});

test("cashier cannot read another employee's shift orders", async () => {
  let queriedOrders = false;
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async () => ({
          id: "shift-b",
          branchId: "branch-a",
          employeeId: "employee-b",
        }),
      },
      order: {
        findMany: async () => {
          queriedOrders = true;
          return [];
        },
      },
    } as never,
    {} as never,
  );

  await assert.rejects(
    service.getShiftOrders("shift-b", {}, cashier),
    /Cannot access another employee shift/,
  );
  assert.equal(queriedOrders, false);
});

test("cashier shift history only requests their own tenant-scoped shifts", async () => {
  const captured: { shiftQuery?: Record<string, unknown> } = {};
  const service = new CashRegisterService(
    {
      $queryRaw: async () => [{ shiftId: "shift-a", orderCount: 4 }],
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findMany: async (query: Record<string, unknown>) => {
          captured.shiftQuery = query;
          return [{ id: "shift-a", orderCount: 0 }];
        },
      },
    } as never,
    {} as never,
  );

  const shifts = await service.listOwnShifts(
    { limit: "25", offset: "50" },
    cashier,
  );
  assert.deepEqual(captured.shiftQuery?.where, {
    employeeId: "employee-a",
    branch: { tenantId: "tenant-a" },
  });
  assert.equal(captured.shiftQuery?.take, 25);
  assert.equal(captured.shiftQuery?.skip, 50);
  assert.equal(
    captured.shiftQuery?.select &&
      (captured.shiftQuery?.select as Record<string, unknown>)._count,
    undefined,
  );
  assert.equal(shifts[0]?.orderCount, 4);
});

test("shift cash transaction history returns a stable, paginated page and exact total", async () => {
  const captured: {
    transactionQuery?: Record<string, unknown>;
    countWhere?: unknown;
  } = {};
  const rows = [{ id: "transaction-101" }];
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async () => ({
          id: "shift-a",
          branchId: "branch-a",
          employeeId: "employee-a",
        }),
      },
      cashTransaction: {
        findMany: async (query: Record<string, unknown>) => {
          captured.transactionQuery = query;
          return rows;
        },
        count: async ({ where }: { where: unknown }) => {
          captured.countWhere = where;
          return 101;
        },
      },
    } as never,
    {} as never,
  );

  assert.deepEqual(
    await service.getTransactions(
      "shift-a",
      { limit: "500", offset: "50" },
      cashier,
    ),
    { items: rows, total: 101 },
  );
  assert.deepEqual(captured.transactionQuery?.where, {
    shiftId: "shift-a",
    branchId: "branch-a",
  });
  assert.deepEqual(captured.transactionQuery?.orderBy, [
    { occurredAt: "desc" },
    { id: "desc" },
  ]);
  assert.equal(captured.transactionQuery?.skip, 50);
  assert.equal(captured.transactionQuery?.take, 100);
  assert.deepEqual(captured.countWhere, {
    shiftId: "shift-a",
    branchId: "branch-a",
  });
});

test("cash transaction history keeps the legacy array response without page parameters", async () => {
  const captured: { transactionQuery?: Record<string, unknown> } = {};
  const rows = [{ id: "legacy-transaction" }];
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async () => ({
          id: "shift-a",
          branchId: "branch-a",
          employeeId: "employee-a",
        }),
      },
      cashTransaction: {
        findMany: async (query: Record<string, unknown>) => {
          captured.transactionQuery = query;
          return rows;
        },
      },
    } as never,
    {} as never,
  );

  assert.deepEqual(await service.getTransactions("shift-a", {}, cashier), rows);
  assert.equal(captured.transactionQuery?.take, 200);
  assert.equal(captured.transactionQuery?.skip, undefined);
  assert.deepEqual(captured.transactionQuery?.orderBy, [
    { occurredAt: "desc" },
    { id: "desc" },
  ]);
});

test("cash transaction history returns an empty page for an unknown shift", async () => {
  let queriedTransactions = false;
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: { findFirst: async () => null },
      cashTransaction: {
        findMany: async () => {
          queriedTransactions = true;
          return [];
        },
        count: async () => {
          queriedTransactions = true;
          return 0;
        },
      },
    } as never,
    {} as never,
  );

  assert.deepEqual(
    await service.getTransactions("missing-shift", { limit: "50" }, cashier),
    { items: [], total: 0 },
  );
  assert.equal(queriedTransactions, false);
});

test("branch shift viewers can open a historical shift within their tenant", async () => {
  const captured: { shiftQuery?: Record<string, unknown> } = {};
  const manager: AuthenticatedUser = {
    ...cashier,
    employeeId: "manager-a",
    roles: ["BRANCH_MANAGER"],
    permissions: ["SHIFT_VIEW_BRANCH"],
  };
  const service = new CashRegisterService(
    {
      $queryRaw: async () => [{ shiftId: "shift-old", orderCount: 7 }],
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async (query: Record<string, unknown>) => {
          captured.shiftQuery = query;
          return {
            id: "shift-old",
            employeeId: "employee-a",
            branchId: "branch-a",
            status: "CLOSED",
            shiftNumber: 12,
            orderCount: 0,
          };
        },
      },
    } as never,
    {} as never,
  );

  const shift = await service.getShiftHistoryDetail("shift-old", manager);
  assert.equal(shift.status, "CLOSED");
  assert.equal(shift.orderCount, 7);
  assert.deepEqual(captured.shiftQuery?.where, {
    id: "shift-old",
    branch: { tenantId: "tenant-a" },
  });
});

test("shift history sorts before pagination and safely ignores unknown sort values", async () => {
  for (const [sort, orderBy] of [
    ["amount-high", [{ total: "desc" }, { id: "desc" }]],
    ["amount-low", [{ total: "asc" }, { id: "asc" }]],
    ["oldest", [{ createdAt: "asc" }, { id: "asc" }]],
    ["untrusted-column", [{ createdAt: "desc" }, { id: "desc" }]],
  ] as const) {
    let captured: unknown;
    const service = new CashRegisterService(
      {
        branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
        shift: {
          findFirst: async () => ({
            id: "shift-a",
            branchId: "branch-a",
            employeeId: "employee-a",
          }),
        },
        order: {
          findMany: async (query: unknown) => {
            captured = query;
            return [];
          },
        },
      } as never,
      {} as never,
    );
    await service.getShiftOrders(
      "shift-a",
      { sort, limit: "20", offset: "100" },
      cashier,
    );
    assert.deepEqual((captured as { orderBy: unknown }).orderBy, orderBy);
    assert.equal((captured as { skip: number }).skip, 100);
  }
});

test("own shift history returns a live cash balance for open shifts", async () => {
  const captured: { cashTransactionQuery?: Record<string, unknown> } = {};
  const shifts = [
    {
      id: "shift-open",
      branchId: "branch-a",
      shiftNumber: 13,
      status: ShiftStatus.OPEN,
      openingBalance: new Prisma.Decimal(50_000),
      expectedCash: null,
      branch: { id: "branch-a", name: "Asosiy" },
    },
    {
      id: "shift-closed",
      branchId: "branch-a",
      shiftNumber: 12,
      status: ShiftStatus.CLOSED,
      openingBalance: new Prisma.Decimal(20_000),
      expectedCash: new Prisma.Decimal(45_000),
      branch: { id: "branch-a", name: "Asosiy" },
    },
  ];
  const totals = [
    {
      shiftId: "shift-open",
      type: CashTransactionType.OPENING_BALANCE,
      _sum: { amount: new Prisma.Decimal(50_000) },
      _count: { _all: 1 },
    },
    {
      shiftId: "shift-open",
      type: CashTransactionType.SALE,
      _sum: { amount: new Prisma.Decimal(20_000) },
      _count: { _all: 1 },
    },
    {
      shiftId: "shift-open",
      type: CashTransactionType.EXPENSE,
      _sum: { amount: new Prisma.Decimal(1_000) },
      _count: { _all: 1 },
    },
  ];
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: { findMany: async () => shifts },
      cashTransaction: {
        groupBy: async (query: Record<string, unknown>) => {
          captured.cashTransactionQuery = query;
          return totals;
        },
      },
      $queryRaw: async () => [{ shiftId: "shift-open", orderCount: 4 }],
    } as never,
    {} as never,
  );

  const rows = await service.listOwnShifts({}, cashier);
  assert.equal(rows[0]?.currentCash?.toFixed(0), "69000");
  assert.equal(rows[0]?.expectedCash, null);
  assert.equal(rows[1]?.currentCash, null);
  assert.equal(rows[1]?.expectedCash?.toFixed(0), "45000");
  assert.deepEqual(captured.cashTransactionQuery?.where, {
    OR: [{ shiftId: "shift-open", branchId: "branch-a" }],
  });
});
test("manager role name alone cannot read another employee's cash history", async () => {
  let queriedTransactions = false;
  const managerWithoutBranchView: AuthenticatedUser = {
    ...cashier,
    employeeId: "manager-a",
    roles: ["BRANCH_MANAGER"],
    permissions: ["SHIFT_VIEW_OWN"],
  };
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async () => ({
          id: "shift-b",
          branchId: "branch-a",
          employeeId: "employee-b",
        }),
      },
      cashTransaction: {
        findMany: async () => {
          queriedTransactions = true;
          return [];
        },
      },
    } as never,
    {} as never,
  );

  await assert.rejects(
    service.getTransactions("shift-b", {}, managerWithoutBranchView),
    /Cannot access another employee shift/,
  );
  assert.equal(queriedTransactions, false);
});

test("branch-view permission allows a manager to read another same-branch cash history", async () => {
  let queriedTransactions = false;
  const branchManager: AuthenticatedUser = {
    ...cashier,
    employeeId: "manager-a",
    roles: ["BRANCH_MANAGER"],
    permissions: ["SHIFT_VIEW_OWN", "SHIFT_VIEW_BRANCH"],
  };
  const rows = [{ id: "transaction-b" }];
  const service = new CashRegisterService(
    {
      branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
      shift: {
        findFirst: async () => ({
          id: "shift-b",
          branchId: "branch-a",
          employeeId: "employee-b",
        }),
      },
      cashTransaction: {
        findMany: async () => {
          queriedTransactions = true;
          return rows;
        },
      },
    } as never,
    {} as never,
  );

  assert.deepEqual(
    await service.getTransactions("shift-b", {}, branchManager),
    rows,
  );
  assert.equal(queriedTransactions, true);
});

test("cash register excludes count snapshots while preserving signed cash movements", async () => {
  const shift = await getCurrentCash(100000, [
    { amount: 50000, type: CashTransactionType.SALE },
    { amount: 10000, type: CashTransactionType.CASH_IN },
    { amount: 12000, type: CashTransactionType.EXPENSE },
    { amount: 5000, type: CashTransactionType.REFUND },
    { amount: 8000, type: CashTransactionType.CASH_OUT },
    { amount: 134000, type: CashTransactionType.CLOSING_BALANCE },
  ]);
  assert.equal(shift?.expectedCash.toFixed(2), "135000.00");
  assert.equal(shift?.currentBalance.toFixed(2), "135000.00");
});

test("product sales group quantities in the database and stay scoped to the shift", async () => {
  const service = new CashRegisterService({
    branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
    shift: { findFirst: async (args: Prisma.ShiftFindFirstArgs) => {
      assert.deepEqual(args.where, { id: "shift-a", branch: { tenantId: "tenant-a" } });
      return { id: "shift-a", branchId: "branch-a", employeeId: "employee-a" };
    } },
    orderItem: { groupBy: async (args: Prisma.OrderItemGroupByArgs) => {
      assert.deepEqual(args.by, ["productName"]);
      assert.deepEqual(args._sum, { quantity: true });
      assert.deepEqual(args.orderBy, [{ _sum: { quantity: "desc" } }, { productName: "asc" }]);
      assert.deepEqual(args.where, {
        status: "ACTIVE",
        order: {
          tenantId: "tenant-a", branchId: "branch-a", status: { not: "CANCELLED" },
          paymentStatus: { in: ["PAID", "SUCCESS", "PARTIALLY_REFUNDED"] },
          OR: [
            { revenueRecords: { some: { shiftId: "shift-a", branchId: "branch-a", source: "ORDER", paymentId: { not: null } } } },
            { shiftId: "shift-a", revenueRecords: { none: { branchId: "branch-a", source: "ORDER", paymentId: { not: null } } } },
          ],
        },
      });
      return [
        { productName: "Coffee", _sum: { quantity: new Prisma.Decimal("8.5") } },
        { productName: "Lavash", _sum: { quantity: new Prisma.Decimal(3) } },
      ];
    } },
  } as never, {} as never);
  assert.deepEqual(await service.getShiftProductSales("shift-a", cashier), [
    { productName: "Coffee", quantity: "8.5" },
    { productName: "Lavash", quantity: "3" },
  ]);
});

test("product sales cannot read another employee's shift without branch scope", async () => {
  const service = new CashRegisterService({
    branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
    shift: { findFirst: async () => ({ id: "shift-a", branchId: "branch-a", employeeId: "employee-b" }) },
    orderItem: { groupBy: async () => assert.fail("Read attempted after scope rejection") },
  } as never, {} as never);
  await assert.rejects(service.getShiftProductSales("shift-a", cashier), /Cannot access another employee shift/);
});
