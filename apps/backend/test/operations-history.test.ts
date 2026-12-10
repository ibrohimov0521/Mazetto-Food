import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { PERMISSIONS_KEY } from "../src/common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { OperationsHistoryController } from "../src/modules/operations-history/operations-history.controller";
import { OperationsHistoryService } from "../src/modules/operations-history/operations-history.service";

const today = new Date("2026-12-09T02:45:00Z");
const actor: AuthenticatedUser = {
  id: "admin",
  tenantId: "tenant-a",
  membershipId: "membership-a",
  branchId: "branch-a",
  roles: ["BRANCH_MANAGER"],
  permissions: [
    "ADMIN_ACCESS",
    "ORDER_VIEW",
    "SHIFT_VIEW_BRANCH",
    "AUDIT_VIEW",
    "KITCHEN_VIEW",
  ],
};

function fixture(
  config: { hidden?: boolean; duplicate?: boolean; legacy?: boolean } = {},
) {
  const seen: Record<string, unknown> = {};
  const employee = {
    id: "employee-1",
    firstName: "Kassir",
    lastName: null,
    branch: { tenantId: "tenant-a" },
  };
  const cashier = { id: "cashier-account", displayName: "Kassa xodimi" };
  const supervisor = { id: "supervisor-account", displayName: "Rahbar" };
  const tx = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    order: {
      findFirst: async ({ where }: { where: unknown }) => {
        seen.orderWhere = where;
        return config.hidden
          ? null
          : {
              id: "order-a",
              type: "DELIVERY",
              createdAt: today,
              createdBy: config.legacy ? null : employee,
              acceptedAt: null,
              acceptedBy: null,
              statusHistory: config.legacy
                ? []
                : [
                    {
                      toStatus: "CONFIRMED",
                      createdAt: today,
                      changedByEmployee: employee,
                      changedByUserId: null,
                    },
                    {
                      toStatus: "READY",
                      createdAt: today,
                      changedByEmployee: null,
                      changedByUserId: "cook",
                      changedByUser: { id: "cook", displayName: "Oshpaz" },
                    },
                  ],
            };
      },
      groupBy: async ({ where }: { where: unknown }) => {
        seen.groupWhere = where;
        return [
          { status: "COMPLETED", paymentStatus: "PAID", _count: { _all: 3 } },
          {
            status: "CANCELLED",
            paymentStatus: "REFUNDED",
            _count: { _all: 1 },
          },
        ];
      },
    },
    tenantFeature: { findFirst: async () => ({ id: "kitchen-enabled" }) },
    kitchenTicketEvent: {
      findMany: async () => {
        seen.kitchen = true;
        return config.legacy
          ? []
          : [
              {
                createdAt: today,
                actorId: "cook",
                eventType: "KitchenTicketMarkedReady",
                ticket: { ticketNumber: "1", revisionNumber: 1 },
              },
              {
                createdAt: today,
                actorId: "cook",
                eventType: "KitchenTicketHandedOff",
                ticket: { ticketNumber: "1", revisionNumber: 1 },
              },
            ];
      },
    },
    user: { findMany: async () => [{ id: "cook", displayName: "Oshpaz" }] },
    shift: {
      findFirst: async ({ where }: { where: unknown }) => {
        seen.shiftWhere = where;
        return config.hidden
          ? null
          : {
              id: "shift-a",
              branchId: "branch-a",
              openedAt: today,
              closedAt: today,
              status: "CLOSED",
              orderCount: 3,
            };
      },
    },
    cashTransaction: {
      findMany: async () =>
        config.legacy
          ? []
          : [
              {
                type: "OPENING_BALANCE",
                createdById: cashier.id,
                createdBy: cashier,
              },
              ...(config.duplicate
                ? [
                    {
                      type: "OPENING",
                      createdById: supervisor.id,
                      createdBy: supervisor,
                    },
                  ]
                : []),
              {
                type: "CLOSING_BALANCE",
                createdById: supervisor.id,
                createdBy: supervisor,
              },
            ],
    },
  };
  const service = new OperationsHistoryService({
    $transaction: async (
      cb: (database: typeof tx) => Promise<unknown>,
      options: { isolationLevel: string },
    ) => {
      seen.isolation = options.isolationLevel;
      return cb(tx);
    },
  } as never);
  return { service, seen };
}

test("audit entrypoints keep order detail permission separate from stricter shift audit", async () => {
  const { service, seen } = fixture();
  assert.deepEqual(
    Reflect.getMetadata(
      PERMISSIONS_KEY,
      OperationsHistoryController.prototype.shift,
    ),
    ["ADMIN_ACCESS", "SHIFT_VIEW_BRANCH", "AUDIT_VIEW"],
  );
  await assert.rejects(
    service.shift("shift-a", {
      ...actor,
      permissions: ["ADMIN_ACCESS", "SHIFT_VIEW_BRANCH"],
    }),
    ForbiddenException,
  );
  await assert.rejects(
    service.shift("shift-a", { ...actor, permissions: ["SHIFT_VIEW_OWN"] }),
    ForbiddenException,
  );
  await assert.rejects(
    service.order("order-a", { ...actor, permissions: ["ORDER_VIEW"] }),
    ForbiddenException,
  );
  assert.deepEqual(seen, {});
});

test("order history reads real phases and exact kitchen handoff rather than inferring a courier actor", async () => {
  const { service, seen } = fixture();
  const order = await service.order("order-a", actor);
  assert.deepEqual(seen.orderWhere, {
    id: "order-a",
    tenantId: "tenant-a",
    branch: { tenantId: "tenant-a" },
    branchId: "branch-a",
  });
  assert.equal(order.milestones.created.actor?.id, "employee-1");
  assert.equal(order.milestones.accepted.at, today);
  assert.equal(order.milestones.preparing.at, null);
  assert.equal(order.milestones.ready.actor?.name, "Oshpaz");
  assert.deepEqual(order.milestones.served, { at: null, actor: null });
  assert.deepEqual(
    order.kitchen?.map((row) => [row.event, row.actor?.name]),
    [
      ["READY", "Oshpaz"],
      ["HANDOFF", "Oshpaz"],
    ],
  );
});

test("legacy orders don't invent names/times; kitchen history is independently guarded", async () => {
  const { service, seen } = fixture({ legacy: true });
  const order = await service.order("order-a", {
    ...actor,
    permissions: ["ADMIN_ACCESS", "ORDER_VIEW"],
  });
  assert.deepEqual(order.milestones.created, { at: today, actor: null });
  assert.deepEqual(order.milestones.accepted, { at: null, actor: null });
  assert.equal("kitchen" in order, false);
  assert.equal(seen.kitchen, undefined);
});

test("shift audit keeps actual closing actor, branch-scoped linkage and totals from one snapshot", async () => {
  const { service, seen } = fixture();
  const result = await service.shift("shift-a", actor);
  assert.equal(seen.isolation, "RepeatableRead");
  assert.deepEqual(seen.shiftWhere, {
    id: "shift-a",
    branch: { tenantId: "tenant-a" },
    branchId: "branch-a",
  });
  assert.deepEqual(seen.groupWhere, {
    tenantId: "tenant-a",
    branchId: "branch-a",
    OR: [
      { shiftId: "shift-a" },
      {
        revenueRecords: { some: { shiftId: "shift-a", branchId: "branch-a" } },
      },
    ],
  });
  assert.equal(result.opened.actor?.name, "Kassa xodimi");
  assert.equal(result.closed.actor?.name, "Rahbar");
  assert.equal(result.closed.at, today);
  assert.deepEqual(result.counts, {
    linked: 4,
    completed: 3,
    cancelled: 1,
    paid: 3,
  });
  assert.equal(result.orderCountAtClose, 3);
});

test("shift picks neither duplicate actors nor current employee for missing ledger records", async () => {
  const ambiguous = await fixture({ duplicate: true }).service.shift(
    "shift-a",
    actor,
  );
  assert.equal(ambiguous.opened.actor, null);
  assert.equal(ambiguous.closed.actor?.id, "supervisor-account");
  const legacy = await fixture({ legacy: true }).service.shift(
    "shift-a",
    actor,
  );
  assert.deepEqual(legacy.closed, { at: today, actor: null });
  assert.deepEqual(legacy.opened, { at: today, actor: null });
});

test("unauthorized tenant or branch lookup never returns history or counts", async () => {
  const { service, seen } = fixture({ hidden: true });
  await assert.rejects(
    service.shift("foreign-shift", actor),
    NotFoundException,
  );
  await assert.rejects(
    service.order("foreign-order", actor),
    NotFoundException,
  );
  assert.equal(seen.kitchen, undefined);
  assert.equal(seen.groupWhere, undefined);
});
