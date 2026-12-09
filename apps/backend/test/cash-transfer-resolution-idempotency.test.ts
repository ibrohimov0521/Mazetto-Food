import assert from "node:assert/strict";
import { ConflictException } from "@nestjs/common";
import test from "node:test";
import { validate } from "class-validator";
import { AcceptCashTransferDto } from "../src/modules/shifts/dto/shift.dto";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { ShiftsService } from "../src/modules/shifts/shifts.service";

const cashier: AuthenticatedUser = {
  id: "receiver-user",
  employeeId: "receiver-employee",
  branchId: "branch-a",
  tenantId: "tenant-a",
  membershipId: "membership-a",
  isGlobalScope: false,
  roles: ["CASHIER"],
  permissions: ["CASH_TRANSACTION_CREATE"],
};

function createFixture() {
  let transactionActive = false;
  let ledgerWrites = 0;
  type Evidence = { action: string; tenantId: string; metadata: Record<string, string> };
  const evidence: (Evidence & { id: string })[] = [];
  let record:
    | {
        id: string;
        requestHash: string;
        resourceId: string | undefined;
        resourceType: string | undefined;
        status: "IN_PROGRESS" | "COMPLETED" | "FAILED";
      }
    | undefined;
  let finalTransfer: Record<string, unknown> = {
    id: "transfer-a",
    branchId: "branch-a",
    fromShiftId: "sender-shift",
    toShiftId: "receiver-shift",
    status: "PENDING",
    rejectedAt: null,
    acceptedById: null,
    amount: 2_000,
    fromShift: { employeeId: "sender-employee" },
    toShift: { employeeId: "receiver-employee" },
    allocations: [],
  };
  const readTransfer = () => ({ ...finalTransfer });
  const tx = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    employee: { findFirst: async () => ({ id: "receiver-employee" }) },
    shift: {
      findFirst: async () => ({
        id: "receiver-shift",
        branchId: "branch-a",
        employeeId: "receiver-employee",
        status: "OPEN",
      }),
      findUnique: async () => ({ id: "receiver-shift", status: "OPEN" }),
      findUniqueOrThrow: async () => ({
        id: "sender-shift",
        status: "OPEN",
        branchId: "branch-a",
        employeeId: "sender-employee",
      }),
    },
    $queryRawUnsafe: async () => [{ id: "locked" }],
    auditLog: {
      create: async ({ data }: { data: Evidence }) => {
        assert.equal(transactionActive, true);
        assert.equal(data.tenantId, "tenant-a");
        const row = { ...data, id: `audit-${evidence.length + 1}` };
        evidence.push(row);
        return row;
      },
      findFirst: async ({ where }: {
        where: { id?: string; action: string; AND?: { metadata: { path: [string]; equals: string } }[] };
      }) => where.id
        ? evidence.find((row) => row.id === where.id)
        : evidence.find((row) => row.action === where.action && where.AND?.every(({ metadata }) =>
          row.metadata[metadata.path[0]] === metadata.equals)),
    },
    cashTransaction: {
      create: async () => {
        ledgerWrites += 1;
        return { id: `ledger-${ledgerWrites}` };
      },
    },
    cashTransfer: {
      findFirst: async () => readTransfer(),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        finalTransfer = { ...finalTransfer, ...data };
        return readTransfer();
      },
    },
  };
  const prisma = {
    restaurantTenant: tx.restaurantTenant,
    auditLog: tx.auditLog,
    branch: {
      findFirst: tx.branch.findFirst,
      findUnique: async () => ({ tenantId: "tenant-a" }),
    },
    cashTransfer: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.id, "transfer-a");
        if (where.acceptedById) {
          assert.equal(where.acceptedById, cashier.id);
          assert.deepEqual(where.toShift, {
            is: { employeeId: cashier.employeeId },
          });
        }
        return readTransfer();
      },
    },
    $transaction: async <T>(callback: (database: typeof tx) => Promise<T>) => {
      transactionActive = true;
      try {
        return await callback(tx);
      } finally {
        transactionActive = false;
      }
    },
  };
  const idempotency = {
    start: async (input: { scope: string; requestHash: string }) => {
      if (record) {
        if (record.requestHash !== input.requestHash) {
          throw new ConflictException(
            "Idempotency key was already used with a different request",
          );
        }
        if (record.status === "COMPLETED") {
          return { kind: "REPLAY" as const, record };
        }
        throw new ConflictException("The same request is still in progress");
      }
      assert.ok(input.scope.includes(cashier.id));
      record = {
        id: "resolution-idem-a",
        requestHash: input.requestHash,
        resourceId: undefined,
        resourceType: undefined,
        status: "IN_PROGRESS",
      };
      return { kind: "CLAIMED" as const, record };
    },
    complete: async (
      id: string,
      result: {
        requestHash: string;
        resourceId?: string;
        resourceType?: string;
      },
      database: typeof tx,
    ) => {
      assert.equal(transactionActive, true);
      assert.equal(database, tx);
      assert.equal(id, "resolution-idem-a");
      assert.ok(record);
      record.status = "COMPLETED";
      record.requestHash = result.requestHash;
      record.resourceId = result.resourceId;
      record.resourceType = result.resourceType;
    },
    fail: async () => {
      if (record) record.status = "FAILED";
    },
  };
  const service = new ShiftsService(prisma as never, idempotency as never);
  return {
    service,
    evidence,
    get auditWrites() {
      return evidence.length;
    },
    get status() {
      return finalTransfer.status;
    },
    get ledgerWrites() {
      return ledgerWrites;
    },
    get transactionActive() {
      return transactionActive;
    },
  };
}

test("cash transfer acceptance replay creates only one receiver ledger row", async () => {
  const fixture = createFixture();
  const context = {
    idempotencyKey: "accept-transfer-key-a",
    correlationId: "accept-transfer-request-a",
  };

  const first = await fixture.service.acceptCashTransfer(
    "transfer-a",
    cashier,
    context,
  );
  const replay = await fixture.service.acceptCashTransfer(
    "transfer-a",
    cashier,
    context,
  );

  assert.equal(first.status, "ACCEPTED");
  assert.deepEqual(replay, first);
  assert.equal(fixture.ledgerWrites, 1);
  assert.equal(fixture.transactionActive, false);
});

test("cash transfer rejection replay creates only one source refund ledger row", async () => {
  const fixture = createFixture();
  const context = {
    idempotencyKey: "reject-transfer-key-a",
    correlationId: "reject-transfer-request-a",
  };

  const first = await fixture.service.rejectCashTransfer(
    "transfer-a",
    "Summani qayta sanash kerak",
    cashier,
    context,
  );
  const replay = await fixture.service.rejectCashTransfer(
    "transfer-a",
    "Summani qayta sanash kerak",
    cashier,
    context,
  );

  assert.equal(first.status, "REJECTED");
  assert.deepEqual(replay, first);
  assert.equal(fixture.ledgerWrites, 1);
  assert.equal(fixture.transactionActive, false);

  await assert.rejects(
    fixture.service.rejectCashTransfer(
      "transfer-a",
      "Boshqa sabab",
      cashier,
      context,
    ),
    /different request/,
  );
  assert.equal(fixture.ledgerWrites, 1);
});

test("checked cash handover records count and ledger only once", async () => {
  const fixture = createFixture();
  const context = { idempotencyKey: "checked-transfer-a", countedAmount: 2000 };
  const first = await fixture.service.acceptCashTransfer("transfer-a", cashier, context);
  const replay = await fixture.service.acceptCashTransfer("transfer-a", cashier, context);
  assert.deepEqual(first, replay);
  await assert.rejects(fixture.service.acceptCashTransfer("transfer-a", cashier, { ...context, countedAmount: 2001 }), /different request/);
  assert.equal(fixture.ledgerWrites, 1);
  assert.equal(fixture.auditWrites, 1);
});

test("shortage, overage and zero are not posted and leave the handover pending", async () => {
  for (const [countedAmount, error] of [[0, /Kamomad/], [1999.99, /Kamomad/], [2000.01, /Ortiqcha/]] as const) {
    const fixture = createFixture();
    await assert.rejects(fixture.service.acceptCashTransfer("transfer-a", cashier, { countedAmount }), error);
    assert.equal(fixture.ledgerWrites, 0);
    assert.equal(fixture.auditWrites, 1);
    const [row] = fixture.evidence;
    assert.ok(row);
    assert.equal(row.action, countedAmount > 2000
      ? "CASH_TRANSFER_COUNT_OVERAGE" : "CASH_TRANSFER_COUNT_SHORTAGE");
    assert.equal(row.metadata.countedAmount, countedAmount.toFixed(2));
    assert.equal(row.metadata.varianceAmount, (countedAmount - 2000).toFixed(2));
    await assert.rejects(fixture.service.acceptCashTransfer("transfer-a", cashier, { countedAmount }), error);
    assert.equal(fixture.auditWrites, 1);
    assert.equal(fixture.status, "PENDING");
    await fixture.service.acceptCashTransfer("transfer-a", cashier, { countedAmount: 2000 });
    assert.equal(fixture.ledgerWrites, 1);
  }
});

test("keyed mismatch replay returns the same rejection without duplicating evidence", async () => {
  const fixture = createFixture();
  const context = { idempotencyKey: "variance-transfer-a", countedAmount: 2000.01 };
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(fixture.service.acceptCashTransfer("transfer-a", cashier, context), /Ortiqcha/);
  }
  await assert.rejects(
    fixture.service.acceptCashTransfer("transfer-a", cashier, { ...context, countedAmount: 2000 }),
    /different request/,
  );
  assert.equal(fixture.auditWrites, 1);
  assert.equal(fixture.status, "PENDING");
  assert.equal(fixture.ledgerWrites, 0);
});

test("an explicit variance report confirms evidence but never accepts cash", async () => {
  const fixture = createFixture();
  await assert.rejects(fixture.service.acceptCashTransfer("transfer-a", cashier, {
    countedAmount: 2000, recordVarianceOnly: true,
  }), /Sanalgan summa mos/);
  assert.equal(fixture.ledgerWrites, 0);
  assert.equal(fixture.auditWrites, 0);
  const context = { idempotencyKey: "report-transfer-a", countedAmount: 1999.99, recordVarianceOnly: true };
  const result = await fixture.service.acceptCashTransfer("transfer-a", cashier, context);
  assert.deepEqual(result, { id: "transfer-a", status: "PENDING", varianceRecorded: true });
  assert.deepEqual(await fixture.service.acceptCashTransfer("transfer-a", cashier, context), result);
  assert.equal(fixture.ledgerWrites, 0);
  assert.equal(fixture.auditWrites, 1);
});

test("optional counted handover amount rejects malformed explicit values", async () => {
  const dto = new AcceptCashTransferDto();
  assert.deepEqual(await validate(dto), []);
  for (const countedAmount of [null, "2000", -1, 0.001, Infinity, 10_000_000_000]) {
    assert.ok((await validate(Object.assign(new AcceptCashTransferDto(), { countedAmount }))).length > 0);
  }
  assert.deepEqual(await validate(Object.assign(new AcceptCashTransferDto(), { countedAmount: 0 })), []);
});
