import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { OrdersService } from "../src/modules/orders/orders.service";
import {
  ensureCustomerAcceptanceReceipt,
  ensureOrderReceipt,
} from "../src/modules/receipts/receipt-writer";

function fixture(source: string, paymentStatus: string, hasCashierPrinter = true, type = "DELIVERY", tableId: string | null = null) {
  const amount = new Prisma.Decimal(32_000);
  const receipts: { documentType: string; content: Record<string, unknown> }[] = [];
  const jobs: { printerId: string | null; payload: Record<string, unknown> }[] = [];
  const paid = [{ method: { code: "CASH" }, amount }];
  const order = {
    id: "delivery", branchId: "branch", orderNumber: "1", displayOrderNumber: "1",
    source, type, tableId, paymentStatus, total: amount, branch: { name: "Branch" }, receipts,
    status: "NEW", orderState: "PLACED",
    payments: paymentStatus === "PAID" ? paid : [],
    items: [
      { productName: "Lavash", quantity: new Prisma.Decimal(1), totalPrice: new Prisma.Decimal(27_000), product: { category: { code: "LAVASH" } } },
      { productName: "Coca Cola", quantity: new Prisma.Decimal(1), totalPrice: new Prisma.Decimal(5_000), product: { category: { code: "DRINKS" } } },
    ],
  };
  const printers = [
    ...(hasCashierPrinter ? [{ id: "cashier", type: "THERMAL", metadata: { printRoles: ["RECEIPT"] } }] : []),
    { id: "kitchen", type: "THERMAL", metadata: { printRoles: ["KITCHEN"] } },
  ];
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async () => [{ branchRevision: 1n }],
    orderItem: { findMany: async () => [] },
    order: {
      findUnique: async () => ({ ...order }),
      update: async ({ data }: { data: { status: string } }) => {
        order.status = data.status;
        return { version: 2, orderState: "ACCEPTED" };
      },
    },
    orderStatusHistory: { create: async () => {} },
    orderEvent: { create: async () => ({ id: "event-1", createdAt: new Date() }) },
    outboxEvent: { create: async () => {} },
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

for (const source of ["WEB", "TELEGRAM"]) for (const type of ["DELIVERY", "TAKEAWAY"]) {
  test(source + " " + type + " queues one unpaid slip then retains an unprinted financial receipt at collection", async () => {
    const { order, tx, receipts, jobs, paid } = fixture(source, "PENDING", true, type);
    await ensureCustomerAcceptanceReceipt(tx, order.id);
    await ensureCustomerAcceptanceReceipt(tx, order.id);
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["ORDER_SLIP"]);
    assert.deepEqual(jobs.map(({ printerId }) => printerId), ["cashier"]);
    assert.match(String(jobs[0]?.payload.statusLabel), /TO'LANMAGAN/);
    assert.deepEqual(jobs[0]?.payload.payments, []);
    order.paymentStatus = "PAID";
    order.payments = paid;
    await ensureOrderReceipt(tx, order.id);
    await ensureCustomerAcceptanceReceipt(tx, order.id);
    assert.equal(jobs.length, 1);
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["ORDER_SLIP", "RECEIPT"]);
    assert.deepEqual(receipts[1]?.content.payments, [{ method: "CASH", amount: "32000.00" }]);
  });

  test(source + " prepaid " + type + " queues one financial receipt and no unpaid slip", async () => {
    const { order, tx, receipts, jobs } = fixture(source, "PAID", true, type);
    await ensureCustomerAcceptanceReceipt(tx, order.id);
    await ensureCustomerAcceptanceReceipt(tx, order.id);
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["RECEIPT"]);
    assert.deepEqual(jobs.map(({ printerId }) => printerId), ["cashier"]);
    assert.deepEqual(jobs[0]?.payload.payments, [{ method: "CASH", amount: "32000.00" }]);
  });
}

for (const type of ["DELIVERY", "TAKEAWAY"]) test(type + " never reroutes a customer slip to a kitchen-only printer", async () => {
  const { order, tx, jobs } = fixture("WEB", "PENDING", false, type);
  await ensureCustomerAcceptanceReceipt(tx, order.id);
  assert.equal(jobs[0]?.printerId, null);
  assert.equal(jobs[0]?.payload.documentType, "ORDER_SLIP");
});

test("unsupported online dine-in, POS and non-payable historical statuses are unaffected", async () => {
  for (const { order, tx, receipts } of [
    fixture("WEB", "PENDING", true, "DINE_IN"),
    fixture("POS", "PENDING"),
    fixture("TELEGRAM", "REFUNDED"),
  ]) {
    await ensureCustomerAcceptanceReceipt(tx, order.id);
    assert.deepEqual(receipts, []);
  }
});

for (const [source, type, tableId] of [
  ["WEB", "TAKEAWAY", null],
  ["TELEGRAM", "TAKEAWAY", null],
  ["POS", "DINE_IN", "table-1"],
] as const) {
  test(source + " first acceptance writes one customer document and one filtered kitchen document", async () => {
    const { order, tx, receipts, jobs } = fixture(source, "PENDING", true, type, tableId);
    const kitchen = { createTicketForOrder: async () => ({ id: "kitchen-ticket" }) };
    const service = new OrdersService({} as never, {} as never, kitchen as never);
    await service.confirmOrderForPreparation(tx, { orderId: order.id });
    await service.confirmOrderForPreparation(tx, { orderId: order.id });
    assert.deepEqual(receipts.map(({ documentType }) => documentType), ["ORDER_SLIP", "KITCHEN"]);
    assert.deepEqual(jobs.map(({ printerId }) => printerId), ["cashier", "kitchen"]);
    assert.deepEqual(
      (jobs[0]?.payload.items as { name: string }[]).map(({ name }) => name),
      ["Lavash", "Coca Cola"],
    );
    assert.deepEqual(
      (jobs[1]?.payload.items as { name: string }[]).map(({ name }) => name),
      ["Lavash"],
    );
  });
}
