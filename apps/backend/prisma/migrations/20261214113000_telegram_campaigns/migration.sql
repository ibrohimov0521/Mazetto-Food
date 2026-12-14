ALTER TABLE "telegram_bot_users"
  ADD COLUMN "marketingOptIn" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "marketingPreferenceMessageId" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "telegram_bot_users_tenant_marketing_idx"
  ON "telegram_bot_users" ("tenantId","marketingOptIn","lastSeenAt");

CREATE TABLE "telegram_campaigns" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL REFERENCES "restaurant_tenants"("id") ON DELETE CASCADE,
  "createdById" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "telegramFileId" TEXT,
  "body" TEXT NOT NULL,
  "attachment" BYTEA,
  "fileName" TEXT,
  "mimeType" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_campaigns_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_campaigns_tenantId_requestId_key" ON "telegram_campaigns" ("tenantId","requestId");
CREATE INDEX "telegram_campaigns_tenantId_createdAt_idx" ON "telegram_campaigns" ("tenantId","createdAt");

CREATE TABLE "telegram_campaign_deliveries" (
  "campaignId" TEXT NOT NULL REFERENCES "telegram_campaigns"("id") ON DELETE CASCADE,
  "botUserId" TEXT NOT NULL REFERENCES "telegram_bot_users"("id") ON DELETE CASCADE,
  "state" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseUntil" TIMESTAMP(3),
  CONSTRAINT "telegram_campaign_deliveries_pkey" PRIMARY KEY ("campaignId","botUserId")
);
CREATE INDEX "telegram_campaign_deliveries_state_scheduledAt_idx" ON "telegram_campaign_deliveries" ("state","scheduledAt");
CREATE INDEX "telegram_campaign_deliveries_state_leaseUntil_idx" ON "telegram_campaign_deliveries" ("state","leaseUntil");
CREATE INDEX "telegram_campaign_deliveries_botUserId_idx" ON "telegram_campaign_deliveries" ("botUserId");
