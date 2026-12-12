import assert from "node:assert/strict";
import test from "node:test";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { ReceiptsService } from "../src/modules/receipts/receipts.service";

const slice = { branchId: "branch-a", tenantId: "tenant-a" };
const owner: AuthenticatedUser = { id: "admin-a", isGlobalScope: true, roles: ["SUPER_ADMIN"], permissions: [] };
const content = { documentType: "RECEIPT", orderNumber: "QA-123", items: [], payments: [] };
const receipt = {
  id: "receipt-a", branchId: "branch-a", documentType: "RECEIPT", receiptNumber: "TEST-123", content,
  branch: { name: "Sinov" }, createdAt: new Date(2026, 0, 1), total: { toFixed: () => "2000.00" },
  order: { items: [], payments: [], orderNumber: "QA-123" },
};
const printers = [
  { id: "kitchen", type: "THERMAL", metadata: { printRoles: ["KITCHEN"] } },
  { id: "cashier", type: "THERMAL", metadata: { printRoles: ["RECEIPT"] } },
  { id: "refund", type: "THERMAL", metadata: { printRoles: ["REFUND"] } },
];

function fixture({ targets = printers, active = false, foreign = false }: {
  targets?: readonly (typeof printers)[number][];
  active?: boolean;
  foreign?: boolean;
} = {}) {
  const jobs = new Map<string, { payload: unknown; printerId: string }>();
  const scopes: unknown[] = [];
  let updated = 0;
  const transaction = {
    $executeRaw: async () => 1,
    receipt: {
      findFirst: async ({ where }: { where: unknown }) => { scopes.push(where); return receipt; },
      updateMany: async () => { updated += 1; return { count: 1 }; },
    },
    printer: {
      findMany: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { branchId: slice.branchId, isActive: true });
        return targets;
      },
    },
    printJob: {
      findUnique: async ({ where }: { where: { id: string } }) => jobs.get(where.id),
      findFirst: async () => active ? { id: "existing-queue" } : null,
      create: async ({ data }: { data: { id: string; payload: unknown; printerId: string } }) => {
        assert.ok(!jobs.has(data.id));
        jobs.set(data.id, data);
      },
    },
  };
  const service = new ReceiptsService({
    restaurantTenant: { findMany: async () => [{ id: slice.tenantId }] },
    receipt: { findFirst: async ({ where }: { where: unknown }) => {
      scopes.push(where);
      return foreign ? null : receipt;
    } },
    $transaction: (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction),
  } as never);
  return { jobs, service, scopes: () => scopes, updates: () => updated };
}

test("targeted receipt reprints queue one explicitly assigned printer, preserve the receipt, and replay a retry", async () => {
  const { service, jobs, scopes, updates } = fixture();
  const result = await service.reprintReceipt(receipt.id, owner, "KITCHEN", "client-key-001");
  assert.match(("reprintJobId" in result ? result.reprintJobId : "") ?? "", /^reprint-/);
  await service.reprintReceipt(receipt.id, owner, "KITCHEN", "client-key-001");
  await assert.rejects(service.reprintReceipt(receipt.id, owner, "RECEIPT", "client-key-001"), /boshqa printerga/);
  assert.equal(jobs.size, 1);
  assert.equal(updates(), 0, "enqueue must not clear historical receipt print state");
  await service.reprintReceipt(receipt.id, owner, "RECEIPT", "client-key-002");
  assert.deepEqual([...jobs.values()].map(job => job.printerId), ["kitchen", "cashier"]);
  const job = [...jobs.values()][0]!;
  assert.deepEqual(job.payload, { ...content, __bestteamAllowLocalReprint: true, __bestteamReprintTarget: "KITCHEN" });
  assert.deepEqual((scopes()[0] as { branch: unknown }).branch, { tenantId: "tenant-a" });
});

test("no default/multiple printer, in-flight receipt, or foreign receipt may enqueue a targeted copy", async () => {
  for (const [options, error] of [
    [{ targets: [printers[1]!] }, /topilmadi/],
    [{ targets: [printers[0]!, { ...printers[0]!, id: "second-kitchen" }] }, /bir nechta/],
    [{ active: true }, /printer navbatida/],
    [{ foreign: true }, /Receipt not found/],
  ] as const) {
    const { service, jobs } = fixture({ ...options });
    await assert.rejects(service.reprintReceipt(receipt.id, owner, "KITCHEN", "client-key-003"), error);
    assert.equal(jobs.size, 0);
  }
});

test("only a capable claimer can take targeted jobs, and never through the fallback branch", async () => {
  const whereClauses: Array<Record<string, unknown>> = [];
  const service = new ReceiptsService({
    restaurantTenant: { findMany: async () => [{ id: slice.tenantId }] },
    branch: { findFirst: async () => ({ id: slice.branchId }) },
    receipt: { findMany: async () => [] },
    printJob: { findFirst: async ({ where }: { where: Record<string, unknown> }) => { whereClauses.push(where); return null; } },
  } as never);
  await service.claimPrintJob(slice.branchId, "legacy", owner, ["cashier"], true);
  await service.claimPrintJob(slice.branchId, "new", owner, ["cashier"], true, undefined, undefined, true, true);
  const exclusion = { NOT: { id: { startsWith: "reprint-" } } };
  assert.deepEqual((whereClauses[0]?.AND as unknown[])[0], { receipt: { documentType: { not: "ORDER_SLIP" } } });
  assert.deepEqual((whereClauses[0]?.AND as unknown[])[1], exclusion);
  const targeted = whereClauses[1]?.AND as Array<{ OR: unknown[] }>;
  assert.deepEqual(targeted[0]?.OR, [{ printerId: { in: ["cashier"] } }, { printerId: null, ...exclusion }]);
});
