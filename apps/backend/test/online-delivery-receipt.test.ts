import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  ensureOnlineDeliveryAcceptanceReceipt,
  ensureOrderReceipt,
} from "../src/modules/receipts/receipt-writer";

function fixture(source: string, paymentStatus: string, hasCashierPrinter = true, type = "DELIVERY") {
  const amount = new Prisma.Decimal(32_000);
  const receipts: { documentType: string; content: Record<string, unknown> }[] = [];
  const jobs: { printerId: string | null; payload: Record<string, unknown> }[] = [];
  const paid = [{ method: { code: "CASH" }, amount }];
  const order = {
    id: "delivery", branchId: "branch", orderNumber: "1", displayOrderNumber: "1",
    source, type, paymentStatus, total: amount, branch: { name: "Branch" }, receipts,
    payments: paymentStatus === "PAID" ? paid : [],
    items: [{ productName: "Lavash", quantity: new Prisma.Decimal(1), totalPrice: amount }],
  };
  const printers = [
    ...(hasCashierPrinter ? [{ id: "cashier", type: "THERMAL", metadata: { printRoles: ["RECEIPT"] } }] : []),
    { id: "kitchen", type: "THERMAL", metadata: { printRoles: ["KITCHEN"] } },
  ];
  const tx = {
    $executeRaw: async () => 1,
    order: { findUnique: async () => order },
    receipt: {
      findUnique: async () => null,
      create: async ({ data }: { data: (typeof receipts)[number] }) => {
        receipts.push(data);
        return { ...data, id: String(receipts.length), branchId: order.branchId };
      },
    },
    printer: { findMany: async ({ where }: { where: { id?: { in: string[] } } }) =>
      where.id ? printers.filter((printer) => where.id!.in.includes(printer.id)) : printers },
    printJob: {
      createMany: async ({ data }: { data: typeof jobs }) => jobs.push(...data),
      create: async ({ data }: { data: (typeof jobs)[number] }) => jobs.push(data),
    },
  } as never;
  return { order, tx, receipts, jobs, paid };
}

for (const source of ["WEB", "TELEGRAM"]) {
  test(source + " cash-on-delivery queues one unpaid slip then retains an unprinted financial receipt at collection", async () => {
    const { order, tx, receipts, jobs, paid } = fixture(source, "PENDING");
    await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
    await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["ORDER_SLIP"]);
    assert.deepEqual(jobs.map(({ printerId }) => printerId), ["cashier"]);
    assert.match(String(jobs[0]?.payload.statusLabel), /TO'LANMAGAN/);
    assert.deepEqual(jobs[0]?.payload.payments, []);
    order.paymentStatus = "PAID";
    order.payments = paid;
    await ensureOrderReceipt(tx, order.id);
    await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
    assert.equal(jobs.length, 1);
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["ORDER_SLIP", "RECEIPT"]);
    assert.deepEqual(receipts[1]?.content.payments, [{ method: "CASH", amount: "32000.00" }]);
  });

  test(source + " prepaid delivery queues one financial receipt and no unpaid slip", async () => {
    const { order, tx, receipts, jobs } = fixture(source, "PAID");
    await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
    await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["RECEIPT"]);
    assert.deepEqual(jobs.map(({ printerId }) => printerId), ["cashier"]);
    assert.deepEqual(jobs[0]?.payload.payments, [{ method: "CASH", amount: "32000.00" }]);
  });
}

test("online delivery never reroutes a customer slip to a kitchen-only printer", async () => {
  const { order, tx, jobs } = fixture("WEB", "PENDING", false);
  await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
  assert.equal(jobs[0]?.printerId, null);
  assert.equal(jobs[0]?.payload.documentType, "ORDER_SLIP");
});

test("online pickup, POS and non-payable historical statuses are unaffected", async () => {
  for (const { order, tx, receipts } of [
    fixture("WEB", "PENDING", true, "TAKEAWAY"),
    fixture("POS", "PENDING"),
    fixture("TELEGRAM", "REFUNDED"),
  ]) {
    await ensureOnlineDeliveryAcceptanceReceipt(tx, order.id);
    assert.deepEqual(receipts, []);
  }
});
