import assert from "node:assert/strict";
import test from "node:test";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { KitchenService } from "../src/modules/kitchen/kitchen.service";

const user: AuthenticatedUser = {
  id: "user-a",
  tenantId: "tenant-a",
  membershipId: "membership-a",
  employeeId: "employee-a",
  branchId: "branch-a",
  roles: ["KITCHEN"],
  permissions: ["KITCHEN_VIEW"],
};


test("kitchen queue, history, detail and action lookups include all channels but remain branch scoped", async () => {
  const queries: { order?: Record<string, unknown> }[] = [];
  const capture = async ({ where }: { where: { order?: Record<string, unknown> } }) => {
    queries.push(where);
    return null;
  };
  const prisma = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    kitchenTicket: {
      findMany: async (args: Parameters<typeof capture>[0]) => {
        await capture(args);
        return [];
      },
      findFirst: capture,
    },
  };
  const service = new KitchenService(prisma as never, {} as never);
  const queue = await service.listOrdersWithOverflow(user);
  await service.listHistory({}, user);
  await assert.rejects(service.getTicket("pos", user), /Oshxona chiptasi topilmadi/);
  await assert.rejects(service.applyTicketAction("pos", "accept", user), /Oshxona chiptasi topilmadi/);
  assert.equal(queue.kitchenPosOrdersEnabled, true);
  assert.equal(queries.length, 4);
  for (const query of queries) {
    assert.equal(query.order?.branchId, "branch-a");
    assert.equal(query.order?.NOT, undefined);
    assert.equal(query.order?.source, undefined);
  }
});
