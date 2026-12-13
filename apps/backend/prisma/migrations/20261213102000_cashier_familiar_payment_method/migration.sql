-- Create the payment-method definition for tenant opt-in. This does not change
-- any cashier_payment_methods setting, so existing tenants are not enabled.
-- Preserve existing global definitions (including disabled ones) and branch overrides.
INSERT INTO "payment_methods" ("id", "branchId", "code", "name", "isActive", "sortOrder", "updatedAt")
SELECT 'system_cashier_familiar_v1', NULL, 'FAMILIAR', 'Tanishlarga', true, 80, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
    SELECT 1
    FROM "payment_methods"
    WHERE "branchId" IS NULL AND "code" = 'FAMILIAR'
)
ON CONFLICT ("id") DO NOTHING;
