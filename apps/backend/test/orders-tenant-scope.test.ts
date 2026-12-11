import { ConflictException } from "@nestjs/common";
import { PaymentStatus, Prisma } from "@prisma/client";
import assert from "node:assert/strict";
import test from "node:test";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { PosOrderStatus } from "../src/modules/orders/dto/order-status.dto";
import { ORDER_EVENTS } from "../src/modules/orders/order-events";
import { OrdersService } from "../src/modules/orders/orders.service";

const owner: AuthenticatedUser = {
  id: "owner-a",
  isGlobalScope: true,
  roles: ["SUPER_ADMIN"],
  permissions: ["*"],
};

function createService(prisma: object): OrdersService {
  return new OrdersService(prisma as never, {} as never, {} as never);
}

function activeTenant() {
  return {
    restaurantTenant: {
      findMany: async () => [{ id: "tenant-a" }],
    },
  };
}

test("order listing is always filtered to the resolved restaurant tenant", async () => {
  let where: Record<string, unknown> | undefined;
  const service = createService({
    ...activeTenant(),
    order: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        where = args.where;
        return [];
      },
    },
  });

  await service.listOrders({} as never, owner);

  assert.deepEqual(where?.branch, { tenantId: "tenant-a" });
});

test("foreign tenant order details are hidden as not found", async () => {
  let where: unknown;
  const service = createService({
    ...activeTenant(),
    order: {
      findFirst: async (args: { where: unknown }) => {
        where = args.where;
        return null;
      },
    },
  });

  await assert.rejects(service.getOrder("order-b", owner), /Order not found/);
  await assert.rejects(service.getOrder("order-b", owner, true), /Order not found/);
  assert.deepEqual(where, {
    id: "order-b",
    branch: { tenantId: "tenant-a" },
  });
});

test("bulk deletion does not start for IDs outside the actor tenant", async () => {
  let where: unknown;
  let transactionStarted = false;
  const service = createService({
    ...activeTenant(),
    order: {
      findMany: async (args: { where: unknown }) => {
        where = args.where;
        return [];
      },
    },
    $transaction: async () => {
      transactionStarted = true;
    },
  });

  await assert.rejects(
    service.permanentlyDeleteOrders(["order-b"], owner),
    /Tanlangan buyurtmalarning biri topilmadi/,
  );
  assert.deepEqual(where, {
    id: { in: ["order-b"] },
    branch: { tenantId: "tenant-a" },
  });
  assert.equal(transactionStarted, false);
});

test("a mixed-scope bulk delete is not found and never opens a write transaction", async () => {
  let transactions = 0;
  const branchScoped: AuthenticatedUser = {
    ...owner,
    isGlobalScope: false,
    tenantId: "tenant-a",
    membershipId: "membership-a",
    branchId: "branch-a",
    employeeId: "employee-a",
  };
  let where: unknown;
  const service = createService({
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    order: {
      findMany: async (args: { where: unknown }) => {
        where = args.where;
        return [{ id: "order-a" }];
      },
    },
    $transaction: async () => { transactions += 1; },
  });

  await assert.rejects(
    service.permanentlyDeleteOrders(["order-a", "order-b"], branchScoped),
    /Tanlangan buyurtmalarning biri topilmadi/,
  );
  assert.deepEqual(where, {
    id: { in: ["order-a", "order-b"] },
    branch: { tenantId: "tenant-a" },
    branchId: "branch-a",
  });
  assert.equal(transactions, 0);
});

test("POS replay checks branch tenant scope before reading the idempotency operation", async () => {
  const cashier: AuthenticatedUser = {
    id: "cashier-a",
    employeeId: "employee-a",
    branchId: "branch-a",
    roles: ["CASHIER"],
    permissions: ["POS_USE"],
  };
  let operationReads = 0;
  const transaction = {
    branch: {
      findUnique: async () => ({ tenantId: "tenant-a" }),
      findFirst: async () => null,
    },
    paymentOperation: {
      findUnique: async () => {
        operationReads += 1;
        return { id: "operation-b", orderId: "order-b" };
      },
    },
  };
  const service = createService({
    $transaction: async (callback: (tx: object) => Promise<unknown>) =>
      callback(transaction),
  });

  await assert.rejects(
    service.createPosCheckout({
      idempotencyKey: "foreign-replay-key",
      cashReceived: 25000,
      items: [{ productId: "product-a", quantity: 1 }],
    } as never, cashier),
    /Branch not found/,
  );
  assert.equal(operationReads, 0);
});
test("forced status scopes the order lookup to the actor tenant", async () => {
  let where: unknown;
  let unscopedReads = 0;
  const transaction = {
    $queryRaw: async () => [],
    ...activeTenant(),
    order: {
      findFirst: async (args: { where: unknown }) => {
        where = args.where;
        return null;
      },
      findUnique: async () => {
        unscopedReads += 1;
        return { id: "order-b", branchId: "branch-b" };
      },
    },
  };
  const service = createService({
    $transaction: async (callback: (tx: object) => Promise<unknown>) =>
      callback(transaction),
  });

  await assert.rejects(
    service.updateStatus(
      "order-b",
      { status: "CANCELLED", force: true } as never,
      owner,
    ),
    /Order not found/,
  );
  assert.deepEqual(where, {
    id: "order-b",
    branch: { tenantId: "tenant-a" },
  });
  assert.equal(unscopedReads, 0);
});

test("non-admin kitchen staff cannot force a completed order through status API", async () => {
  let statusUpdates = 0;
  const cashier: AuthenticatedUser = {
    id: "cashier-a",
    tenantId: "tenant-a",
    membershipId: "membership-a",
    employeeId: "employee-a",
    branchId: "branch-a",
    roles: ["CASHIER"],
    permissions: ["ORDER_SEND_KITCHEN"],
  };
  const transaction = {
    restaurantTenant: {
      findFirst: async () => ({ id: "tenant-a" }),
    },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    $queryRaw: async () => [],
    order: {
      findFirst: async () => ({
        id: "order-a",
        branchId: "branch-a",
        status: "COMPLETED",
        orderState: "COMPLETED",
        version: 4,
      }),
      update: async () => {
        statusUpdates += 1;
      },
    },
  };
  const service = createService({
    $transaction: async (callback: (tx: object) => Promise<unknown>) =>
      callback(transaction),
  });

  await assert.rejects(
    service.updateStatus(
      "order-a",
      { status: "SERVED", force: true } as never,
      cashier,
    ),
    /admin ruxsati/i,
  );
  assert.equal(statusUpdates, 0);
});

test("persisted draft and paid order history batches cannot be permanently deleted", async () => {
  let transactionStarted = false;
  let deleted = false;
  const service = createService({
    ...activeTenant(),
    order: {
      findMany: async () => [
        { id: "draft", status: "NEW" },
        { id: "paid", status: "COMPLETED", paymentStatus: "PAID" },
      ],
      deleteMany: async () => { deleted = true; },
    },
    $transaction: async () => { transactionStarted = true; },
  });

  await assert.rejects(service.permanentlyDeleteOrders(["draft", "paid", "paid"], owner), (error: unknown) => {
    assert.ok(error instanceof ConflictException);
    assert.equal(error.getStatus(), 409);
    assert.deepEqual(error.getResponse(), {
      code: "ORDER_HISTORY_PROTECTED",
      message: "Buyurtma tarixi saqlanadi. Holatiga mos bekor qilish yoki pul qaytarish amalidan foydalaning.",
    });
    return true;
  });
  assert.equal(transactionStarted, false);
  assert.equal(deleted, false);
});

test("order operations read only permitted, enabled facts from the selected order and scoped branch", async () => {
  const queries: Record<string, unknown> = {};
  const actor: AuthenticatedUser = {
    id: "operator-a", branchId: "branch-a", tenantId: "tenant-a", membershipId: "member-a",
    roles: ["MANAGER"], permissions: ["ORDER_VIEW", "KITCHEN_VIEW", "COURIER_MANAGE"],
  };
  const order = { id: "order-a", type: "DELIVERY", branchId: "branch-a", servedById: "courier-a" };
  const kitchenTickets = [{ id: "ticket-a", ticketNumber: "KT-14", status: "COOKING" }];
  const courier = { firstName: "Demo", lastName: "Kuryer" };
  const service = createService({
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    order: { findFirst: async ({ where }: { where: unknown }) => { queries.order = where; return order; } },
    tenantFeature: { findMany: async ({ where }: { where: unknown }) => {
      queries.features = where;
      return [{ code: "DELIVERY" }, { code: "KITCHEN_DISPLAY" }];
    } },
    kitchenTicket: { findMany: async ({ where }: { where: unknown }) => { queries.kitchen = where; return kitchenTickets; } },
    employee: { findFirst: async ({ where, select }: { where: unknown; select: unknown }) => {
      queries.courier = where;
      queries.courierFields = select;
      return courier;
    } },
  });

  assert.deepEqual(await service.getOrder("order-a", actor), order);
  assert.deepEqual(Object.keys(queries), ["order"]);
  assert.deepEqual(await service.getOrder("order-a", { ...actor, permissions: ["ORDER_VIEW"] }, true), {
    ...order, operations: {},
  });
  assert.deepEqual(Object.keys(queries), ["order"]);
  assert.deepEqual(await service.getOrder("order-a", actor, true), {
    ...order, operations: { kitchenTickets, courier },
  });
  assert.deepEqual(queries, {
    order: { id: "order-a", branchId: "branch-a", branch: { tenantId: "tenant-a" } },
    features: { tenantId: "tenant-a", code: { in: ["KITCHEN_DISPLAY", "DELIVERY"] }, isEnabled: true },
    kitchen: { orderId: "order-a" },
    courier: { id: "courier-a", branch: { id: "branch-a", tenantId: "tenant-a" } },
    courierFields: { firstName: true, lastName: true },
  });
});

test("order operations do not read a disabled feature and distinguish no tickets from unknown", async () => {
  const order = { id: "order-a", type: "DELIVERY", branchId: "branch-a", servedById: "courier-a" };
  const service = createService({
    ...activeTenant(),
    order: { findFirst: async () => order },
    tenantFeature: { findMany: async () => [{ code: "KITCHEN_DISPLAY" }] },
    kitchenTicket: { findMany: async () => [] },
    employee: { findFirst: async () => assert.fail("Disabled delivery feature must not disclose courier details") },
  });

  assert.deepEqual(await service.getOrder("order-a", owner, true), {
    ...order, operations: { kitchenTickets: [] },
  });
});


test("bulk status forwards admin override and keeps failures per order", async () => {
  const service = createService({});
  const attempts: { orderId: string; force?: boolean }[] = [];
  service.updateStatus = async (orderId, dto, actor) => {
    assert.equal(actor, owner);
    attempts.push({ orderId, ...(dto.force ? { force: dto.force } : {}) });
    if (orderId === "order-protected") throw new ConflictException("Status himoyalangan");
    if (orderId === "order-error") throw new Error("internal DB details");
    return { id: orderId } as Awaited<ReturnType<OrdersService["updateStatus"]>>;
  };

  const result = await service.bulkUpdateStatus({
    orderIds: ["order-a", "order-a", "order-protected", "order-error"],
    status: PosOrderStatus.READY,
    confirm: true,
    force: true,
  }, owner);

  assert.deepEqual(attempts, [
    { orderId: "order-a", force: true },
    { orderId: "order-protected", force: true },
    { orderId: "order-error", force: true },
  ]);
  assert.equal(result.updatedCount, 1);
  assert.deepEqual(result.failed, [
    { id: "order-protected", message: "Status himoyalangan" },
    { id: "order-error", message: "Amal bajarilmadi" },
  ]);
});

test("scoped admin cancel does not require employment and still rejects net collected payments", async () => {
  let writes = 0;
  let reads = 0;
  const transaction = {
    ...activeTenant(),
    $queryRaw: async () => [],
    order: {
      findFirst: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { id: "order-paid", branch: { tenantId: "tenant-a" } });
        return { id: "order-paid", branchId: "branch-a", status: "CONFIRMED", version: 2 };
      },
      update: async () => { writes++; },
    },
    payment: {
      findMany: async () => {
        reads++;
        return [{ amount: new Prisma.Decimal(10000), status: PaymentStatus.PAID, refunds: [] }];
      },
    },
  };
  const service = createService({
    $transaction: async (callback: (tx: object) => Promise<unknown>) => callback(transaction),
  });

  for (const force of [false, true]) {
    await assert.rejects(service.updateStatus(
      "order-paid",
      { status: PosOrderStatus.CANCELLED, force },
      owner,
      { eventType: ORDER_EVENTS.CANCELLED, expectedVersion: 2 },
    ), /qaytarilmagan to'lov/);
  }
  assert.equal(reads, 2);
  assert.equal(writes, 0);
});

test("scoped admin accept cannot reopen a terminal order through the regular action", async () => {
  const transaction = {
    ...activeTenant(),
    $queryRaw: async () => [],
    order: {
      findFirst: async () => ({
        id: "order-done", branchId: "branch-a", status: "COMPLETED", version: 3,
      }),
    },
  };
  const service = createService({
    $transaction: async (callback: (tx: object) => Promise<unknown>) => callback(transaction),
  });

  await assert.rejects(service.updateStatus(
    "order-done",
    { status: PosOrderStatus.CONFIRMED },
    owner,
    { eventType: ORDER_EVENTS.ACCEPTED, expectedVersion: 3 },
  ), /Completed or cancelled orders cannot change status/);
});
