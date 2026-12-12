import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Prisma } from "@prisma/client";
import { CustomerCourierService } from "../src/modules/customers/customer-courier.service";
import { ListOnlineOrdersDto } from "../src/modules/customers/dto/list-customers.dto";
import type { PrismaService } from "../src/prisma/prisma.service";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";

const __dirname = dirname(fileURLToPath(import.meta.url));
const serviceSource = readFileSync(
  join(__dirname, "../src/modules/customers/customer-courier.service.ts"),
  "utf8",
);
const courierUiSource = readFileSync(
  join(__dirname, "../../pos-web/components/courier/courier-orders.tsx"),
  "utf8",
);

function methodSource(name: string): string {
  const start = serviceSource.indexOf(`async ${name}(`);
  assert.notEqual(start, -1, `${name} method must exist`);
  const next = serviceSource.indexOf("\n  async ", start + 1);
  return serviceSource.slice(start, next === -1 ? undefined : next);
}

test("courier active order search keeps courier ownership scope", () => {
  const method = methodSource("listCourierDeliveryOrders");

  assert.match(method, /const orderFilters: Prisma\.OrderWhereInput\[\]/);
  assert.match(method, /servedById: null/);
  assert.match(method, /servedById: employeeId/);
  assert.match(method, /orderFilters\.push\(buildOrderSearchWhere\(search\)\)/);
  assert.match(method, /AND: orderFilters/);
  assert.doesNotMatch(
    method, /OR: \[\{ servedById: null \}, \{ servedById: employeeId \}\],[\s\S]*\.\.\.\(search \? \{ OR:/,
    "search OR must not replace the servedBy courier scope",
  );
});

test("courier history filters are applied by the backend request", () => {
  assert.match(courierUiSource, /params\.set\("status", historyStatus\)/);
  assert.match(courierUiSource, /params\.set\("search", historySearch\.trim\(\)\)/);
  assert.match(courierUiSource, /courier\/orders\/history\?\$\{params\.toString\(\)\}/);
  assert.match(courierUiSource, /\}, \[historySearch, historyStatus\]\);/);
});

test("courier orders expose the net unpaid balance after partial payments and refunds", async () => {
  const fixtures = [
    { status: "PAID", amount: 180000, orderTotal: 180000, refunds: [], expected: "0" },
    { status: "SUCCESS", amount: 135000, orderTotal: 180000, refunds: [], expected: "45000" },
    { status: "PENDING", amount: 180000, orderTotal: 180000, refunds: [], expected: "180000" },
    {
      status: "PARTIALLY_REFUNDED",
      amount: 74000,
      orderTotal: 74000,
      refunds: [24000],
      expected: "24000",
    },
  ];
  let paymentSelection: unknown;
  const prisma = {
    customerOrder: {
      findMany: async (args: { include: Record<string, unknown> }) => {
        paymentSelection = (
          (((args.include.order as Record<string, unknown>).include as Record<string, unknown>)
            .payments as Record<string, unknown>)
        ).select;
        return fixtures.map((fixture, index) => ({
          id: `delivery-${index}`,
          type: "DELIVERY",
          branch: null,
          order: {
            id: `order-${index}`,
            status: "READY",
            total: new Prisma.Decimal(fixture.orderTotal),
            kitchenTickets: [], payments: [{
              amount: new Prisma.Decimal(fixture.amount),
              status: fixture.status,
              refunds: fixture.refunds.map((amount) => ({
                amount: new Prisma.Decimal(amount),
              })),
            }],
          },
        }));
      },
    },
    restaurantTenant: {
      findFirst: async () => ({ id: "tenant-a" }),
    },
    branch: {
      findFirst: async () => ({ id: "branch-1" }),
    },
  } as unknown as PrismaService;
  const user: AuthenticatedUser = {
    id: "courier-user",
    tenantId: "tenant-a",
    membershipId: "membership-a",
    employeeId: "courier-employee",
    branchId: "branch-1",
    roles: ["COURIER"],
    permissions: ["COURIER_DELIVERY_VIEW"],
  };
  const service = new CustomerCourierService(prisma, {} as never, {} as never);
  const orders = await service.listCourierDeliveryOrders(new ListOnlineOrdersDto(), user);
  assert.deepEqual(orders.map((item) => item.order.outstandingAmount), fixtures.map((item) => item.expected));
  assert.deepEqual(paymentSelection, {
    amount: true,
    status: true,
    refunds: { select: { amount: true } },
  });
  assert.ok(orders.every((item) => !("payments" in item.order)));
});

test("courier keeps unfinished deliveries across midnight without mixing branches, couriers, or terminal orders", async (t) => {
  // 00:01 on December 7 in Tashkent. The first orders were created at 23:58.
  t.mock.method(Date, "now", () => Date.parse("2026-12-06T19:01:00.000Z"));
  const beforeMidnight = new Date("2026-12-06T18:58:00.000Z");
  const afterMidnight = new Date("2026-12-06T19:00:30.000Z");
  const courierId = "courier-employee";
  const fixtures = [
    { id: "carried-over", createdAt: beforeMidnight, servedById: courierId, status: "SERVED" },
    { id: "unassigned", createdAt: beforeMidnight, servedById: null, status: "READY" },
    { id: "other-courier", createdAt: beforeMidnight, servedById: "other", status: "READY" },
    { id: "other-branch", createdAt: beforeMidnight, servedById: courierId, status: "SERVED", branchId: "branch-2" },
    { id: "other-tenant", createdAt: beforeMidnight, servedById: courierId, status: "SERVED", tenantId: "tenant-b" },
    { id: "cancelled", createdAt: beforeMidnight, servedById: courierId, status: "CANCELLED" },
    { id: "completed-after-midnight", createdAt: beforeMidnight, servedById: courierId, status: "COMPLETED", eventAt: afterMidnight },
    { id: "completed-yesterday", createdAt: beforeMidnight, servedById: courierId, status: "COMPLETED", eventAt: beforeMidnight },
    { id: "new-today", createdAt: afterMidnight, servedById: null, status: "NEW" },
  ];
  type Where = {
    type: string;
    branch: { id: string; tenantId: string };
    order: {
      createdAt?: { gte: Date; lt: Date };
      status?: string | { notIn: string[] };
      AND?: { OR: { servedById: string | null }[] }[];
      servedById?: string;
      statusHistory?: { some: { changedByEmployeeId: string; createdAt: { gte: Date; lt: Date } } };
    };
  };
  const inRange = (date: Date, range: { gte: Date; lt: Date }) =>
    date >= range.gte && date < range.lt;
  const prisma = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-1" }) },
    customerOrder: {
      findMany: async ({ where }: { where: Where }) => {
        const { order, branch } = where;
        assert.equal(where.type, "DELIVERY");
        return fixtures.filter((fixture) =>
          (fixture.branchId ?? "branch-1") === branch.id &&
          (fixture.tenantId ?? "tenant-a") === branch.tenantId &&
          (!order.createdAt || inRange(fixture.createdAt, order.createdAt)) &&
          (typeof order.status === "string"
            ? fixture.status === order.status
            : !order.status?.notIn.includes(fixture.status)) &&
          (!order.AND || order.AND.every((group) =>
            group.OR.some((owner) => owner.servedById === fixture.servedById))) &&
          (!order.servedById || fixture.servedById === order.servedById) &&
          (!order.statusHistory || (fixture.eventAt &&
            fixture.servedById === order.statusHistory.some.changedByEmployeeId &&
            inRange(fixture.eventAt, order.statusHistory.some.createdAt)))
        ).map(({ id, status }) => ({
          id,
          type: "DELIVERY",
          branch: null,
          order: { status, total: new Prisma.Decimal(1), kitchenTickets: [], payments: [] },
        }));
      },
    },
  } as unknown as PrismaService;
  const user: AuthenticatedUser = {
    id: "courier-user", tenantId: "tenant-a", membershipId: "membership-a",
    employeeId: courierId, branchId: "branch-1",
    roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW"],
  };
  const service = new CustomerCourierService(prisma, {} as never, {} as never);
  const active = await service.listCourierDeliveryOrders(new ListOnlineOrdersDto(), user);
  assert.deepEqual(active.map((item) => item.id), ["carried-over", "unassigned", "new-today"]);
  const served = await service.listCourierDeliveryOrders(
    Object.assign(new ListOnlineOrdersDto(), { status: "SERVED" }), user,
  );
  assert.deepEqual(served.map((item) => item.id), ["carried-over"]);
  const history = await service.listCourierDeliveryOrderHistory(new ListOnlineOrdersDto(), user);
  assert.deepEqual(history.map((item) => item.id), ["completed-after-midnight"]);
});

test("courier queue can search past the first 100 and apply readiness on the server", async () => {
  const fixtures = Array.from({ length: 101 }, (_, index) => ({
    id: `delivery-${index + 1}`,
    orderNumber: `NO-${index + 1}`,
    status: index === 100 ? "READY" : "PREPARING",
  }));
  type Query = {
    where: { order: { AND: Prisma.OrderWhereInput[] } };
    orderBy: unknown;
    skip: number;
    take: number;
  };
  const prisma = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-1" }) },
    customerOrder: {
      findMany: async ({ where, orderBy, skip, take }: Query) => {
        assert.deepEqual(orderBy, [{ createdAt: "asc" }, { id: "asc" }]);
        const [, ...filters] = where.order.AND; // courier ownership filter
        return fixtures.filter((row) => filters.every((filter) => {
          const number = filter.OR?.find((f) => f.orderNumber)?.orderNumber;
          if (number && typeof number !== "string" && typeof number.contains === "string") {
            return row.orderNumber.toLowerCase().includes(number.contains.toLowerCase());
          }
          if (filter.status && typeof filter.status !== "string") {
            return (!Array.isArray(filter.status.in) || filter.status.in.includes(row.status as never)) &&
              (!Array.isArray(filter.status.notIn) || !filter.status.notIn.includes(row.status as never));
          }
          return true;
        })).slice(skip, skip + take).map((row) => ({
          id: row.id,
          type: "DELIVERY",
          branch: null,
          order: { status: row.status, total: new Prisma.Decimal(1), kitchenTickets: [], payments: [] },
        }));
      },
    },
  } as unknown as PrismaService;
  const user: AuthenticatedUser = {
    id: "courier-user", tenantId: "tenant-a", membershipId: "membership-a",
    employeeId: "courier-employee", branchId: "branch-1",
    roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW"],
  };
  const service = new CustomerCourierService(prisma, {} as never, {} as never);
  const list = (query: Partial<Parameters<typeof service.listCourierDeliveryOrders>[0]>) =>
    service.listCourierDeliveryOrders(Object.assign(new ListOnlineOrdersDto(), query), user);
  assert.equal((await list({ limit: 100 })).length, 100);
  assert.deepEqual((await list({ offset: 100 })).map((row) => row.id), ["delivery-101"]);
  assert.deepEqual((await list({ search: "no-101", queue: "ready" })).map((row) => row.id), ["delivery-101"]);
  assert.deepEqual(await list({ search: "no-101", queue: "waiting" }), []);
});
