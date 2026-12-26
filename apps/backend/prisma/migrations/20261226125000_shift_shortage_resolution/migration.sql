BEGIN;
CREATE TABLE "shift_shortage_resolutions" (
  "id" TEXT NOT NULL,
  "sourceShiftId" TEXT NOT NULL,
  "receivingShiftId" TEXT,
  "cashTransactionId" TEXT,
  "actorId" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shift_shortage_resolutions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shift_shortage_resolutions_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "shift_shortage_resolutions_kind_check" CHECK (
    ("kind" = 'CASH_RECEIVED' AND "receivingShiftId" IS NOT NULL AND "cashTransactionId" IS NOT NULL AND "receivingShiftId" <> "sourceShiftId")
    OR ("kind" = 'ACCOUNTING_ERROR' AND "receivingShiftId" IS NULL AND "cashTransactionId" IS NULL)
  ),
  CONSTRAINT "shift_shortage_resolutions_sourceShiftId_fkey" FOREIGN KEY ("sourceShiftId") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_shortage_resolutions_receivingShiftId_fkey" FOREIGN KEY ("receivingShiftId") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_shortage_resolutions_cashTransactionId_fkey" FOREIGN KEY ("cashTransactionId") REFERENCES "cash_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "shift_shortage_resolutions_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "shift_shortage_resolutions_cashTransactionId_key" ON "shift_shortage_resolutions"("cashTransactionId");
CREATE UNIQUE INDEX "shift_shortage_resolutions_sourceShiftId_requestKey_key" ON "shift_shortage_resolutions"("sourceShiftId","requestKey");
CREATE INDEX "shift_shortage_resolutions_sourceShiftId_createdAt_idx" ON "shift_shortage_resolutions"("sourceShiftId","createdAt");
CREATE INDEX "shift_shortage_resolutions_receivingShiftId_idx" ON "shift_shortage_resolutions"("receivingShiftId");
-- Preserve evidence; application has no UPDATE/DELETE route.
COMMIT;
