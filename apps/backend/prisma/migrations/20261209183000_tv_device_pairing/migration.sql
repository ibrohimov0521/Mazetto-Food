-- Retire only Mazetto Food's legacy staff-TV roles and sessions. Other
-- tenants, unrelated roles, user IDs, employees, orders and audit stay intact.
UPDATE "sessions" AS s
SET "revokedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
WHERE s."revokedAt" IS NULL AND EXISTS (
  SELECT 1 FROM "tenant_memberships" m
  WHERE m."id" = s."membershipId" AND m."tenantId" = 'tenant_mazetto_food'
    AND EXISTS (SELECT 1 FROM "tenant_membership_roles" t JOIN "roles" r ON r."id" = t."roleId"
                WHERE t."membershipId" = m."id" AND r."code" = 'KITCHEN_TV')
    AND NOT EXISTS (SELECT 1 FROM "tenant_membership_roles" t JOIN "roles" r ON r."id" = t."roleId"
                    WHERE t."membershipId" = m."id" AND r."isActive" AND r."code" <> 'KITCHEN_TV'
                      AND left(r."code", 9) <> 'PLATFORM_')
);
-- Keep every historical relationship, but deactivate standalone TV logins.
-- A mixed staff membership must retain its own login and unrelated roles.
UPDATE "tenant_memberships" AS m
SET "status" = 'SUSPENDED', "updatedAt" = CURRENT_TIMESTAMP
WHERE m."tenantId" = 'tenant_mazetto_food'
  AND EXISTS (SELECT 1 FROM "tenant_membership_roles" t JOIN "roles" r ON r."id" = t."roleId"
              WHERE t."membershipId" = m."id" AND r."code" = 'KITCHEN_TV')
  AND NOT EXISTS (SELECT 1 FROM "tenant_membership_roles" t JOIN "roles" r ON r."id" = t."roleId"
                  WHERE t."membershipId" = m."id" AND r."isActive" AND r."code" <> 'KITCHEN_TV'
                    AND left(r."code", 9) <> 'PLATFORM_');
DELETE FROM "tenant_membership_roles" t USING "tenant_memberships" m, "roles" r
WHERE t."membershipId" = m."id" AND t."roleId" = r."id"
  AND m."tenantId" = 'tenant_mazetto_food' AND r."code" = 'KITCHEN_TV';

-- Shared legacy user_roles were never tenant-scoped. Only remove them for
-- Mazetto-only users, never from a user who has another restaurant membership.
DELETE FROM "user_roles" u USING "roles" r
WHERE u."roleId" = r."id" AND r."code" = 'KITCHEN_TV'
  AND EXISTS (SELECT 1 FROM "tenant_memberships" m WHERE m."userId" = u."userId" AND m."tenantId" = 'tenant_mazetto_food')
  AND NOT EXISTS (SELECT 1 FROM "tenant_memberships" m WHERE m."userId" = u."userId" AND m."tenantId" <> 'tenant_mazetto_food');
DELETE FROM "roles" r WHERE r."code" = 'KITCHEN_TV'
  AND NOT EXISTS (SELECT 1 FROM "tenant_membership_roles" t WHERE t."roleId" = r."id")
  AND NOT EXISTS (SELECT 1 FROM "user_roles" u WHERE u."roleId" = r."id");
DELETE FROM "settings" WHERE "tenantId" = 'tenant_mazetto_food'
  AND "key" IN ('kitchen_tv_dine_in', 'kitchen_tv_takeaway', 'kitchen_tv_telegram');
UPDATE "tenant_features" SET "isEnabled" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "tenantId" = 'tenant_mazetto_food' AND "code" = 'TV_DISPLAY';

INSERT INTO "tenant_features" ("id","tenantId","code","isEnabled","createdAt","updatedAt")
SELECT 'feature_mazetto_tv_device_display', t."id", 'TV_DEVICE_DISPLAY', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "restaurant_tenants" t
WHERE t."id" = 'tenant_mazetto_food' AND t."status" = 'ACTIVE'
  AND EXISTS (SELECT 1 FROM "tenant_features" f
              WHERE f."tenantId" = t."id" AND f."code" = 'KITCHEN_DISPLAY' AND f."isEnabled")
ON CONFLICT ("tenantId","code") DO NOTHING;

CREATE UNIQUE INDEX "branches_tenantId_id_key" ON "branches" ("tenantId", "id");

CREATE TABLE "tv_devices" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "soundEnabled" BOOLEAN NOT NULL DEFAULT true,
  "lastSeenAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tv_devices_tenantId_branchId_fkey"
    FOREIGN KEY ("tenantId","branchId") REFERENCES "branches" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "tv_devices_tenantId_branchId_revokedAt_idx" ON "tv_devices" ("tenantId","branchId","revokedAt");

CREATE TABLE "tv_pairings" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "code" TEXT NOT NULL CHECK ("code" ~ '^[0-9]{6}$'),
  "tokenHash" TEXT NOT NULL UNIQUE,
  "deviceTokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "deviceId" TEXT UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tv_pairings_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tv_pairings_deviceId_fkey"
    FOREIGN KEY ("deviceId") REFERENCES "tv_devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tv_pairings_tenantId_code_key" UNIQUE ("tenantId","code")
);
CREATE INDEX "tv_pairings_expiresAt_idx" ON "tv_pairings" ("expiresAt");

CREATE TABLE "tv_display_settings" (
  "tenantId" TEXT PRIMARY KEY,
  "telegram" BOOLEAN NOT NULL DEFAULT false,
  "web" BOOLEAN NOT NULL DEFAULT true,
  "pos" BOOLEAN NOT NULL DEFAULT true,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tv_display_settings_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
