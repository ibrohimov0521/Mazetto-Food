CREATE TABLE "receipt_archives" (
  "receiptId" TEXT NOT NULL,
  "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedByUserId" TEXT NOT NULL,
  CONSTRAINT "receipt_archives_pkey" PRIMARY KEY ("receiptId"),
  CONSTRAINT "receipt_archives_receiptId_fkey" FOREIGN KEY ("receiptId")
    REFERENCES "receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
