import assert from "node:assert/strict";
import test from "node:test";
import {
  appendCashHandoverIntent,
  calculateCashHandoverReconciliation,
  createCashHandoverProposal,
  readCashHandoverProposal,
  type HandoverActor,
} from "../src/modules/shifts/cash-handover-reconciliation";

const uzs = (minorUnits: number) => ({ currency: "UZS", minorUnits });
const sender = { employeeId: "sender", role: "EMPLOYEE" } as const;
const receiver = { employeeId: "receiver", role: "EMPLOYEE" } as const;
const manager = { employeeId: "manager", role: "MANAGER" } as const;

function createLog() {
  return createCashHandoverProposal({
    transferId: "cash-transfer",
    senderId: sender.employeeId,
    receiverId: receiver.employeeId,
  });
}

const declaration = { kind: "DECLARE", intentId: "shared-key", amount: uzs(1_000_000) } as const;
const receive = (amount: number) => ({
  kind: "COUNT",
  intentId: "shared-key",
  amount: uzs(amount),
} as const);

test("shortage shows physically received and an unresolved shortfall", () => {
  assert.deepEqual(calculateCashHandoverReconciliation(uzs(1_000_000), uzs(980_000)), {
    currency: "UZS",
    kind: "SHORTAGE",
    declaredMinor: 1_000_000,
    physicalReceivedMinor: 980_000,
    matchedDeclaredMinor: 980_000,
    shortageUnderReviewMinor: 20_000,
    unassignedSuspenseMinor: 0,
    varianceMinor: -20_000,
  });
});

test("overage remains physical cash but is not attributed to declared funds", () => {
  assert.deepEqual(calculateCashHandoverReconciliation(uzs(1_000_000), uzs(1_015_000)), {
    currency: "UZS",
    kind: "OVERAGE",
    declaredMinor: 1_000_000,
    physicalReceivedMinor: 1_015_000,
    matchedDeclaredMinor: 1_000_000,
    shortageUnderReviewMinor: 0,
    unassignedSuspenseMinor: 15_000,
    varianceMinor: 15_000,
  });
});

test("equal declaration and count have no shortage or suspense", () => {
  const result = calculateCashHandoverReconciliation(uzs(1_000_000), uzs(1_000_000));
  assert.equal(result.kind, "MATCH");
  assert.equal(result.varianceMinor, 0);
  assert.equal(result.physicalReceivedMinor, result.matchedDeclaredMinor);
  assert.equal(result.shortageUnderReviewMinor, 0);
  assert.equal(result.unassignedSuspenseMinor, 0);
});

test("zero counted cash is a complete shortage, not an absent count", () => {
  const result = calculateCashHandoverReconciliation(uzs(1_000_000), uzs(0));
  assert.equal(result.kind, "SHORTAGE");
  assert.equal(result.physicalReceivedMinor, 0);
  assert.equal(result.shortageUnderReviewMinor, 1_000_000);
});

test("reject other currencies, invalid declarations and impossible counts", () => {
  assert.throws(
    () => calculateCashHandoverReconciliation(uzs(10), { currency: "USD", minorUnits: 10 }),
    RangeError,
  );
  assert.throws(
    () => calculateCashHandoverReconciliation({ currency: "USD", minorUnits: 10 }, uzs(10)),
    RangeError,
  );
  assert.throws(() => calculateCashHandoverReconciliation(uzs(0), uzs(0)), RangeError);
  for (const value of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => calculateCashHandoverReconciliation(uzs(value), uzs(0)), RangeError);
    assert.throws(() => calculateCashHandoverReconciliation(uzs(1), uzs(value)), RangeError);
  }
  const largest = calculateCashHandoverReconciliation(uzs(Number.MAX_SAFE_INTEGER), uzs(0));
  assert.equal(largest.varianceMinor, -Number.MAX_SAFE_INTEGER);
});

test("sender and receiver intent keys are independently scoped and exact replays append nothing", () => {
  const initial = createLog();
  assert.equal(readCashHandoverProposal(initial).status, "AWAITING_DECLARATION");
  assert.throws(() => appendCashHandoverIntent(initial, receiver, receive(1_000_000)), /not awaiting/);
  const declared = appendCashHandoverIntent(initial, sender, declaration);
  assert.equal(initial.events.length, 0);
  assert.equal(readCashHandoverProposal(declared).status, "AWAITING_RECEIVER_COUNT");

  const count = receive(1_000_000);
  const recorded = appendCashHandoverIntent(declared, receiver, count);
  assert.equal(declared.events.length, 1);
  assert.equal(recorded.events.length, 2);
  assert.deepEqual(recorded.events.map(({ actorId }) => actorId), ["sender", "receiver"]);
  assert.equal(readCashHandoverProposal(recorded).status, "MATCH_RECORDED");
  assert.equal(appendCashHandoverIntent(recorded, sender, declaration), recorded);
  assert.equal(appendCashHandoverIntent(recorded, receiver, count), recorded);
  assert.throws(
    () => appendCashHandoverIntent(recorded, sender, { ...declaration, amount: uzs(2_000_000) }),
    /key reused/,
  );
  assert.throws(() => appendCashHandoverIntent(recorded, receiver, receive(980_000)), /key reused/);
  assert.throws(
    () => appendCashHandoverIntent(recorded, receiver, { ...count, intentId: "second-count" }),
    /not awaiting/,
  );
});

test("unassigned parties, self-review and blank manager notes cannot progress", () => {
  assert.throws(
    () => createCashHandoverProposal({ transferId: "self", senderId: "same", receiverId: " same " }),
    /different employees/,
  );
  const initial = createLog();
  const outsider = { employeeId: "other", role: "EMPLOYEE" } as const;
  assert.throws(() => appendCashHandoverIntent(initial, outsider, declaration), /actor cannot/);
  const declared = appendCashHandoverIntent(initial, sender, declaration);
  assert.throws(() => appendCashHandoverIntent(declared, sender, receive(980_000)), /actor cannot/);
  assert.throws(() => appendCashHandoverIntent(declared, outsider, receive(980_000)), /actor cannot/);
  const shortage = appendCashHandoverIntent(declared, receiver, receive(980_000));
  const review = { kind: "RECORD_REVIEW", intentId: "review", note: "Witnessed" } as const;
  const managerSender: HandoverActor = { ...sender, role: "MANAGER" };
  assert.throws(() => appendCashHandoverIntent(shortage, outsider, review), /actor cannot/);
  assert.throws(() => appendCashHandoverIntent(shortage, managerSender, review), /actor cannot/);
  assert.throws(
    () => appendCashHandoverIntent(shortage, manager, { ...review, note: " " }),
    /review note/,
  );
});

test("recount appends evidence and original variance still requires independent review", () => {
  const initial = createLog();
  const declared = appendCashHandoverIntent(initial, sender, declaration);
  const shortage = appendCashHandoverIntent(declared, receiver, receive(980_000));
  assert.equal(readCashHandoverProposal(shortage).status, "AWAITING_MANAGER_REVIEW");

  const recount = { kind: "REQUEST_RECOUNT", intentId: "recount", note: "Recount with witness" } as const;
  const awaiting = appendCashHandoverIntent(shortage, manager, recount);
  assert.equal(readCashHandoverProposal(awaiting).status, "AWAITING_RECEIVER_RECOUNT");
  assert.equal(readCashHandoverProposal(awaiting).reconciliation?.physicalReceivedMinor, 980_000);
  assert.equal(appendCashHandoverIntent(awaiting, manager, recount), awaiting);

  const fixed = appendCashHandoverIntent(awaiting, receiver, {
    kind: "COUNT",
    intentId: "second-measurement",
    amount: uzs(1_000_000),
  });
  assert.equal(readCashHandoverProposal(fixed).reconciliation?.kind, "MATCH");
  assert.equal(readCashHandoverProposal(fixed).status, "AWAITING_MANAGER_REVIEW");
  assert.equal(fixed.events[1], shortage.events[1]);

  const review = { kind: "RECORD_REVIEW", intentId: "review", note: "Count verified again" } as const;
  const reviewed = appendCashHandoverIntent(fixed, manager, review);
  assert.equal(reviewed.events.length, 5);
  assert.equal(readCashHandoverProposal(reviewed).status, "VARIANCE_REVIEW_RECORDED");
  assert.equal(appendCashHandoverIntent(reviewed, manager, review), reviewed);
  assert.throws(
    () => appendCashHandoverIntent(reviewed, manager, { ...review, note: "Changed the finding" }),
    /key reused/,
  );
  assert.throws(
    () => appendCashHandoverIntent(reviewed, manager, { ...recount, intentId: "late-recount" }),
    /not awaiting/,
  );
});

test("manager can record review of a remaining overage without settling it", () => {
  const declared = appendCashHandoverIntent(createLog(), sender, declaration);
  const overage = appendCashHandoverIntent(declared, receiver, receive(1_015_000));
  const checked = appendCashHandoverIntent(overage, manager, {
    kind: "RECORD_REVIEW",
    intentId: "count-checked",
    note: "Source of the overage is still unknown",
  });
  assert.equal(readCashHandoverProposal(checked).status, "VARIANCE_REVIEW_RECORDED");
  assert.deepEqual(
    readCashHandoverProposal(checked).reconciliation,
    readCashHandoverProposal(overage).reconciliation,
  );
});
