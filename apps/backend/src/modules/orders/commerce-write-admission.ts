import { InternalServerErrorException } from "@nestjs/common";
import { setTimeout as delay } from "node:timers/promises";
import { isRetryableTransactionConflict } from "./order-rules";

const maxQueuedPerBranch = 64;
const maxQueueWaitMs = 8_000;
const maxAttempts = 12;
const maxRetryWindowMs = 5_000;

function commerceWriteBusy() {
  // Installed Desktop versions treat HTTP 503 as offline and would divert a
  // fresh checkout to the offline queue; 409 would park an existing outbox
  // request as unrecoverable. This retryable 5xx keeps the original key.
  return new InternalServerErrorException({
    error: "COMMERCE_WRITE_BUSY",
    message:
      "Buyurtmalar navbati band. Bir ozdan keyin shu amalni qayta urinib ko'ring.",
    details: { retryable: true },
  });
}

type Waiter = {
  enter: () => void;
};

const queues = new Map<string, Waiter[]>();

/**
 * Put admission before Prisma opens a transaction, so same-branch requests do
 * not take pool connections or Serializable snapshots while waiting for the
 * previous checkout. Scope only writers that contend on the order branch
 * revision/shift rows; different branches are independent. The DB still
 * protects every write across separate API workers.
 */
export async function withBranchCommerceWrite<T>(
  branchId: string,
  execute: () => Promise<T>,
): Promise<T> {
  let queue = queues.get(branchId);
  if (!queue) {
    queue = [];
    queues.set(branchId, queue);
  } else {
    const pending = queue;
    if (pending.length >= maxQueuedPerBranch) throw commerceWriteBusy();
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        enter: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        const index = pending.indexOf(waiter);
        if (index >= 0) pending.splice(index, 1);
        reject(commerceWriteBusy());
      }, maxQueueWaitMs);
      pending.push(waiter);
    });
  }

  try {
    return await execute();
  } finally {
    const next = queue.shift();
    if (next) next.enter();
    else queues.delete(branchId);
  }
}

/**
 * Retry only database errors which guarantee rollback. Each retry acquires a
 * fresh snapshot, with a bounded wait and jitter for independent workers and
 * other writers. Never pass network/spool work or an owned outer transaction.
 */
export async function withCommerceConflictRetry<T>(
  execute: () => Promise<T>,
): Promise<T> {
  const startedAt = performance.now();
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await execute();
    } catch (error) {
      if (!isRetryableTransactionConflict(error)) throw error;

      const ceiling = Math.min(25 * 2 ** attempt, 300);
      const wait = Math.floor(ceiling / 2 + (Math.random() * ceiling) / 2);
      if (
        attempt + 1 >= maxAttempts ||
        performance.now() - startedAt + wait > maxRetryWindowMs
      ) {
        throw commerceWriteBusy();
      }
      await delay(wait);
    }
  }
}
