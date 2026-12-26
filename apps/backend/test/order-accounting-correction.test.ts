import assert from "node:assert/strict";
import test from "node:test";
import { OrderSource, OrderStatus, OrderType, PaymentStatus, Prisma } from "@prisma/client";
import { correctedOrderAmounts, correctedCashStatus, lockCorrectionShifts } from "../src/modules/orders/order-accounting-correction";
import { calculateShiftPaymentTotals } from "../src/modules/shifts/shift-payment-report";

const d = (n: number) => new Prisma.Decimal(n);
const order = { source: OrderSource.POS, type: OrderType.DELIVERY, subtotal: d(87000), discountTotal: d(0), serviceFeeTotal: d(0), deliveryFeeTotal: d(900_000_000) };

test("incorrect delivery fee correction preserves item prices and computes exact total", () => {
  const corrected = correctedOrderAmounts(order, 100000);
  assert.equal(corrected.total.toNumber(), 100000);
  assert.equal(corrected.deliveryFeeTotal.toNumber(), 13000);
  assert.equal(corrected.discountTotal.toNumber(), 0);
  assert.throws(() => correctedOrderAmounts(order, 80000));
  assert.throws(() => correctedOrderAmounts(order, -1));
  assert.equal(correctedOrderAmounts(order, 187000).deliveryFeeTotal.toNumber(), 100000);
  assert.equal(correctedOrderAmounts(order, 87000).deliveryFeeTotal.toNumber(), 0);
  assert.throws(() => correctedOrderAmounts(order, 187001), /100 000/);
});

test("zero or partial actual cash is not paid, cancelled order cannot retain cash", () => {
  assert.equal(correctedCashStatus(0, d(100000), OrderStatus.NEW), PaymentStatus.PENDING);
  assert.equal(correctedCashStatus(87000, d(100000), OrderStatus.NEW), PaymentStatus.PENDING);
  assert.equal(correctedCashStatus(100000, d(100000), OrderStatus.COMPLETED), PaymentStatus.PAID);
  assert.throws(() => correctedCashStatus(1, d(100000), OrderStatus.CANCELLED));
  assert.throws(() => correctedCashStatus(100001, d(100000), OrderStatus.NEW));
});

test("corrected payment feeds sales/cash once and cancelled orders contribute no sales", () => {
  const payment = { id: "p", amount: d(100000), method: { code: "CASH" }, order: { status: OrderStatus.NEW } };
  const cash = { paymentId: "p", amount: d(100000), type: "SALE" as const, order: { status: OrderStatus.NEW } };
  const result = calculateShiftPaymentTotals([payment], [cash]);
  assert.equal(result.salesTotal.toNumber(), 100000);
  assert.equal(result.cashTotal.toNumber(), 100000);
  const cancelled = calculateShiftPaymentTotals([{ ...payment, order: { status: OrderStatus.CANCELLED } }], [{ ...cash, order: { status: OrderStatus.CANCELLED } }]);
  assert.equal(cancelled.salesTotal.toNumber(), 0);
  assert.equal(cancelled.cashTotal.toNumber(), 0);
});

test("closed or cross-branch shifts are locked and rejected", async () => {
  const locks: string[] = [];
  const tx = {
    $queryRawUnsafe: async (_q: string, id: string) => { locks.push(id); return [{ id }]; },
    shift: { findUnique: async ({ where }: { where: { id: string } }) => ({ status: where.id === "closed" ? "CLOSED" : "OPEN", branchId: where.id === "other" ? "other" : "branch" }) },
  } as unknown as Prisma.TransactionClient;
  await lockCorrectionShifts(tx, "branch", ["open", "open"]);
  assert.deepEqual(locks, ["open"]);
  await assert.rejects(lockCorrectionShifts(tx, "branch", ["closed"]), /Smena yopilgan/);
  await assert.rejects(lockCorrectionShifts(tx, "branch", ["other"]), /Smena yopilgan/);
});
