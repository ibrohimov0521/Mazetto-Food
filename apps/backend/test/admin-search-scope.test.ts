import assert from "node:assert/strict";
import test from "node:test";
import { AdminSearchService } from "../src/modules/admin-search/admin-search.service";

const actor = { id: "fixture", roles: ["ADMIN"], permissions: ["ADMIN_ACCESS", "CUSTOMER_VIEW"], tenantId: "fixture-tenant", membershipId: "fixture-member", isGlobalScope: true };
const forbidden = () => { throw new Error("Unexpected query"); };

test("search rejects inappropriate roles, and skips database when no usable group permission", async () => {
  const service = new AdminSearchService({ $transaction: forbidden, restaurantTenant: { findFirst: forbidden } } as never);
  await assert.rejects(() => service.search("No Database", { ...actor, roles: ["PLATFORM_OWNER"] }), /Restaurant staff only/);
  await assert.rejects(() => service.search("No Database", { ...actor, roles: ["ADMIN"], permissions: ["CUSTOMER_VIEW"] }), /Missing required permission/);
  assert.deepEqual(await service.search("No Database", { ...actor, tenantFeatures: [] }), { groups: [] });
  assert.deepEqual(await service.search("No Database", { ...actor, permissions: ["ADMIN_ACCESS"] }), { groups: [] });
  await assert.rejects(() => service.search(" a ", actor), /2–64/);
  await assert.rejects(() => service.search("a".repeat(65), actor), /2–64/);
  await assert.rejects(() => service.search("al\u0000pha", actor), /2–64/);
  const incomplete: import("../src/common/types/authenticated-user").AuthenticatedUser = { ...actor };
  delete incomplete.membershipId;
  await assert.rejects(() => service.search("No Database", incomplete), /membership context is incomplete/);
});

test("only authorized model is called and Prisma errors cannot expose raw search text", async () => {
  const transaction = {
    $executeRaw: async () => 0,
    customer: { findMany: async () => { throw new Error("private raw lookup 998981234567"); } },
    order: { findMany: forbidden },
  };
  const service = new AdminSearchService({
    restaurantTenant: { findFirst: async () => ({ id: actor.tenantId }) },
    $transaction: async (task: (tx: typeof transaction) => Promise<unknown>) => task(transaction),
  } as never);
  await assert.rejects(() => service.search("+998981234567", actor), (error: unknown) =>
    error instanceof Error && !error.message.includes("998981234567") && /Qidiruv band/.test(error.message));
});
