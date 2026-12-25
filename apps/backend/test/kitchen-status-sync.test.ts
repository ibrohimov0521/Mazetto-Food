import assert from "node:assert/strict";
import test from "node:test";
import { KitchenTicketStatus, OrderStatus, OrderType } from "@prisma/client";
import {
  kitchenStatusForOrder,
  orderStatusAfterKitchenHandoff,
} from "../src/modules/kitchen/kitchen-status-sync";

test("kitchen tickets follow the canonical order status mapping", () => {
  const cases: Array<[OrderStatus, KitchenTicketStatus | null]> = [
    [OrderStatus.NEW, null],
    [OrderStatus.CONFIRMED, KitchenTicketStatus.ACCEPTED],
    [OrderStatus.PREPARING, KitchenTicketStatus.COOKING],
    [OrderStatus.READY, KitchenTicketStatus.READY],
    [OrderStatus.SERVED, KitchenTicketStatus.COMPLETED],
    [OrderStatus.COMPLETED, KitchenTicketStatus.COMPLETED],
    [OrderStatus.CANCELLED, KitchenTicketStatus.CANCELLED],
  ];

  for (const [orderStatus, expectedTicketStatus] of cases) {
    assert.equal(kitchenStatusForOrder(orderStatus), expectedTicketStatus);
  }
});

test("every terminal order status maps to a terminal kitchen ticket status", () => {
  const terminalStatuses = [
    OrderStatus.SERVED,
    OrderStatus.COMPLETED,
    OrderStatus.CANCELLED,
  ];
  const terminalTicketStatuses: KitchenTicketStatus[] = [
    KitchenTicketStatus.COMPLETED,
    KitchenTicketStatus.CANCELLED,
  ];

  for (const orderStatus of terminalStatuses) {
    const ticketStatus = kitchenStatusForOrder(orderStatus);

    assert.ok(ticketStatus);
    assert.ok(terminalTicketStatuses.includes(ticketStatus));
  }
});

test("kitchen handoff closes pickup and dine-in while delivery remains ready", () => {
  assert.equal(
    orderStatusAfterKitchenHandoff(OrderType.TAKEAWAY),
    OrderStatus.COMPLETED,
  );
  assert.equal(
    orderStatusAfterKitchenHandoff(OrderType.DELIVERY),
    OrderStatus.READY,
  );
  assert.equal(
    orderStatusAfterKitchenHandoff(OrderType.DINE_IN),
    OrderStatus.COMPLETED,
  );
});

test("admin reopening clears completed time and increments kitchen version without resurrecting cancelled items", async () => {
  const { syncKitchenTickets } = await import("../src/modules/kitchen/kitchen-status-sync");
  const calls: unknown[] = [];
  const tx = {
    kitchenTicket: {
      findMany: async (query: unknown) => { calls.push(query); return [{ id: "ticket", status: KitchenTicketStatus.COMPLETED, version: 4, acceptedAt: new Date(0) }]; },
      update: async (query: unknown) => { calls.push(query); return { version: 5 }; },
    },
    kitchenTicketEvent: { create: async (query: unknown) => { calls.push(query); } },
  } as unknown as import("@prisma/client").Prisma.TransactionClient;
  await syncKitchenTickets(tx, "order", OrderStatus.PREPARING, { actorId: "admin", reason: "Xato tuzatish" });
  const [selection, update, event] = calls as [
    { where: { status: { not: string }; items: { some: { orderItem: { status: string } } } } },
    { data: { status: string; completedAt: Date | null; version: { increment: number } } },
    { data: { previousStatus: string; version: number } },
  ];
  assert.equal(selection.where.status.not, "CANCELLED");
  assert.equal(selection.where.items.some.orderItem.status, "ACTIVE");
  assert.equal(update.data.status, "COOKING");
  assert.equal(update.data.completedAt, null);
  assert.deepEqual(update.data.version, { increment: 1 });
  assert.equal(event.data.previousStatus, "COMPLETED");
  assert.equal(event.data.version, 5);
});
