import assert from "node:assert/strict";
import test from "node:test";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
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

test("bulk deletion rechecks tenant scope inside the transaction", async () => {
  let transactionWhere: unknown;
  let dependentReads = 0;
  const transaction = {
    order: {
      findMany: async (args: { where: unknown }) => {
        transactionWhere = args.where;
        return [];
      },
    },
    payment: {
      findMany: async () => {
        dependentReads += 1;
        return [];
      },
    },
  };
  const service = createService({
    ...activeTenant(),
    order: {
      findMany: async () => [
        { id: "order-a", branchId: "branch-a", orderNumber: "A-1" },
      ],
    },
    $transaction: async (callback: (tx: object) => Promise<unknown>) =>
      callback(transaction),
  });

  await assert.rejects(
    service.permanentlyDeleteOrders(["order-a"], owner),
    /Tanlangan buyurtmalarning biri topilmadi/,
  );
  assert.deepEqual(transactionWhere, {
    id: { in: ["order-a"] },
    branch: { tenantId: "tenant-a" },
  });
  assert.equal(dependentReads, 0);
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

test("bulk-delete audit uses the resolved tenant for a legacy global owner", async () => {
  const audits: Record<string, unknown>[] = [];
  const transaction = {
    order: {
      findMany: async () => [{ id: "order-a" }],
      deleteMany: async () => ({ count: 1 }),
    },
    payment: { findMany: async () => [] },
    orderEvent: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    outboxEvent: { deleteMany: async () => ({ count: 0 }) },
    revenueRecord: { updateMany: async () => ({ count: 0 }) },
    cashTransferAllocation: { updateMany: async () => ({ count: 0 }) },
    cashTransaction: { updateMany: async () => ({ count: 0 }) },
    paymentOperation: { deleteMany: async () => ({ count: 0 }) },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        audits.push(data);
        return {};
      },
    },
  };
  const service = createService({
    ...activeTenant(),
    order: {
      findMany: async () => [
        { id: "order-a", branchId: "branch-a", orderNumber: "A-1" },
      ],
    },
    $transaction: async (callback: (tx: object) => Promise<unknown>) =>
      callback(transaction),
  });

  await service.permanentlyDeleteOrders(["order-a"], owner);

  assert.equal(audits[0]?.tenantId, "tenant-a");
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
