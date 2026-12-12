import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ConflictException } from "@nestjs/common";
import {
  KitchenTicketStatus,
  OrderState,
  OrderStatus,
  OrderType,
  PaymentStatus,
  Prisma,
} from "@prisma/client";
import { validate } from "class-validator";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import {
  CancelKitchenTicketActionDto,
  CompleteKitchenTicketActionDto,
  KitchenTicketActionDto,
} from "../src/modules/kitchen/dto/kitchen-action.dto";
import { KitchenActionService } from "../src/modules/kitchen/kitchen-action.service";
import { KitchenService } from "../src/modules/kitchen/kitchen.service";
import { OrdersService } from "../src/modules/orders/orders.service";

const user: AuthenticatedUser = {
  id: "user-1",
  employeeId: "employee-1",
  branchId: "branch-1",
  roles: ["KITCHEN"],
  permissions: ["KITCHEN_VIEW", "KITCHEN_ACCEPT", "KITCHEN_STATUS_UPDATE"],
};

test("kitchen actions require a ticket version but keep recipient and cancellation text optional", async () => {
  assert.deepEqual(
    (await validate(new KitchenTicketActionDto())).map(
      ({ property }) => property,
    ),
    ["expectedVersion"],
  );
  const completeWithoutRecipient = Object.assign(
    new CompleteKitchenTicketActionDto(),
    { expectedVersion: 1 },
  );
  assert.deepEqual(
    (await validate(completeWithoutRecipient)).map(({ property }) => property),
    [],
  );
  const invalidCancel = Object.assign(new CancelKitchenTicketActionDto(), {
    expectedVersion: 1,
  });
  assert.deepEqual(
    (await validate(invalidCancel)).map(({ property }) => property),
    [],
  );
  const invalidCancelReason = Object.assign(new CancelKitchenTicketActionDto(), {
    expectedVersion: 1,
    reason: "a".repeat(501),
  });
  assert.deepEqual(
    (await validate(invalidCancelReason)).map(({ property }) => property),
    ["reason"],
  );
  const invalidRecipient = Object.assign(new CompleteKitchenTicketActionDto(), {
    expectedVersion: 1,
    recipientName: "a".repeat(121),
  });
  assert.deepEqual(
    (await validate(invalidRecipient)).map(({ property }) => property),
    ["recipientName"],
  );
});

test("kitchen action claims, mutates and completes one idempotency record", async () => {
  const calls: string[] = [];
  const kitchen = {
    applyTicketAction: async (
      ticketId: string,
      action: string,
      _user: AuthenticatedUser,
      _reason: string | undefined,
      context: {
        expectedVersion?: number;
        correlationId?: string;
        idempotencyKey?: string;
        completeIdempotency: (
          tx: unknown,
          ticket: { id: string; status: string; version: number },
        ) => Promise<void>;
      },
    ) => {
      calls.push("action");
      assert.equal(ticketId, "ticket-1");
      assert.equal(action, "accept");
      assert.deepEqual(
        {
          expectedVersion: context.expectedVersion,
          correlationId: context.correlationId,
          idempotencyKey: context.idempotencyKey,
        },
        {
          expectedVersion: 3,
          correlationId: "correlation-1",
          idempotencyKey: "kitchen-key-1",
        },
      );
      const ticket = { id: ticketId, status: "ACCEPTED", version: 4 };
      await context.completeIdempotency({ transaction: true }, ticket);
      return { ticket };
    },
  };
  let completion: Record<string, unknown> | undefined;
  const idempotency = {
    start: async () => {
      calls.push("claim");
      return { kind: "CLAIMED", record: { id: "idem-1" } };
    },
    complete: async (
      _id: string,
      result: Record<string, unknown>,
      db: unknown,
    ) => {
      calls.push("complete");
      completion = result;
      assert.deepEqual(db, { transaction: true });
    },
    fail: async () => calls.push("fail"),
  };
  const service = new KitchenActionService(
    kitchen as never,
    idempotency as never,
  );

  const result = await service.accept(
    "ticket-1",
    { expectedVersion: 3 },
    user,
    { correlationId: "correlation-1", idempotencyKey: "kitchen-key-1" },
  );

  assert.equal(result.version, 4);
  assert.deepEqual(calls, ["claim", "action", "complete"]);
  assert.equal(typeof completion?.requestHash, "string");
  assert.equal(completion?.responseStatus, 200);
  assert.deepEqual(completion?.responseBody, {
    ticketId: "ticket-1",
    status: "ACCEPTED",
    version: 4,
  });
});

test("completed kitchen idempotency record replays without mutation", async () => {
  let mutations = 0;
  const kitchen = {
    getTicket: async () => ({ id: "ticket-1", status: "ACCEPTED", version: 2 }),
    applyTicketAction: async () => {
      mutations += 1;
    },
  };
  const idempotency = {
    start: async () => ({
      kind: "REPLAY",
      record: { resourceId: "ticket-1" },
    }),
  };
  const service = new KitchenActionService(
    kitchen as never,
    idempotency as never,
  );

  const result = await service.accept(
    "ticket-1",
    { expectedVersion: 1 },
    user,
    { correlationId: "correlation-2", idempotencyKey: "kitchen-key-2" },
  );

  assert.equal(result.version, 2);
  assert.equal(mutations, 0);
});

test("kitchen action does not succeed when its transactional idempotency completion fails", async () => {
  const calls: string[] = [];
  let status = "NEW";
  const kitchen = {
    applyTicketAction: async (
      ticketId: string,
      _action: string,
      _user: AuthenticatedUser,
      _reason: string | undefined,
      context: {
        completeIdempotency: (
          tx: unknown,
          ticket: { id: string; status: string; version: number },
        ) => Promise<void>;
      },
    ) => {
      calls.push("action");
      const next = { id: ticketId, status: "ACCEPTED", version: 2 };
      await context.completeIdempotency({ transaction: true }, next);
      status = next.status;
      return { ticket: next };
    },
  };
  const service = new KitchenActionService(
    kitchen as never,
    {
      start: async () => {
        calls.push("claim");
        return { kind: "CLAIMED", record: { id: "idem-2" } };
      },
      complete: async () => {
        calls.push("complete");
        throw new Error("idempotency write failed");
      },
      fail: async () => calls.push("fail"),
    } as never,
  );

  await assert.rejects(
    service.accept(
      "ticket-1",
      { expectedVersion: 1 },
      user,
      { correlationId: "correlation-3", idempotencyKey: "kitchen-key-3" },
    ),
    /idempotency write failed/,
  );
  assert.equal(status, "NEW");
  assert.deepEqual(calls, ["claim", "action", "complete", "fail"]);
});

test("two devices cannot advance one ticket from the same stale version", async () => {
  const state = createConcurrentKitchenState();
  const service = new KitchenService(
    state.prisma as never,
    state.gateway as never,
  );

  const accepted = await service.applyTicketAction(
    "ticket-1",
    "accept",
    user,
    undefined,
    { expectedVersion: 1 },
  );
  assert.equal(accepted.ticket.version, 2);

  await assert.rejects(
    service.applyTicketAction("ticket-1", "mark_ready", user, undefined, {
      expectedVersion: 1,
    }),
    (error: unknown) => {
      assert.ok(error instanceof ConflictException);
      assert.equal(
        (error.getResponse() as { code: string }).code,
        "KITCHEN_VERSION_CONFLICT",
      );
      return true;
    },
  );
  assert.equal(state.ticketEvents.length, 1);
  assert.equal(state.ticket.status, KitchenTicketStatus.COOKING);
});

test("unpaid cash pickup cannot be handed off from kitchen", async () => {
  const state = createConcurrentKitchenState();
  state.order.type = OrderType.TAKEAWAY;
  state.order.customerOrder = {
    paymentMethod: "CASH",
    customer: { telegramChatId: null },
  };
  state.order.status = OrderStatus.READY;
  state.ticket.status = KitchenTicketStatus.READY;
  state.ticket.version = 3;
  const service = new KitchenService(state.prisma as never, state.gateway as never);

  await assert.rejects(
    service.applyTicketAction("ticket-1", "complete", user, undefined, {
      expectedVersion: 3,
    }),
    /kassada to'lovni qabul qiling/,
  );

  assert.equal(state.order.paymentStatus, PaymentStatus.PENDING);
  assert.deepEqual(state.order.payments, []);
  assert.equal(state.order.status, OrderStatus.READY);
});

test("already-paid cash pickup can be handed off without collecting again", async () => {
  const state = createConcurrentKitchenState();
  state.order.type = OrderType.TAKEAWAY;
  state.order.customerOrder = {
    paymentMethod: "CASH",
    customer: { telegramChatId: null },
  };
  state.order.status = OrderStatus.READY;
  state.order.paymentStatus = PaymentStatus.PAID;
  state.order.payments.push({
    amount: new Prisma.Decimal(100),
    status: PaymentStatus.PAID,
    refunds: [],
  });
  state.ticket.status = KitchenTicketStatus.READY;
  state.ticket.version = 3;
  const service = new KitchenService(state.prisma as never, state.gateway as never);

  await service.applyTicketAction("ticket-1", "complete", user, undefined, {
    expectedVersion: 3,
    recipientName: "Ali Valiyev",
  });

  assert.equal(state.cashWrites.length, 0);
  assert.equal(state.order.paymentStatus, PaymentStatus.PAID);
  assert.equal(
    (state.ticketEvents[0]?.payload as { recipientName?: string })?.recipientName,
    "Ali Valiyev",
  );
});

test("pickup with an item refund uses net paid amount after cancellation", async () => {
  const state = createConcurrentKitchenState();
  state.order.type = OrderType.TAKEAWAY;
  state.order.customerOrder = {
    paymentMethod: "CASH",
    customer: { telegramChatId: null },
  };
  state.order.status = OrderStatus.READY;
  state.order.total = new Prisma.Decimal(70);
  state.order.paymentStatus = PaymentStatus.PAID;
  state.order.payments.push({
    amount: new Prisma.Decimal(100),
    status: PaymentStatus.PARTIALLY_REFUNDED,
    refunds: [{ amount: new Prisma.Decimal(30) }],
  });
  state.ticket.status = KitchenTicketStatus.READY;
  state.ticket.version = 3;
  const service = new KitchenService(state.prisma as never, state.gateway as never);

  await service.applyTicketAction("ticket-1", "complete", user, undefined, {
    expectedVersion: 3,
    recipientName: "Ali Valiyev",
  });

  assert.equal(state.order.status, OrderStatus.COMPLETED);
  assert.equal(state.cashWrites.length, 0);
});

test("pickup with a partial refund still blocks when net paid is below total", async () => {
  const state = createConcurrentKitchenState();
  state.order.type = OrderType.TAKEAWAY;
  state.order.customerOrder = {
    paymentMethod: "CASH",
    customer: { telegramChatId: null },
  };
  state.order.status = OrderStatus.READY;
  state.order.total = new Prisma.Decimal(70);
  state.order.payments.push({
    amount: new Prisma.Decimal(70),
    status: PaymentStatus.PARTIALLY_REFUNDED,
    refunds: [{ amount: new Prisma.Decimal(10) }],
  });
  state.ticket.status = KitchenTicketStatus.READY;
  state.ticket.version = 3;
  const service = new KitchenService(state.prisma as never, state.gateway as never);

  await assert.rejects(
    service.applyTicketAction("ticket-1", "complete", user, undefined, {
      expectedVersion: 3,
    }),
    /kassada to'lovni qabul qiling/,
  );
  assert.equal(state.order.status, OrderStatus.READY);
});

test("combined cashier and kitchen role still cannot record payment at handoff", async () => {
  const state = createConcurrentKitchenState();
  state.order.type = OrderType.TAKEAWAY;
  state.order.customerOrder = {
    paymentMethod: "CASH",
    customer: { telegramChatId: null },
  };
  state.order.status = OrderStatus.READY;
  state.ticket.status = KitchenTicketStatus.READY;
  state.ticket.version = 3;
  const cashier = {
    ...user,
    roles: ["KITCHEN", "CASHIER"],
    permissions: [...user.permissions, "PAYMENT_CREATE", "CASH_TRANSACTION_CREATE"],
  };
  const service = new KitchenService(state.prisma as never, state.gateway as never);

  await assert.rejects(
    service.applyTicketAction("ticket-1", "complete", cashier, undefined, {
      expectedVersion: 3,
    }),
    /kassada to'lovni qabul qiling/,
  );
  assert.equal(state.order.status, OrderStatus.READY);
  assert.equal(state.cashWrites.length, 0);
  assert.equal(state.order.paymentStatus, PaymentStatus.PENDING);
});

test("kitchen status and customer Telegram outbox commit atomically", async () => {
  const state = createConcurrentKitchenState("telegram-chat-1");
  const service = new KitchenService(state.prisma as never, state.gateway as never);

  const result = await service.applyTicketAction(
    "ticket-1",
    "accept",
    user,
    undefined,
    { expectedVersion: 1 },
  );

  assert.ok(result.order);
  assert.equal(result.order.status, OrderStatus.PREPARING);
  assert.deepEqual(state.notificationJobs, [
    {
      tenantId: "tenant-a",
      dedupeKey: "customer_status:order-1:2",
      kind: "customer_status",
      orderId: "order-1",
      payload: { status: OrderStatus.PREPARING },
    },
    {
      tenantId: "tenant-a",
      dedupeKey: "staff_status_refresh:kitchen:order-1:2",
      kind: "staff_status_refresh",
      orderId: "order-1",
      payload: {
        status: OrderStatus.PREPARING,
        ticketStatus: KitchenTicketStatus.COOKING,
      },
    },
  ]);
  assert.deepEqual(state.notificationJobTransactionStates, [true, true]);
});

test("duplicate accept from two devices creates only one ticket event", async () => {
  const state = createConcurrentKitchenState();
  const service = new KitchenService(
    state.prisma as never,
    state.gateway as never,
  );

  const completionVersions: number[] = [];
  const [first, second] = await Promise.all([
    service.applyTicketAction("ticket-1", "accept", user, undefined, {
      expectedVersion: 1,
      completeIdempotency: async (_tx, completedTicket) => {
        assert.equal(state.isTransactionOpen(), true);
        completionVersions.push(completedTicket.version);
      },
    }),
    service.applyTicketAction("ticket-1", "accept", user, undefined, {
      expectedVersion: 1,
      completeIdempotency: async (_tx, completedTicket) => {
        assert.equal(state.isTransactionOpen(), true);
        completionVersions.push(completedTicket.version);
      },
    }),
  ]);

  assert.equal(first.ticket.status, KitchenTicketStatus.COOKING);
  assert.equal(second.ticket.status, KitchenTicketStatus.COOKING);
  assert.equal(state.ticketEvents.length, 1);
  assert.deepEqual(completionVersions, [2, 2]);
});

test("cancel and ready racing from two devices produce one terminal decision", async () => {
  const state = createConcurrentKitchenState();
  state.order.status = OrderStatus.PREPARING;
  state.order.orderState = OrderState.ACCEPTED;
  state.order.version = 3;
  state.ticket.status = KitchenTicketStatus.COOKING;
  state.ticket.version = 3;
  const service = new KitchenService(
    state.prisma as never,
    state.gateway as never,
  );

  const results = await Promise.allSettled([
    service.applyTicketAction("ticket-1", "mark_ready", user, undefined, {
      expectedVersion: 3,
    }),
    service.applyTicketAction("ticket-1", "cancel", user, "Mahsulot qolmagan", {
      expectedVersion: 3,
    }),
  ]);

  assert.equal(
    results.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  assert.equal(results.filter(({ status }) => status === "rejected").length, 1);
  assert.equal(state.ticketEvents.length, 1);
  const finalTicketStatus = state.ticket.status as KitchenTicketStatus;
  assert.ok(
    finalTicketStatus === KitchenTicketStatus.READY ||
      finalTicketStatus === KitchenTicketStatus.CANCELLED,
  );
});

test("item cancellation updates the snapshot and appends a versioned event", async () => {
  const writes: string[] = [];
  let eventData: Record<string, unknown> | undefined;
  const tx = {
    kitchenTicketItem: {
      findMany: async () => [
        {
          id: "snapshot-1",
          ticketId: "ticket-1",
          ticket: { status: KitchenTicketStatus.COOKING },
        },
      ],
      updateMany: async () => {
        writes.push("snapshot");
        return { count: 1 };
      },
    },
    kitchenTicket: {
      update: async () => {
        writes.push("version");
        return { version: 4 };
      },
    },
    kitchenTicketEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push("event");
        eventData = data;
      },
    },
  };
  const service = new KitchenService({} as never, {} as never);

  await service.recordItemCancellation(tx as never, {
    orderItemId: "item-1",
    actorId: "user-1",
    reason: "Mahsulot qolmagan",
    reasonCode: "OUT_OF_STOCK",
    correlationId: "correlation-3",
    idempotencyKey: "item-key-1",
  });

  assert.deepEqual(writes, ["snapshot", "version", "event"]);
  assert.equal(eventData?.eventType, "KitchenItemCancelled");
  assert.equal(eventData?.orderItemId, "item-1");
  assert.deepEqual(eventData?.payload, { reasonCode: "OUT_OF_STOCK" });
});

test("legacy item PATCH cannot bypass the versioned cancellation action", async () => {
  const orders = new OrdersService({} as never, {} as never, {} as never);
  await assert.rejects(
    orders.updateItem(
      "order-1",
      "item-1",
      { status: "CANCELLED", cancellationReason: "Out of stock" },
      user,
    ),
    /maxsus action endpointidan/,
  );
});

test("hardening migration is additive and snapshots station routing", () => {
  const migration = readFileSync(
    "prisma/migrations/20260914150000_kitchen_action_hardening/migration.sql",
    "utf8",
  );
  assert.doesNotMatch(migration, /^\s*(?:DROP|TRUNCATE|DELETE)\b/im);
  assert.match(migration, /"stationRouting"/);
  assert.match(migration, /"idempotencyKey"/);
  assert.match(migration, /kitchen_ticket_events_orderItemId_createdAt_idx/);
});

function createConcurrentKitchenState(customerTelegramChatId: string | null = null) {
  const order = {
    id: "order-1",
    branchId: "branch-1",
    type: OrderType.DINE_IN as OrderType,
    status: OrderStatus.NEW as OrderStatus,
    orderState: OrderState.PLACED as OrderState,
    version: 1,
    acceptedAt: null as Date | null,
    acceptedById: null as string | null,
    cancelledAt: null as Date | null,
    cancellationReason: null as string | null,
    paymentStatus: PaymentStatus.PENDING as PaymentStatus,
    total: new Prisma.Decimal(100),
    payments: [] as {
      amount: Prisma.Decimal;
      status: PaymentStatus;
      refunds: { amount: Prisma.Decimal }[];
    }[],
    customerOrder: customerTelegramChatId
      ? {
          paymentMethod: null as string | null,
          customer: { telegramChatId: customerTelegramChatId as string | null },
        }
      : null,
  };
  const ticket = {
    id: "ticket-1",
    orderId: order.id,
    status: KitchenTicketStatus.NEW as KitchenTicketStatus,
    version: 1,
    acceptedAt: null as Date | null,
    completedAt: null as Date | null,
  };
  const ticketEvents: Record<string, unknown>[] = [];
  const cashWrites: Record<string, unknown>[] = [];
  const notificationJobs: Record<string, unknown>[] = [];
  const notificationJobTransactionStates: boolean[] = [];
  let transactionOpen = false;
  let realtimeRevision = 0n;
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      if (strings.join("").includes("realtime_revision")) {
        realtimeRevision += 1n;
        return [{ branchRevision: realtimeRevision }];
      }
      return [];
    },
    order: {
      findFirst: async () => ({ ...order, kitchenTickets: [{ ...ticket }] }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        if (data.status) order.status = data.status as OrderStatus;
        if (data.orderState) order.orderState = data.orderState as OrderState;
        if (data.paymentStatus) order.paymentStatus = data.paymentStatus as PaymentStatus;
        if (data.version) order.version += 1;
        if (data.acceptedAt) order.acceptedAt = data.acceptedAt as Date;
        return { ...order };
      },
    },
    orderStatusHistory: { create: async () => undefined },
    shift: {
      findFirst: async () => ({ id: "shift-1" }),
      updateMany: async () => ({ count: 1 }),
    },
    paymentMethod: { findFirst: async () => ({ id: "cash-method", code: "CASH" }) },
    payment: { create: async () => ({ id: "payment-1" }) },
    revenueRecord: { create: async () => undefined },
    cashTransaction: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        cashWrites.push(data);
      },
    },
    orderEvent: {
      create: async () => ({
        id: `event-${order.version}`,
        createdAt: new Date(),
      }),
    },
    outboxEvent: { create: async () => undefined },
    notificationOutbox: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        notificationJobs.push(data);
        notificationJobTransactionStates.push(transactionOpen);
        return data;
      },
    },
    kitchenTicket: {
      update: async ({ data }: { data: Record<string, unknown> }) => {
        ticket.status = data.status as KitchenTicketStatus;
        ticket.version += 1;
        if (data.acceptedAt) ticket.acceptedAt = data.acceptedAt as Date;
        return { ...ticket };
      },
      findUnique: async () => ({
        ...ticket,
        order: { ...order },
        items: [],
        events: ticketEvents,
      }),
    },
    kitchenTicketEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        ticketEvents.push(data);
      },
    },
  };
  let tail = Promise.resolve();
  const prisma = {
    branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
    kitchenTicket: {
      findFirst: async () => ({ orderId: order.id }),
      findUnique: async () => ({ orderId: order.id }),
    },
    $transaction: <T>(callback: (client: typeof tx) => Promise<T>) => {
      const result = tail.then(async () => {
        transactionOpen = true;
        try {
          return await callback(tx);
        } finally {
          transactionOpen = false;
        }
      });
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  const gateway = { emitOrderStatusChanged: () => undefined };
  return {
    prisma,
    gateway,
    order,
    ticket,
    ticketEvents,
    cashWrites,
    notificationJobs,
    notificationJobTransactionStates,
    isTransactionOpen: () => transactionOpen,
  };
}

test("delivery handoff closes the ticket but preserves customer READY until courier departure", async () => {
  const state = createConcurrentKitchenState("telegram-chat-1");
  state.order.type = OrderType.DELIVERY;
  state.order.status = OrderStatus.READY;
  state.ticket.status = KitchenTicketStatus.READY;
  const service = new KitchenService(state.prisma as never, state.gateway as never);
  const result = await service.applyTicketAction("ticket-1", "complete", user, undefined, { expectedVersion: 1 });
  assert.equal(result.order?.status, OrderStatus.READY);
  assert.equal(result.ticket.status, KitchenTicketStatus.COMPLETED);
  assert.equal(state.notificationJobs.filter((job) => job.kind === "customer_status").length, 0);
});

test("unpaid dine-in handoff serves food without closing the payable order", async () => {
  const state = createConcurrentKitchenState();
  state.order.type = OrderType.DINE_IN;
  state.order.status = OrderStatus.READY;
  state.order.paymentStatus = PaymentStatus.PENDING;
  state.ticket.status = KitchenTicketStatus.READY;
  const service = new KitchenService(state.prisma as never, state.gateway as never);
  const result = await service.applyTicketAction("ticket-1", "complete", user, undefined, { expectedVersion: 1 });
  assert.equal(result.order?.status, OrderStatus.SERVED);
  assert.equal(result.ticket.status, KitchenTicketStatus.COMPLETED);
});

test("legacy accepted kitchen tickets can go straight to READY", async () => {
  const state = createConcurrentKitchenState();
  state.order.status = OrderStatus.CONFIRMED;
  state.ticket.status = KitchenTicketStatus.ACCEPTED;
  const service = new KitchenService(state.prisma as never, state.gateway as never);
  const result = await service.applyTicketAction("ticket-1", "mark_ready", user, undefined, { expectedVersion: 1 });
  assert.equal(result.order?.status, OrderStatus.READY);
  assert.equal(result.ticket.status, KitchenTicketStatus.READY);
});
