import assert from "node:assert/strict";
import test from "node:test";
import { Prisma, CashTransactionType } from "@prisma/client";
import { shortageSummary, validateShortageInput, type ShortageInput } from "../src/modules/shifts/shift-shortage-resolution";
import { calculateCashBalance } from "../src/modules/cash-register/cash-balance";
import { calculateShiftPaymentTotals } from "../src/modules/shifts/shift-payment-report";
const d = (value: number) => new Prisma.Decimal(value);
const base: ShortageInput = { kind: "CASH_RECEIVED", amount: "20000", reason: "Naqd sanab olindi", receivingShiftId: "open-shift", confirmCashReceived: true, requestKey: "unique-key-test-001" };
test("cash shortage retains original close variance and separates recovery from accounting correction", () => {
  const summary = shortageSummary(d(-50000), [{kind: "CASH_RECEIVED", amount: d(20000)}, {kind: "ACCOUNTING_ERROR", amount: d(15000)}]);
  assert.equal(summary.original.toNumber(), 50000);
  assert.equal(summary.cash.toNumber(), 20000);
  assert.equal(summary.accounting.toNumber(), 15000);
  assert.equal(summary.remaining.toNumber(), 15000);
  assert.equal(shortageSummary(d(100), []).remaining.toNumber(), 0);
  assert.throws(() => shortageSummary(d(-50000), [{kind: "CASH_RECEIVED", amount: d(50001)}]));
});
test("shortage cash requires actual money, a receiving shift and a positive exact decimal", () => {
  assert.equal(validateShortageInput(base).amount.toNumber(), 20000);
  for (const amount of ["0", "-1", "1.005", "1e4", "12345678901"]) assert.throws(() => validateShortageInput({...base, amount}));
  assert.throws(() => validateShortageInput({...base, confirmCashReceived: false}));
  assert.throws(() => validateShortageInput({kind: "CASH_RECEIVED", amount: "20000", reason: "Naqd sanab olindi", confirmCashReceived: true, requestKey: "unique-key-test-001"}));
  assert.throws(() => validateShortageInput({...base, reason: "  "}));
  assert.throws(() => validateShortageInput({...base, kind: "ACCOUNTING_ERROR"}));
  assert.equal(validateShortageInput({kind: "ACCOUNTING_ERROR", amount: "10000", reason: "Reconciliation evidence", requestKey: "unique-key-test-002"}).cash, false);
});
test("shortage recovery adds cash to drawer without adding revenue or sales", () => {
  const transaction = {type: CashTransactionType.INCOME, amount: d(20000)};
  assert.equal(calculateCashBalance(d(100000), [transaction]).toNumber(), 120000);
  assert.equal(calculateShiftPaymentTotals([], [transaction]).salesTotal.toNumber(), 0);
});
