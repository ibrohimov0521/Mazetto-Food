import assert from "node:assert/strict";
import test from "node:test";
import { OrderStatus, OrderType, PaymentStatus } from "@prisma/client";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { OrdersService } from "../src/modules/orders/orders.service";

const admin: AuthenticatedUser = {
  id: "admin-a",
  roles: ["ADMIN"],
  permissions: ["ADMIN_ACCESS", "ORDER_VIEW", "ORDER_UPDATE"],
  tenantId: "tenant-a",
  membershipId: "member-a",
  branchId: "branch-a",
  isGlobalScope: false,
};
const eligible = [
  { status: { in: ["COMPLETED", "CANCELLED"] } },
  { status: "SERVED", type: { in: ["DINE_IN", "TAKEAWAY"] }, paymentStatus: "PAID" },
];

const terminal = (id: string, adminArchivedAt: Date | null = null) => ({
  id,
  status: OrderStatus.COMPLETED as OrderStatus,
  type: OrderType.DINE_IN as OrderType,
  paymentStatus: PaymentStatus.PAID as PaymentStatus,
  adminArchivedAt,
  adminArchivedByShiftId: null as string | null,
});
function fixture(
  rows: ReturnType<typeof terminal>[],
  updatedCount = rows.length,
) {
  const reads: object[] = [];
  const writes: object[] = [];
  const order = {
    findMany: async (query: object) => {
      reads.push(query);
      return rows;
    },
    updateMany: async (query: object) => {
      writes.push(query);
      return { count: updatedCount };
    },
  };
  const db = {
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    order,
    $transaction: async (
      run: (tx: { order: typeof order }) => Promise<unknown>,
    ) => run({ order }),
  };
  return {
    service: new OrdersService(db as never, {} as never, {} as never),
    reads,
    writes,
  };
}

test("a scoped admin archives all selected terminal orders without updating financial data or status", async () => {
  const { service, reads, writes } = fixture([terminal("a"), terminal("b")]);
  assert.deepEqual(
    await service.setOrdersArchived(
      { orderIds: ["a", "a", "b"], archived: true },
      admin,
    ),
    { updatedCount: 2 },
  );
  assert.deepEqual(reads, [
    {
      where: {
        id: { in: ["a", "b"] },
        tenantId: "tenant-a",
        branch: { tenantId: "tenant-a" },
        branchId: "branch-a",
      },
      select: { id: true, status: true, type: true, paymentStatus: true, adminArchivedAt: true, adminArchivedByShiftId: true, version: true },
    },
  ]);
  assert.equal(writes.length, 1);
  const write = writes[0] as {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  };
  assert.deepEqual(write.where.OR, eligible);
  assert.equal(write.where.adminArchivedAt, null);
  assert.deepEqual(Object.keys(write.data).sort(), [
    "adminArchivedAt",
    "adminArchivedByUserId",
  ]);
  assert.equal(write.data.adminArchivedByUserId, admin.id);
  assert.ok(write.data.adminArchivedAt instanceof Date);
});

test("active or out-of-scope selected rows reject the whole archive batch", async () => {
  const outside = fixture([terminal("a")]);
  const active = fixture([
    terminal("a"),
    { ...terminal("b"), status: OrderStatus.PREPARING },
  ]);
  const dto = { orderIds: ["a", "b"], archived: true };
  await assert.rejects(
    outside.service.setOrdersArchived(dto, admin),
    /topilmadi/,
  );
  await assert.rejects(
    active.service.setOrdersArchived(dto, admin),
    /arxivlash mumkin/,
  );
  assert.equal(outside.writes.length + active.writes.length, 0);
});

test("paid handed-over hall and takeaway orders can be archived; unpaid and courier-in-transit orders cannot", async () => {
  const served = { ...terminal("a"), status: OrderStatus.SERVED };
  const paid = fixture([served, { ...served, id: "b", type: OrderType.TAKEAWAY }]);
  assert.deepEqual(await paid.service.setOrdersArchived({ orderIds: ["a", "b"], archived: true }, admin), { updatedCount: 2 });
  for (const row of [{ ...served, paymentStatus: PaymentStatus.PENDING }, { ...served, type: OrderType.DELIVERY }]) {
    const blocked = fixture([row]);
    await assert.rejects(blocked.service.setOrdersArchived({ orderIds: ["a"], archived: true }, admin), /arxivlash mumkin/);
    assert.equal(blocked.writes.length, 0);
  }
});

test("non-admins cannot archive even with order-update permission", async () => {
  const { service, writes } = fixture([terminal("a")]);
  await assert.rejects(
    service.setOrdersArchived(
      { orderIds: ["a"], archived: true },
      {
        ...admin,
        roles: ["CASHIER"],
        permissions: ["ORDER_VIEW", "ORDER_UPDATE"],
      },
    ),
    /Missing required permission/,
  );
  assert.equal(writes.length, 0);
});

test("restore and repeated archive are both safe", async () => {
  const { service, writes } = fixture([terminal("a", new Date())]);
  assert.deepEqual(
    await service.setOrdersArchived({ orderIds: ["a"], archived: true }, admin),
    { updatedCount: 0 },
  );
  assert.equal(writes.length, 0);
  assert.deepEqual(
    await service.setOrdersArchived(
      { orderIds: ["a"], archived: false },
      admin,
    ),
    { updatedCount: 1 },
  );
  assert.deepEqual((writes[0] as { data: unknown }).data, {
    adminArchivedAt: null,
    adminArchivedByUserId: null,
  });
});

test("orders archived with a shift require restoring that shift", async () => {
  const { service, writes } = fixture([
    terminal("a", new Date()),
    { ...terminal("b", new Date()), adminArchivedByShiftId: "shift-a" },
  ]);
  await assert.rejects(
    service.setOrdersArchived({ orderIds: ["a", "b"], archived: false }, admin),
    /smenani arxivdan qaytaring/,
  );
  assert.equal(writes.length, 0);
});

test("archive filters are explicit, keeping legacy lists untouched and reopened orders visible", async () => {
  const { service, reads } = fixture([]);
  await service.listOrders({ limit: 25, offset: 0 }, admin);
  await service.listOrders(
    { limit: 25, offset: 0, adminArchive: "visible" },
    admin,
  );
  await service.listOrders(
    { limit: 25, offset: 0, adminArchive: "archived" },
    admin,
  );
  const filters = reads.map(
    (query) => (query as { where: { AND?: unknown } }).where.AND,
  );
  assert.equal(filters[0], undefined);
  assert.deepEqual(filters[1], [
    {
      OR: [
        { adminArchivedAt: null },
        { NOT: { OR: eligible } },
      ],
    },
  ]);
  assert.deepEqual(filters[2], [
    {
      adminArchivedAt: { not: null },
      OR: eligible,
    },
  ]);
});

test("stale per-order version rejects archive before any mutation",async()=>{
 const row={...terminal("a"),version:7};
 const {service,writes}=fixture([row]);
 await assert.rejects(service.setOrdersArchived({orderIds:["a"],archived:true,expectedVersions:{a:6}},admin),/o‘zgargan/);
 assert.equal(writes.length,0);
 await service.setOrdersArchived({orderIds:["a"],archived:true,expectedVersions:{a:7}},admin);
 const write=writes[0] as {where:{AND:unknown}};
 assert.deepEqual(write.where.AND,[{OR:[{id:"a",version:7}]}]);
});
