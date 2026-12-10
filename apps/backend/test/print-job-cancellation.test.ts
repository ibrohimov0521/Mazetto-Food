
import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "class-validator";
import { PERMISSIONS } from "../src/common/auth/permissions";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { CancelPrintJobsDto } from "../src/modules/receipts/dto/print-job.dto";
import { ReceiptsController } from "../src/modules/receipts/receipts.controller";
import { ReceiptsService } from "../src/modules/receipts/receipts.service";

const actor: AuthenticatedUser = {
  id: "staff-a",
  branchId: "branch-a",
  isGlobalScope: false,
  roles: ["CASHIER"],
  permissions: [PERMISSIONS.RECEIPT_PRINT],
};
const updatedAt = new Date("2026-12-09T00:00:00.000Z");
const pending = { id: "pending-a", status: "PENDING", branchId: "branch-a", receiptId: "receipt-a", updatedAt };
const failed = { id: "failed-a", status: "DEAD_LETTER", branchId: "branch-a", receiptId: "receipt-b", updatedAt };

function fixture(jobs: typeof pending[], count = jobs.length) {
  const logs: unknown[] = [];
  const reads: unknown[] = [];
  const writes: unknown[] = [];
  let committed = false;
  const service = new ReceiptsService({
    branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const result = await run({
        printJob: {
          findMany: async (input: unknown) => { reads.push(input); return jobs; },
          updateMany: async (input: unknown) => { writes.push(input); return { count }; },
        },
        auditLog: { create: async (input: unknown) => { logs.push(input); } },
      });
      committed = true;
      return result;
    },
  } as never);
  return { service, logs, reads, writes, committed: () => committed };
}

test("queue bulk cancellation is scoped, atomic, and audits previous states without mutating receipts", async () => {
  const { service, logs, reads, writes, committed } = fixture([pending, failed]);
  const ids = [pending.id, failed.id];
  assert.deepEqual(await service.cancelPrintJobs(ids, actor), { ids, count: 2 });
  assert.equal(committed(), true);
  const scope = { branch: { tenantId: "tenant-a" }, branchId: "branch-a" };
  assert.deepEqual(reads, [{
    where: { ...scope, id: { in: ids } },
    select: { id: true, status: true, branchId: true, receiptId: true, updatedAt: true },
  }]);
  assert.deepEqual(writes, [{
    where: { ...scope, OR: [{ id: pending.id, status: "PENDING", updatedAt }, { id: failed.id, status: "DEAD_LETTER", updatedAt }] },
    data: { status: "CANCELLED", leaseToken: null, leaseExpiresAt: null },
  }]);
  assert.deepEqual(logs, [{
    data: {
      tenantId: "tenant-a", userId: "staff-a", action: "PRINT_JOBS_CANCELLED", entity: "PrintJob", entityId: null,
      metadata: { jobs: [
        { id: pending.id, previousStatus: "PENDING", branchId: "branch-a", receiptId: "receipt-a" },
        { id: failed.id, previousStatus: "DEAD_LETTER", branchId: "branch-a", receiptId: "receipt-b" },
      ] },
    },
  }]);
});

test("queue cancellation rejects non-eligible and cross-scope work without writes", async () => {
  for (const status of ["PROCESSING", "SUBMITTED", "PRINTED", "CANCELLED"]) {
    const { service, writes, logs, committed } = fixture([pending, { ...failed, status }]);
    await assert.rejects(service.cancelPrintJobs([pending.id, failed.id], actor), { status: 409 });
    assert.deepEqual(writes, []);
    assert.deepEqual(logs, []);
    assert.equal(committed(), false);
  }
  const { service, writes, logs } = fixture([pending]);
  await assert.rejects(service.cancelPrintJobs([pending.id, "cross-scope-or-missing"], actor), { status: 404 });
  assert.deepEqual(writes, []);
  assert.deepEqual(logs, []);
});

test("if a printer claims any selected job first, cancellation rolls back before audit", async () => {
  const { service, logs, committed } = fixture([pending, failed], 1);
  await assert.rejects(service.cancelPrintJobs([pending.id, failed.id], actor), { status: 409 });
  assert.deepEqual(logs, []);
  assert.equal(committed(), false);
});

test("queue endpoint requires RECEIPT_PRINT and DTO rejects malformed batches", async () => {
  assert.deepEqual(
    Reflect.getMetadata("permissions", ReceiptsController.prototype.cancelPrintJobs),
    [PERMISSIONS.RECEIPT_PRINT],
  );
  for (const ids of [[], ["same", "same"], ["x".repeat(129)], Array.from({ length: 101 }, (_, i) => "id-" + i)]) {
    assert.ok((await validate(Object.assign(new CancelPrintJobsDto(), { ids }))).length);
  }
});

test("print history remains available; queue exclusion is opt-in and explicit status wins", async () => {
  const where: unknown[] = [];
  const service = new ReceiptsService({
    branch: { findUnique: async () => ({ tenantId: "tenant-a" }) },
    receipt: { findMany: async () => [] },
    printJob: { findMany: async (args: { where: unknown }) => { where.push(args.where); return []; } },
  } as never);
  const scope = { branch: { tenantId: "tenant-a" }, branchId: "branch-a" };
  await service.listPrintJobs({ limit: 25 }, actor);
  await service.listPrintJobs({ limit: 25, excludeCancelled: "1" }, actor);
  await service.listPrintJobs({ limit: 25, status: "CANCELLED", excludeCancelled: "1" }, actor);
  assert.deepEqual(where, [scope, { ...scope, status: { not: "CANCELLED" } }, { ...scope, status: "CANCELLED" }]);
});
