import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { ListReceiptsDto } from "../src/modules/receipts/dto/list-receipts.dto";
import { ReceiptArchiveDto } from "../src/modules/receipts/dto/receipt-archive.dto";
import { ReceiptsService } from "../src/modules/receipts/receipts.service";

const actor: AuthenticatedUser = {
  id: "admin-a", isGlobalScope: false, branchId: "branch-a", permissions: ["ADMIN_ACCESS", "RECEIPT_VIEW", "RECEIPT_PRINT"], roles: ["ADMIN"],
};

function fixture(initial: string[] = [], onConflict = false) {
  const state = new Set(initial);
  const lookups: Record<string, unknown>[] = [];
  const writes: string[] = [];
  const audit: unknown[] = [];
  const scope = { branch: { tenantId: "tenant-a" }, branchId: "branch-a" };
  const service = new ReceiptsService({
    branch: { findUnique: async () => ({ tenantId: "tenant-a", tenant: { status: "ACTIVE" } }) },
    restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] },
    receipt: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        lookups.push(where);
        return [];
      },
    },
    $transaction: async (run: (tx: object) => Promise<unknown>) => {
      const next = new Set(state);
      const result = await run({
        receipt: {
          findMany: async ({ where }: { where: typeof scope & { id: { in: string[] } } }) => {
            assert.deepEqual(where.branch, scope.branch);
            assert.equal(where.branchId, scope.branchId);
            return where.id.in.filter((id) => ["sale", "kitchen", "slip"].includes(id)).map((id) => ({
              id, branchId: "branch-a", adminArchive: next.has(id) ? { receiptId: id } : null,
            }));
          },
        },
        receiptArchive: {
          createMany: async ({ data, skipDuplicates }: { data: { receiptId: string; archivedByUserId: string }[]; skipDuplicates: boolean }) => {
            assert.ok(skipDuplicates);
            writes.push("archive");
            for (const item of data) {
              assert.equal(item.archivedByUserId, actor.id);
              next.add(item.receiptId);
            }
            return { count: onConflict ? 0 : data.length };
          },
          deleteMany: async ({ where }: { where: { receiptId: { in: string[] }; receipt: typeof scope } }) => {
            assert.deepEqual(where.receipt, scope);
            writes.push("restore");
            for (const id of where.receiptId.in) next.delete(id);
            return { count: where.receiptId.in.length };
          },
        },
        auditLog: { create: async ({ data }: { data: unknown }) => { audit.push(data); } },
      });
      state.clear();
      for (const id of next) state.add(id);
      return result;
    },
  } as never);
  return { service, state, lookups, writes, audit };
}

test("archive DTO rejects empty, duplicate and malformed receipt IDs or non-boolean state", async () => {
  for (const input of [
    { ids: [], archived: true },
    { ids: ["sale", "sale"], archived: true },
    { ids: [" sale"], archived: true },
    { ids: ["sale"], archived: "true" },
    { ids: ["x".repeat(129)], archived: true },
    { ids: Array.from({ length: 101 }, (_, i) => String(i)), archived: false },
  ]) {
    assert.ok((await validate(plainToInstance(ReceiptArchiveDto, input))).length > 0);
  }
  assert.deepEqual(await validate(plainToInstance(ReceiptArchiveDto, { ids: ["sale", "kitchen"], archived: true })), []);
});

test("archive filter is explicit and cannot hide receipts from old print agents", async () => {
  const { service, lookups } = fixture();
  await service.listReceipts(plainToInstance(ListReceiptsDto, { archived: "false" }), actor);
  await service.listReceipts(plainToInstance(ListReceiptsDto, { archived: "true" }), actor);
  await service.listReceipts(plainToInstance(ListReceiptsDto, { printed: "false" }), actor);
  assert.deepEqual(lookups[0]?.adminArchive, { is: null });
  assert.deepEqual(lookups[1]?.adminArchive, { isNot: null });
  assert.equal(lookups[2]?.adminArchive, undefined);
  assert.equal(lookups[2]?.printed, false);
});

test("a mixed selection can be archived and restored without writing receipts or the queue", async () => {
  const { service, state, writes, audit } = fixture();
  const ids = ["sale", "kitchen", "slip"];
  assert.deepEqual(await service.setReceiptsArchived({ ids, archived: true }, actor), { updatedCount: 3 });
  assert.deepEqual([...state], ids);
  assert.deepEqual(await service.setReceiptsArchived({ ids, archived: true }, actor), { updatedCount: 0 });
  assert.deepEqual(await service.setReceiptsArchived({ ids, archived: false }, actor), { updatedCount: 3 });
  assert.deepEqual([...state], []);
  assert.deepEqual(writes, ["archive", "restore"]);
  assert.deepEqual(audit.map((row) => (row as { action: string }).action), ["RECEIPTS_ARCHIVED", "RECEIPTS_RESTORED"]);
});

test("archive blocks cross-scope selection as a whole and requires all three permissions", async () => {
  const { service, writes, audit } = fixture();
  await assert.rejects(service.setReceiptsArchived({ ids: ["sale", "outside"], archived: true }, actor), /topilmadi/);
  for (const permission of actor.permissions) {
    const denied = { ...actor, permissions: actor.permissions.filter((item) => item !== permission) };
    await assert.rejects(service.setReceiptsArchived({ ids: ["sale"], archived: true }, denied), /Missing required permission/);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(audit, []);
});

test("concurrent archive conflict rolls back without creating audit evidence", async () => {
  const { service, state, audit } = fixture([], true);
  await assert.rejects(service.setReceiptsArchived({ ids: ["sale"], archived: true }, actor), /arxivi o'zgardi/);
  assert.equal(state.size, 0);
  assert.deepEqual(audit, []);
});
