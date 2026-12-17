ALTER TABLE "shifts" ADD COLUMN "adminArchivedAt" TIMESTAMP(3);

ALTER TABLE "orders" ADD COLUMN "adminArchivedByShiftId" TEXT;

CREATE INDEX "orders_adminArchivedByShiftId_idx" ON "orders"("adminArchivedByShiftId");

ALTER TABLE "orders" ADD CONSTRAINT "orders_adminArchivedByShiftId_fkey"
  FOREIGN KEY ("adminArchivedByShiftId") REFERENCES "shifts"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
