import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  ensureOrderReceipt,
  ensureKitchenReceipt,
  ensureUnpaidPosOrderSlip,
} from "../src/modules/receipts/receipt-writer";

for (const type of ["DINE_IN", "DELIVERY"]) test(type + ": prints unpaid customer slip and kitchen food before recording payment without a second auto-print", async () => {
  const decimal = new Prisma.Decimal(25000);
  const receipts: { documentType: string; content: Record<string, unknown> }[] = [];
  const jobs: { printerId: string; payload: Record<string, unknown> }[] = [];
  const order = {
    id: "delivery", branchId: "branch", orderNumber: "1", displayOrderNumber: "1",
    source: "POS", type, paymentStatus: "PENDING", total: decimal,
    branch: { name: "Branch" }, receipts, payments: [],
    items: [
      { productName: "Lavash", quantity: new Prisma.Decimal(1), totalPrice: decimal, product: { printerRouting: "KITCHEN" } },
      { productName: "Cola", quantity: new Prisma.Decimal(1), totalPrice: decimal, product: { printerRouting: "RECEIPT" } },
    ],
  };
  const printers = [
    { id: "cashier", type: "THERMAL", metadata: { printRoles: ["RECEIPT"] } },
    { id: "kitchen", type: "THERMAL", metadata: { printRoles: ["KITCHEN"] } },
  ];
  const tx = {
    $executeRaw: async () => 1,
    order: { findUnique: async () => order },
    receipt: {
      findUnique: async () => null,
      create: async ({data}: {data: (typeof receipts)[number]}) => {
        receipts.push(data);
        return { ...data, id: String(receipts.length), branchId: "branch" };
      },
    },
    printer: { findMany: async ({where}: {where: {id?: {in: string[]}}}) =>
      where.id ? printers.filter((printer) => where.id!.in.includes(printer.id)) : printers },
    printJob: { createMany: async ({data}: {data: typeof jobs}) => jobs.push(...data) },
  } as never;
  await ensureUnpaidPosOrderSlip(tx, order.id);
  await ensureKitchenReceipt(tx, order.id);
  await ensureUnpaidPosOrderSlip(tx, order.id);
  await ensureKitchenReceipt(tx, order.id);

  assert.deepEqual(receipts.map((receipt) => receipt.documentType), ["ORDER_SLIP", "KITCHEN"]);
  assert.deepEqual(jobs.map((job) => job.printerId), ["cashier", "kitchen"]);
  assert.match(String(jobs[0]?.payload.statusLabel), /TO'LANMAGAN/);
  assert.deepEqual(jobs[0]?.payload.payments, []);
  assert.deepEqual((jobs[0]?.payload.items as {name: string}[]).map((item) => item.name), ["Lavash", "Cola"]);
  assert.deepEqual((jobs[1]?.payload.items as {name: string}[]).map((item) => item.name), ["Lavash"]);

  order.paymentStatus = "PAID";
  Object.assign(order, { payments: [{ method: { code: "CASH" }, amount: decimal }] });
  await ensureOrderReceipt(tx, order.id);
  assert.deepEqual(receipts.map((receipt) => receipt.documentType), ["ORDER_SLIP", "KITCHEN", "RECEIPT"]);
  assert.equal(jobs.length, 2);
  assert.deepEqual(receipts[2]?.content.payments, [{method: "CASH", amount: "25000.00"}]);
});
