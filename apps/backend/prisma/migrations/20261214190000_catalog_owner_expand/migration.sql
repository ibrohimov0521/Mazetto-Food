BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- Expand only: no default, inferred assignment, or change to current reads/writes.
-- Backfill is a separate reviewed step; a NULL tenant is not shared ownership.
ALTER TABLE "categories" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "products" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "modifiers" ADD COLUMN "tenantId" TEXT;

ALTER TABLE "categories" ADD CONSTRAINT "categories_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "categories_tenantId_branchId_isActive_idx" ON "categories"("tenantId", "branchId", "isActive");
CREATE INDEX "products_tenantId_branchId_isAvailable_idx" ON "products"("tenantId", "branchId", "isAvailable");
CREATE INDEX "modifiers_tenantId_isActive_idx" ON "modifiers"("tenantId", "isActive");

COMMIT;
