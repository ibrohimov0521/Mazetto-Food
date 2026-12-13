import { CashTransactionType, PaymentStatus, Prisma, RevenueRecordSource } from "@prisma/client";

export const SHIFT_SALE_PAYMENT_STATUSES = [
  PaymentStatus.PAID,
  PaymentStatus.SUCCESS,
  PaymentStatus.REFUNDED,
  PaymentStatus.PARTIALLY_REFUNDED,
];

export const CARD_SHIFT_CODES = ["CARD", "TERMINAL", "UZCARD", "HUMO"];
export const KNOWN_SHIFT_CODES = ["CASH", ...CARD_SHIFT_CODES, "CLICK", "PAYME", "FAMILIAR"];
export const SHIFT_PAYMENT_SORT_ORDER = ["CASH", "CARD", "CLICK", "PAYME", "FAMILIAR", "OTHER"];

type ShiftPayment = {
  id?: string;
  amount: Prisma.Decimal;
  method: { code: string };
};
type ShiftCashItem = {
  amount: Prisma.Decimal;
  paymentId?: string | null;
  type: CashTransactionType;
};
type ShiftScope = { id: string; branchId: string };

export function shiftSaleRevenue(shift: ShiftScope) {
  return { shiftId: shift.id, branchId: shift.branchId, source: RevenueRecordSource.ORDER };
}

export function readShiftSalePayments(tx: Prisma.TransactionClient, shift: ShiftScope) {
  return tx.payment.findMany({
    where: {
      status: { in: SHIFT_SALE_PAYMENT_STATUSES },
      revenueRecords: { some: shiftSaleRevenue(shift) },
      order: { branchId: shift.branchId },
    },
    select: { id: true, amount: true, method: { select: { code: true } } },
  });
}

export async function readLiveShiftPaymentTotals(tx: Prisma.TransactionClient, shift: ShiftScope) {
  const payments = await readShiftSalePayments(tx, shift);
  const cashSales = await tx.cashTransaction.findMany({
    where: { shiftId: shift.id, branchId: shift.branchId, type: CashTransactionType.SALE },
    select: { amount: true, paymentId: true, type: true },
  });
  return calculateShiftPaymentTotals(payments, cashSales);
}

export function calculateShiftPaymentTotals(payments: ShiftPayment[], cashTransactions: ShiftCashItem[]) {
  const cashSaleTransactions = cashTransactions.filter(
    (transaction) => transaction.type === CashTransactionType.SALE,
  );
  const paymentIds = new Set(
    payments.flatMap((payment) => (payment.id ? [payment.id] : [])),
  );
  const cashSalePaymentIds = new Set(
    cashSaleTransactions.flatMap((transaction) =>
      transaction.paymentId ? [transaction.paymentId] : [],
    ),
  );
  const legacySalesTotal = cashSaleTransactions.reduce(
    (total, transaction) =>
      transaction.paymentId && paymentIds.has(transaction.paymentId)
        ? total
        : total.add(transaction.amount),
    new Prisma.Decimal(0),
  );
  const salesTotal = payments
    .reduce(
      (total, payment) => total.add(payment.amount),
      new Prisma.Decimal(0),
    )
    .add(legacySalesTotal);
  const cashSaleTotal = cashSaleTransactions.reduce(
    (total, transaction) => total.add(transaction.amount),
    new Prisma.Decimal(0),
  );
  const cashPaymentFallbackTotal = payments.reduce(
    (total, payment) =>
      payment.method.code === "CASH" &&
      (!payment.id || !cashSalePaymentIds.has(payment.id))
        ? total.add(payment.amount)
        : total,
    new Prisma.Decimal(0),
  );
  const cashTotal = cashSaleTotal.add(cashPaymentFallbackTotal);
  const terminalTotal = sumPaymentsByCodes(payments, CARD_SHIFT_CODES);
  const clickTotal = sumPaymentsByCodes(payments, ["CLICK"]);
  const paymeTotal = sumPaymentsByCodes(payments, ["PAYME"]);
  const familiarTotal = sumPaymentsByCodes(payments, ["FAMILIAR"]);
  const otherPaymentTotal = payments.reduce(
    (total, payment) =>
      KNOWN_SHIFT_CODES.includes(payment.method.code) ? total : total.add(payment.amount),
    new Prisma.Decimal(0),
  );
  return { salesTotal, cashTotal, terminalTotal, clickTotal, paymeTotal, familiarTotal, otherPaymentTotal };
}

function sumPaymentsByCodes(payments: ShiftPayment[], codes: string[]) {
  return payments.reduce(
    (total, payment) =>
      codes.includes(payment.method.code) ? total.add(payment.amount) : total,
    new Prisma.Decimal(0),
  );
}

export function shiftOrderPaymentFilter(shift: ShiftScope, method: string): Prisma.OrderWhereInput | null {
  if (!SHIFT_PAYMENT_SORT_ORDER.includes(method)) return null;
  const paid: Prisma.OrderWhereInput = {
    payments: {
      some: {
        status: { in: SHIFT_SALE_PAYMENT_STATUSES },
        revenueRecords: { some: shiftSaleRevenue(shift) },
        method: {
          code: method === "OTHER" ? { notIn: KNOWN_SHIFT_CODES }
            : method === "CARD" ? { in: CARD_SHIFT_CODES } : method,
        },
      },
    },
  };
  if (method !== "CASH") return paid;
  return {
    OR: [
      paid,
      { cashTransactions: { some: { shiftId: shift.id, branchId: shift.branchId, type: CashTransactionType.SALE } } },
    ],
  };
}
