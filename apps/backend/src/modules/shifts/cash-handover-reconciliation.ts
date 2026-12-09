/**
 * Staged contract only. This module is deliberately not called by the existing
 * handover endpoints. Recording a proposal is not posting a ledger movement.
 */
export const CASH_HANDOVER_CURRENCY = "UZS" as const;

export type MoneyInMinorUnits = Readonly<{
  currency: string;
  minorUnits: number;
}>;

export type HandoverReconciliation = Readonly<{
  currency: typeof CASH_HANDOVER_CURRENCY;
  kind: "MATCH" | "SHORTAGE" | "OVERAGE";
  declaredMinor: number;
  physicalReceivedMinor: number;
  matchedDeclaredMinor: number;
  shortageUnderReviewMinor: number;
  unassignedSuspenseMinor: number;
  varianceMinor: number;
}>;

function normalizeMoney(
  input: MoneyInMinorUnits,
  minimum: number,
): MoneyInMinorUnits {
  if (input.currency !== CASH_HANDOVER_CURRENCY) {
    throw new RangeError("Cash handover requires UZS for both sides");
  }
  if (!Number.isSafeInteger(input.minorUnits) || input.minorUnits < minimum) {
    throw new RangeError("Cash amount must be a valid integer in minor units");
  }
  return {
    currency: CASH_HANDOVER_CURRENCY,
    minorUnits: input.minorUnits === 0 ? 0 : input.minorUnits,
  };
}

export function calculateCashHandoverReconciliation(
  declared: MoneyInMinorUnits,
  received: MoneyInMinorUnits,
): HandoverReconciliation {
  const declaredMinor = normalizeMoney(declared, 1).minorUnits;
  const physicalReceivedMinor = normalizeMoney(received, 0).minorUnits;
  const varianceMinor = physicalReceivedMinor - declaredMinor;
  return {
    currency: CASH_HANDOVER_CURRENCY,
    kind: varianceMinor === 0 ? "MATCH" : varianceMinor < 0 ? "SHORTAGE" : "OVERAGE",
    declaredMinor,
    physicalReceivedMinor,
    matchedDeclaredMinor: Math.min(declaredMinor, physicalReceivedMinor),
    shortageUnderReviewMinor: varianceMinor < 0 ? -varianceMinor : 0,
    unassignedSuspenseMinor: varianceMinor > 0 ? varianceMinor : 0,
    varianceMinor,
  };
}

export type HandoverProposalScope = Readonly<{
  transferId: string;
  senderId: string;
  receiverId: string;
}>;

/** Produced by the authorizing caller, not by a client request body. */
export type HandoverActor = Readonly<{
  employeeId: string;
  role: "EMPLOYEE" | "MANAGER";
}>;

export type HandoverIntent =
  | Readonly<{
      kind: "DECLARE" | "COUNT";
      intentId: string;
      amount: MoneyInMinorUnits;
    }>
  | Readonly<{
      kind: "REQUEST_RECOUNT" | "RECORD_REVIEW";
      intentId: string;
      note: string;
    }>;

export type HandoverProposalEvent = HandoverIntent & Readonly<{ actorId: string }>;

export type HandoverProposalLog = Readonly<{
  scope: HandoverProposalScope;
  events: readonly HandoverProposalEvent[];
}>;

export type HandoverProposalState = Readonly<{
  status:
    | "AWAITING_DECLARATION"
    | "AWAITING_RECEIVER_COUNT"
    | "AWAITING_MANAGER_REVIEW"
    | "AWAITING_RECEIVER_RECOUNT"
    | "MATCH_RECORDED"
    | "VARIANCE_REVIEW_RECORDED";
  reconciliation: HandoverReconciliation | null;
}>;

function boundedText(value: string, maxLength: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new RangeError("A valid handover identifier or review note is required");
  }
  return normalized;
}

export function createCashHandoverProposal(
  scope: HandoverProposalScope,
): HandoverProposalLog {
  const normalizedScope = {
    transferId: boundedText(scope.transferId, 128),
    senderId: boundedText(scope.senderId, 128),
    receiverId: boundedText(scope.receiverId, 128),
  };
  if (normalizedScope.senderId === normalizedScope.receiverId) {
    throw new Error("Sender and receiver must be different employees");
  }
  return { scope: normalizedScope, events: [] };
}

/** Only validated events from this proposal contract may be projected. */
export function readCashHandoverProposal(
  log: HandoverProposalLog,
): HandoverProposalState {
  const declaration = log.events.find((event) => event.kind === "DECLARE");
  if (!declaration || !("amount" in declaration)) {
    return { status: "AWAITING_DECLARATION", reconciliation: null };
  }

  let state: HandoverProposalState = {
    status: "AWAITING_RECEIVER_COUNT",
    reconciliation: null,
  };
  let hadVariance = false;
  for (const event of log.events) {
    if (event.kind === "COUNT" && "amount" in event) {
      const reconciliation = calculateCashHandoverReconciliation(
        declaration.amount,
        event.amount,
      );
      hadVariance ||= reconciliation.kind !== "MATCH";
      state = {
        status: hadVariance ? "AWAITING_MANAGER_REVIEW" : "MATCH_RECORDED",
        reconciliation,
      };
    } else if (event.kind === "REQUEST_RECOUNT") {
      state = { ...state, status: "AWAITING_RECEIVER_RECOUNT" };
    } else if (event.kind === "RECORD_REVIEW") {
      state = { ...state, status: "VARIANCE_REVIEW_RECORDED" };
    }
  }
  return state;
}

function canRecordIntent(
  scope: HandoverProposalScope,
  actor: HandoverActor,
  kind: HandoverIntent["kind"],
): boolean {
  if (kind === "DECLARE") return actor.employeeId === scope.senderId;
  if (kind === "COUNT") return actor.employeeId === scope.receiverId;
  return (
    actor.role === "MANAGER" &&
    actor.employeeId !== scope.senderId &&
    actor.employeeId !== scope.receiverId
  );
}

function normalizeIntent(intent: HandoverIntent): HandoverIntent {
  const intentId = boundedText(intent.intentId, 128);
  if ("amount" in intent) {
    return {
      kind: intent.kind,
      intentId,
      amount: normalizeMoney(intent.amount, intent.kind === "DECLARE" ? 1 : 0),
    };
  }
  return {
    kind: intent.kind,
    intentId,
    note: boundedText(intent.note, 500),
  };
}

function sameIntent(left: HandoverIntent, right: HandoverIntent): boolean {
  if (left.kind !== right.kind) return false;
  if ("amount" in left && "amount" in right) {
    return (
      left.amount.currency === right.amount.currency &&
      left.amount.minorUnits === right.amount.minorUnits
    );
  }
  return "note" in left && "note" in right && left.note === right.note;
}

export function appendCashHandoverIntent(
  log: HandoverProposalLog,
  actor: HandoverActor,
  intent: HandoverIntent,
): HandoverProposalLog {
  const actorId = boundedText(actor.employeeId, 128);
  if (!canRecordIntent(log.scope, { ...actor, employeeId: actorId }, intent.kind)) {
    throw new Error("Handover actor cannot record this step");
  }
  const normalized = normalizeIntent(intent);
  const existing = log.events.find(
    (event) => event.intentId === normalized.intentId && event.actorId === actorId,
  );
  if (existing) {
    if (!sameIntent(existing, normalized)) {
      throw new Error("Handover intent key reused with different data");
    }
    return log;
  }

  const { status } = readCashHandoverProposal(log);
  const permitted =
    (normalized.kind === "DECLARE" && status === "AWAITING_DECLARATION") ||
    (normalized.kind === "COUNT" &&
      (status === "AWAITING_RECEIVER_COUNT" || status === "AWAITING_RECEIVER_RECOUNT")) ||
    ((normalized.kind === "REQUEST_RECOUNT" || normalized.kind === "RECORD_REVIEW") &&
      status === "AWAITING_MANAGER_REVIEW");
  if (!permitted) throw new Error("Handover proposal is not awaiting this step");

  return {
    scope: log.scope,
    events: [...log.events, { ...normalized, actorId }],
  };
}
