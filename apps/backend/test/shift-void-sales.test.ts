import assert from "node:assert/strict";
import test from "node:test";
import { CashTransactionType, OrderStatus, Prisma } from "@prisma/client";
import { readLiveShiftPaymentTotals } from "../src/modules/shifts/shift-payment-report";
import { ShiftsService } from "../src/modules/shifts/shifts.service";

const complete = { status: OrderStatus.COMPLETED };
const cancelled = { status: OrderStatus.CANCELLED };
const money = (n: number) => new Prisma.Decimal(n);
const payment = (id: string, code: string, amount: number, order: { status: OrderStatus } = complete) =>
  ({ id, amount: money(amount), method: { code }, order });
const sale = (amount: number, paymentId: string | null, order: { status: OrderStatus } = complete) =>
  ({ amount: money(amount), paymentId, type: CashTransactionType.SALE, order });
const shift = { id: "shift-report", branchId: "branch-report", openingBalance: money(10_000) };
const payments = [
  payment("cash-ok", "CASH", 110_000),
  payment("card-ok", "CARD", 90_000),
  payment("cash-void", "CASH", 197_000, cancelled),
  payment("card-void", "CARD", 24_000, cancelled),
];
const cashTransactions = [
  sale(110_000, "cash-ok"),
  sale(197_000, "cash-void"), // Linked payment still identifies the cancelled sale.
  sale(1_000, null, cancelled), // Legacy cancelled cash-only row.
  sale(2_000, null),
  { ...sale(3_000, "old-paid"), payment: { order: cancelled } },
];

test("live shift report excludes cancelled cash, card and legacy sale rows without double-counting", async () => {
  const tx = {
    payment: { findMany: async () => payments },
    cashTransaction: { findMany: async () => cashTransactions },
  };
  const totals = await readLiveShiftPaymentTotals(tx as never, shift);
  assert.equal(totals.salesTotal.toString(), "202000");
  assert.equal(totals.cashTotal.toString(), "112000");
  assert.equal(totals.terminalTotal.toString(), "90000");
});

test("closing totals exclude cancellations but do not treat the status as a refund", async () => {
  const tx = {
    payment: { findMany: async () => payments },
    cashTransaction: { findMany: async () => [
      ...cashTransactions,
      { type: CashTransactionType.REFUND, amount: money(4_000), paymentId: null },
    ] },
    order: { count: async () => 4 },
  };
  const service = new ShiftsService({} as never) as unknown as {
    loadShiftCloseSnapshot: (tx: unknown, shift: unknown) => Promise<{
      totals: { salesTotal: Prisma.Decimal; cashTotal: Prisma.Decimal; refundsTotal: Prisma.Decimal };
      expectedCash: Prisma.Decimal;
    }>;
  };
  const snapshot = await service.loadShiftCloseSnapshot(tx, shift);
  assert.equal(snapshot.totals.salesTotal.toString(), "202000");
  assert.equal(snapshot.totals.cashTotal.toString(), "112000");
  assert.equal(snapshot.totals.refundsTotal.toString(), "4000");
  assert.equal(snapshot.expectedCash.toString(), "319000");
});
