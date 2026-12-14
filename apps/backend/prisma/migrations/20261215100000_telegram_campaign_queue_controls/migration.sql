ALTER TABLE "telegram_campaigns"
  ADD COLUMN "cancelledAt" TIMESTAMP(3);

CREATE TABLE "telegram_campaign_queue_controls" (
  "tenantId" TEXT NOT NULL,
  "isPaused" BOOLEAN NOT NULL DEFAULT FALSE,
  "pausedAt" TIMESTAMP(3),
  "pausedById" TEXT,
  "notBefore" TIMESTAMP(3),
  "workerLeaseOwner" TEXT,
  "workerLeaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_campaign_queue_controls_pkey" PRIMARY KEY ("tenantId"),
  CONSTRAINT "telegram_campaign_queue_controls_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX "telegram_campaign_queue_controls_workerLeaseUntil_idx"
  ON "telegram_campaign_queue_controls"("workerLeaseUntil");
