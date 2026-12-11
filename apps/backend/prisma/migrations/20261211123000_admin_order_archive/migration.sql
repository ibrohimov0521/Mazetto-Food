ALTER TABLE "orders"
  ADD COLUMN "adminArchivedAt" TIMESTAMP(3),
  ADD COLUMN "adminArchivedByUserId" TEXT;
