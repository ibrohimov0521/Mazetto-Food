import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { PERMISSIONS } from "../src/common/auth/permissions";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { PrismaService } from "../src/prisma/prisma.service";
import { readShiftTimeline } from "../src/modules/shifts/shift-timeline";
import { ShiftsController } from "../src/modules/shifts/shifts.controller";

const actor: AuthenticatedUser = {
  id: "admin", roles: ["SUPER_ADMIN"], permissions: [PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH],
  branchId: "branch", tenantId: "tenant", membershipId: "member", isGlobalScope: false,
};
const emptyDb = {} as PrismaService;

test("malformed shift timeline cursor is rejected before any storage call", async () => {
  for (const cursor of ["invalid!", "abc", "a".repeat(251), Buffer.from("[]").toString("base64url")]) {
    await assert.rejects(readShiftTimeline(emptyDb, actor, "shift", cursor), BadRequestException);
  }
});

test("timeline requires admin and branch shift view permissions", () => {
  const metadata = Reflect.getMetadataKeys(ShiftsController.prototype.getTimeline);
  assert.ok(metadata.some((key: unknown) => {
    const value = Reflect.getMetadata(key, ShiftsController.prototype.getTimeline) as unknown;
    return Array.isArray(value) && value.includes(PERMISSIONS.ADMIN_ACCESS) && value.includes(PERMISSIONS.SHIFT_VIEW_BRANCH);
  }));
});

test("timeline lookup scopes both tenant and branch before reading rows", async () => {
  const db = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant" }) },
    branch: { findFirst: async () => ({ id: "branch" }) },
    shift: {
      findFirst: async (query: { where: Record<string, unknown> }) => {
        assert.deepEqual(query.where, { id: "unrelated", branchId: "branch", branch: { tenantId: "tenant" } });
        return null;
      },
    },
    $queryRaw: async () => assert.fail("must not read data for unscoped shift"),
  } as unknown as PrismaService;
  await assert.rejects(readShiftTimeline(db, actor, "unrelated"), NotFoundException);
});

const integration = process.env.SHIFT_TIMELINE_TEST_DATABASE_URL;

test("PostgreSQL shift timeline renders scoped signed sales, original actors, and stable pages", { skip: !integration }, async () => {
  const url = new URL(integration!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/shift_timeline_test");
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = integration;
  const db = new PrismaService();
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 15, 12, minute));
  const fixture = "qa-shift-timeline";
  try {
    const tenant = await db.restaurantTenant.create({ data: { code: fixture, name: "Synthetic tenant", status: "ACTIVE" } });
    const branch = await db.branch.create({ data: { tenantId: tenant.id, code: fixture, name: "Synthetic branch" } });
    const otherBranch = await db.branch.create({ data: { tenantId: tenant.id, code: fixture + "-b", name: "Other branch" } });
    const opener = await db.user.create({ data: { displayName: "Opener" } });
    const closer = await db.user.create({ data: { displayName: "Closer" } });
    const worker = await db.employee.create({ data: { branchId: branch.id, employeeCode: "QA", userId: opener.id, firstName: "Opening", lastName: "Cashier" } });
    const shift = await db.shift.create({ data: { branchId: branch.id, employeeId: worker.id, shiftNumber: 1, status: "CLOSED", openedAt: at(0), closedAt: at(30) } });
    const otherShift = await db.shift.create({ data: { branchId: otherBranch.id, employeeId: worker.id, shiftNumber: 1 } });
    const cashScope = { branchId: branch.id, shiftId: shift.id, employeeId: worker.id };
    await db.cashTransaction.createMany({ data: [
      { ...cashScope, type: "OPENING_BALANCE", amount: 0, occurredAt: at(0), createdById: opener.id },
      { ...cashScope, type: "CLOSING_BALANCE", amount: 0, occurredAt: at(30), createdById: closer.id },
    ] });
    const order = await db.order.create({ data: {
      tenantId: tenant.id, branchId: branch.id, shiftId: shift.id, orderNumber: fixture, displayOrderNumber: "51",
      type: "TAKEAWAY", source: "POS", status: "CANCELLED", total: 17000, createdAt: at(1), cancelledAt: at(10), createdById: worker.id,
    } });
    await db.orderStatusHistory.create({ data: { orderId: order.id, toStatus: "CANCELLED", changedByUserId: closer.id, createdAt: at(10) } });
    await db.orderEvent.create({ data: {
      orderId: order.id, branchId: branch.id, eventType: "OrderItemCancelled", actorType: "STAFF", actorId: closer.id,
      source: "API", correlationId: "synthetic-shift-timeline", aggregateVersion: 2, createdAt: at(7),
      payload: { activeLineTotalBefore: "3000", activeLineTotalAfter: "0", itemId: "test-sensitive-omit" },
    } });
    const paymentMethod = await db.paymentMethod.create({ data: { branchId: branch.id, code: "CASH", name: "Naqd" } });
    const payment = await db.payment.create({ data: {
      orderId: order.id, paymentMethodId: paymentMethod.id, amount: 20000, status: "PARTIALLY_REFUNDED", createdById: opener.id, acceptedById: worker.id, paidAt: at(3),
    } });
    const sale = { branchId: branch.id, shiftId: shift.id, orderId: order.id, paymentId: payment.id, amount: 20000, source: "ORDER" as const };
    await db.revenueRecord.createMany({ data: [{ ...sale, recordedAt: at(3) }, { ...sale, recordedAt: at(4) }] });
    await db.paymentRefund.create({ data: { ...cashScope, paymentId: payment.id, amount: 3000, reason: "qa", createdById: closer.id, idempotencyKey: fixture, createdAt: at(5) } });
    await db.cashTransaction.createMany({ data: [
      { ...cashScope, orderId: order.id, paymentId: payment.id, type: "SALE", amount: 20000, occurredAt: at(3), createdById: opener.id },
      { ...cashScope, orderId: order.id, paymentId: payment.id, type: "REFUND", amount: 3000, occurredAt: at(5), createdById: closer.id },
      ...Array.from({ length: 54 }, () => ({
        ...cashScope, type: "INCOME" as const, amount: 1, occurredAt: at(20), createdById: opener.id,
      })),
    ] });
    const viewer = { ...actor, id: opener.id, tenantId: tenant.id, branchId: branch.id };
    const first = await readShiftTimeline(db, viewer, shift.id);
    assert.equal(first.events.length, 50);
    assert.ok(first.nextCursor);
    assert.deepEqual(first.lifecycle.opened, { at: at(0).toISOString(), actor: { id: worker.id, name: "Opening Cashier" } });
    assert.deepEqual(first.lifecycle.closed, { at: at(30).toISOString(), actor: { id: closer.id, name: "Closer" } });
    const second = await readShiftTimeline(db, viewer, shift.id, first.nextCursor);
    assert.equal(second.nextCursor, null);
    const events = [...first.events, ...second.events];
    assert.equal(new Set(events.map((event) => event.id)).size, 61);
    assert.equal(events.find((event) => event.type === "SHIFT_OPENED")?.actor?.name, "Opening Cashier");
    assert.equal(events.find((event) => event.type === "SHIFT_CLOSED")?.actor?.name, "Closer");
    for (const [type, amount] of [["PAYMENT_ADDED", "20000"], ["ORDER_CANCELLED", "-20000"]] as const) {
      const rows = events.filter((event) => event.type === type);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.orderNumber, "51");
      assert.equal(rows[0]?.amount, amount);
    }
    const item = events.find((event) => event.type === "ORDER_ITEM_CHANGED");
    assert.equal(item?.detail, "ITEM_CANCELLED");
    assert.equal(item?.amount, null);
    assert.equal(item?.actor?.name, "Closer");
    assert.ok(!JSON.stringify(events).includes("test-sensitive-omit"));
    const refund = events.find((event) => event.type === "REFUND");
    assert.equal(refund?.amount, null);
    assert.equal(refund?.moneyAmount, "-3000");
    assert.ok(!events.some((event) => event.detail === "REFUND"));
    await assert.rejects(readShiftTimeline(db, viewer, otherShift.id), NotFoundException);
  } finally {
    await db.onModuleDestroy();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
