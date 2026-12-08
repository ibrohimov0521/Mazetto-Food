BEGIN;

-- CreateEnum
CREATE TYPE "AttendanceAction" AS ENUM ('START', 'BREAK', 'RESUME', 'END');

-- CreateTable
CREATE TABLE "attendance_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "action" "AttendanceAction" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "attendance_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attendance_events_positive_sequence" CHECK ("sequence" > 0)
);

-- CreateIndex
CREATE INDEX "attendance_events_tenantId_branchId_employeeId_sequence_idx" ON "attendance_events"("tenantId", "branchId", "employeeId", "sequence");

-- CreateIndex
CREATE INDEX "attendance_events_employeeId_idx" ON "attendance_events"("employeeId");

-- CreateIndex
CREATE INDEX "attendance_events_branchId_idx" ON "attendance_events"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_events_tenantId_employeeId_sequence_key" ON "attendance_events"("tenantId", "employeeId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_events_tenantId_employeeId_idempotencyKey_key" ON "attendance_events"("tenantId", "employeeId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
