import * as assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma } from "@prisma/client";
import {
  withBranchCommerceWrite,
  withCommerceConflictRetry,
} from "../src/modules/orders/commerce-write-admission";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function serializationFailure() {
  return new Prisma.PrismaClientKnownRequestError("transaction rolled back", {
    code: "P2034",
    clientVersion: "test",
  });
}

test("same branch writes wait before opening transactions; an independent branch proceeds", async () => {
  const first = deferred();
  const middle = deferred();
  const seen: string[] = [];
  const inFlight = withBranchCommerceWrite("branch-a", async () => {
    seen.push("A1");
    await first.promise;
  });
  const failed = withBranchCommerceWrite("branch-a", async () => {
    seen.push("A2");
    await middle.promise;
    throw new Error("transaction failed");
  });
  const failure = assert.rejects(failed, /transaction failed/);
  const last = withBranchCommerceWrite("branch-a", async () => {
    seen.push("A3");
  });
  await withBranchCommerceWrite("branch-b", async () => {
    seen.push("B");
  });
  assert.deepEqual(seen, ["A1", "B"]);
  first.resolve();
  await inFlight;
  assert.deepEqual(seen, ["A1", "B", "A2"]);
  middle.resolve();
  await Promise.all([failure, last]);
  assert.deepEqual(seen, ["A1", "B", "A2", "A3"]);
});

test("overflow rejects without opening a transaction and leaves earlier writes queued", async () => {
  const blocker = deferred();
  const active = withBranchCommerceWrite("full-branch", () => blocker.promise);
  const earlier = Array.from({ length: 64 }, (_, i) =>
    withBranchCommerceWrite("full-branch", async () => i),
  );
  await assert.rejects(
    withBranchCommerceWrite("full-branch", async () =>
      assert.fail("must not enter"),
    ),
    {
      status: 500,
      response: {
        error: "COMMERCE_WRITE_BUSY",
        details: { retryable: true },
        message:
          "Buyurtmalar navbati band. Bir ozdan keyin shu amalni qayta urinib ko'ring.",
      },
    },
  );
  blocker.resolve();
  await active;
  assert.deepEqual(
    await Promise.all(earlier),
    Array.from({ length: 64 }, (_, i) => i),
  );
});

test("retry only known rollback errors; do not repeat unknown failures", async () => {
  let attempts = 0;
  assert.equal(
    await withCommerceConflictRetry(async () => {
      if (++attempts < 3) throw serializationFailure();
      return "committed";
    }),
    "committed",
  );
  assert.equal(attempts, 3);

  const unrelated = new Error("database connectivity lost");
  await assert.rejects(
    withCommerceConflictRetry(async () => {
      attempts++;
      throw unrelated;
    }),
    (error) => error === unrelated,
  );
  assert.equal(attempts, 4);
});
