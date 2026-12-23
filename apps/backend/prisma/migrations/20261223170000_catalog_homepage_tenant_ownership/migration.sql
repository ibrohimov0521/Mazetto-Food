BEGIN;
-- Explicit ownership for tenant-wide catalog rows and standalone artwork.
-- Do not infer legacy ownership from the first branch or first restaurant.
ALTER TABLE "categories" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "products" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "homepage_hero_slides" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "promotions" ADD COLUMN "tenantId" TEXT;

DO $$
DECLARE
  legacy_owner TEXT;
BEGIN
  SELECT "id" INTO legacy_owner FROM "restaurant_tenants" WHERE "code" = 'MAZETTO_FOOD';
  IF legacy_owner IS NULL THEN RAISE EXCEPTION 'Legacy Mazetto catalog owner missing'; END IF;

  UPDATE "categories" c SET "tenantId" = COALESCE(
    (SELECT b."tenantId" FROM "branches" b WHERE b."id" = c."branchId"), legacy_owner);
  IF EXISTS (SELECT 1 FROM "categories" c JOIN "categories" p ON p."id" = c."parentId" WHERE p."tenantId" <> c."tenantId") THEN
    RAISE EXCEPTION 'Category tree has cross-tenant legacy rows';
  END IF;

  UPDATE "products" p SET "tenantId" = COALESCE(
    (SELECT b."tenantId" FROM "branches" b WHERE b."id" = p."branchId"),
    (SELECT c."tenantId" FROM "categories" c WHERE c."id" = p."categoryId"),
    legacy_owner);
  IF EXISTS (SELECT 1 FROM "products" p JOIN "categories" c ON c."id" = p."categoryId" WHERE p."tenantId" <> c."tenantId") THEN
    RAISE EXCEPTION 'Product and category have conflicting legacy ownership';
  END IF;
  IF EXISTS (SELECT 1 FROM "products" p JOIN "mini_categories" m ON m."id" = p."miniCategoryId" WHERE p."categoryId" <> m."categoryId") THEN
    RAISE EXCEPTION 'Product has an unrelated legacy mini category';
  END IF;

  UPDATE "homepage_hero_slides" h SET "tenantId" = COALESCE(
    (SELECT p."tenantId" FROM "products" p WHERE p."id" = h."productId"), legacy_owner);
  UPDATE "promotions" a SET "tenantId" = COALESCE(
    (SELECT p."tenantId" FROM "products" p WHERE p."id" = a."productId"),
    (SELECT c."tenantId" FROM "categories" c WHERE c."id" = a."categoryId"), legacy_owner);
  IF EXISTS (SELECT 1 FROM "promotions" a JOIN "categories" c ON c."id" = a."categoryId" WHERE a."tenantId" <> c."tenantId") THEN
    RAISE EXCEPTION 'Promotion product and category have conflicting ownership';
  END IF;
END $$;

ALTER TABLE "categories" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "homepage_hero_slides" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "promotions" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "homepage_hero_slides" ADD CONSTRAINT "homepage_hero_slides_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "categories_tenantId_idx" ON "categories"("tenantId");
CREATE INDEX "products_tenantId_idx" ON "products"("tenantId");
CREATE INDEX "homepage_hero_slides_tenantId_idx" ON "homepage_hero_slides"("tenantId");
CREATE INDEX "promotions_tenantId_idx" ON "promotions"("tenantId");

-- During a rolling upgrade, the previous single-tenant writer may omit
-- tenantId. The only allowed implicit standalone owner is the canonical
-- Mazetto tenant, while it is the sole active tenant. No implicit selection
-- is permitted after another tenant is active.
CREATE FUNCTION "legacy_catalog_owner"() RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE owner_id TEXT;
BEGIN
  SELECT "id" INTO owner_id FROM "restaurant_tenants" WHERE "code" = 'MAZETTO_FOOD' AND "status" = 'ACTIVE';
  IF owner_id IS NULL OR (SELECT count(*) FROM "restaurant_tenants" WHERE "status" = 'ACTIVE') <> 1 THEN
    RAISE EXCEPTION 'Explicit catalog tenant is required';
  END IF;
  RETURN owner_id;
END $$;

CREATE FUNCTION "enforce_category_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE branch_owner TEXT; parent_owner TEXT;
BEGIN
  IF NEW."branchId" IS NOT NULL THEN SELECT "tenantId" INTO branch_owner FROM "branches" WHERE "id" = NEW."branchId"; END IF;
  IF NEW."parentId" IS NOT NULL THEN SELECT "tenantId" INTO parent_owner FROM "categories" WHERE "id" = NEW."parentId"; END IF;
  NEW."tenantId" := COALESCE(NEW."tenantId", branch_owner, "legacy_catalog_owner"());
  IF TG_OP = 'UPDATE' AND NEW."tenantId" <> OLD."tenantId" THEN RAISE EXCEPTION 'Category ownership cannot change'; END IF;
  IF (branch_owner IS NOT NULL AND branch_owner <> NEW."tenantId") OR (parent_owner IS NOT NULL AND parent_owner <> NEW."tenantId") THEN
    RAISE EXCEPTION 'Category branch and parent must share tenant ownership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "category_tenant_guard" BEFORE INSERT OR UPDATE ON "categories" FOR EACH ROW EXECUTE FUNCTION "enforce_category_tenant"();

CREATE FUNCTION "enforce_product_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE branch_owner TEXT; category_owner TEXT; mini_category TEXT;
BEGIN
  SELECT "tenantId" INTO category_owner FROM "categories" WHERE "id" = NEW."categoryId";
  IF NEW."branchId" IS NOT NULL THEN SELECT "tenantId" INTO branch_owner FROM "branches" WHERE "id" = NEW."branchId"; END IF;
  IF NEW."miniCategoryId" IS NOT NULL THEN SELECT "categoryId" INTO mini_category FROM "mini_categories" WHERE "id" = NEW."miniCategoryId"; END IF;
  NEW."tenantId" := COALESCE(NEW."tenantId", branch_owner, category_owner);
  IF TG_OP = 'UPDATE' AND NEW."tenantId" <> OLD."tenantId" THEN RAISE EXCEPTION 'Product ownership cannot change'; END IF;
  IF category_owner IS DISTINCT FROM NEW."tenantId" OR (branch_owner IS NOT NULL AND branch_owner <> NEW."tenantId") OR (mini_category IS NOT NULL AND mini_category <> NEW."categoryId") THEN
    RAISE EXCEPTION 'Product branch and category must share tenant ownership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "product_tenant_guard" BEFORE INSERT OR UPDATE ON "products" FOR EACH ROW EXECUTE FUNCTION "enforce_product_tenant"();

CREATE FUNCTION "enforce_hero_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE product_owner TEXT;
BEGIN
  IF NEW."productId" IS NOT NULL THEN SELECT "tenantId" INTO product_owner FROM "products" WHERE "id" = NEW."productId"; END IF;
  NEW."tenantId" := COALESCE(NEW."tenantId", product_owner, "legacy_catalog_owner"());
  IF TG_OP = 'UPDATE' AND NEW."tenantId" <> OLD."tenantId" THEN RAISE EXCEPTION 'Hero ownership cannot change'; END IF;
  IF product_owner IS NOT NULL AND product_owner <> NEW."tenantId" THEN RAISE EXCEPTION 'Hero product must share tenant ownership'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "hero_tenant_guard" BEFORE INSERT OR UPDATE ON "homepage_hero_slides" FOR EACH ROW EXECUTE FUNCTION "enforce_hero_tenant"();

CREATE FUNCTION "enforce_promotion_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE product_owner TEXT; category_owner TEXT;
BEGIN
  IF NEW."productId" IS NOT NULL THEN SELECT "tenantId" INTO product_owner FROM "products" WHERE "id" = NEW."productId"; END IF;
  IF NEW."categoryId" IS NOT NULL THEN SELECT "tenantId" INTO category_owner FROM "categories" WHERE "id" = NEW."categoryId"; END IF;
  NEW."tenantId" := COALESCE(NEW."tenantId", product_owner, category_owner, "legacy_catalog_owner"());
  IF TG_OP = 'UPDATE' AND NEW."tenantId" <> OLD."tenantId" THEN RAISE EXCEPTION 'Promotion ownership cannot change'; END IF;
  IF (product_owner IS NOT NULL AND product_owner <> NEW."tenantId") OR (category_owner IS NOT NULL AND category_owner <> NEW."tenantId") THEN
    RAISE EXCEPTION 'Promotion product and category must share tenant ownership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "promotion_tenant_guard" BEFORE INSERT OR UPDATE ON "promotions" FOR EACH ROW EXECUTE FUNCTION "enforce_promotion_tenant"();

-- Modifier definitions and bundle links are also catalog-owned, not shared
-- across restaurants. Historical global code uniqueness is retained for the
-- rolling legacy writer; explicit per-tenant code generation is a later step.
ALTER TABLE "modifiers" ADD COLUMN "tenantId" TEXT;
DO $$
DECLARE legacy_owner TEXT;
BEGIN
  SELECT "id" INTO legacy_owner FROM "restaurant_tenants" WHERE "code"='MAZETTO_FOOD';
  IF EXISTS (SELECT pm."modifierId" FROM "product_modifiers" pm JOIN "products" p ON p."id"=pm."productId" GROUP BY pm."modifierId" HAVING count(DISTINCT p."tenantId") > 1) THEN
    RAISE EXCEPTION 'A modifier has conflicting legacy ownership';
  END IF;
  UPDATE "modifiers" m SET "tenantId"=COALESCE((SELECT min(p."tenantId") FROM "product_modifiers" pm JOIN "products" p ON p."id"=pm."productId" WHERE pm."modifierId"=m."id"),legacy_owner);
  IF EXISTS (SELECT 1 FROM "product_bundle_items" bi JOIN "products" b ON b.id=bi."bundleProductId" JOIN "products" c ON c.id=bi."componentProductId" WHERE b."tenantId"<>c."tenantId") THEN
    RAISE EXCEPTION 'A bundle has a foreign legacy component';
  END IF;
END $$;
ALTER TABLE "modifiers" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "restaurant_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "modifiers_tenantId_idx" ON "modifiers"("tenantId");

CREATE FUNCTION "enforce_modifier_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."tenantId" := COALESCE(NEW."tenantId", "legacy_catalog_owner"());
  IF TG_OP='UPDATE' AND NEW."tenantId"<>OLD."tenantId" THEN RAISE EXCEPTION 'Modifier ownership cannot change'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "modifier_tenant_guard" BEFORE INSERT OR UPDATE ON "modifiers" FOR EACH ROW EXECUTE FUNCTION "enforce_modifier_tenant"();

CREATE FUNCTION "enforce_product_modifier_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE product_owner TEXT; modifier_owner TEXT;
BEGIN
  SELECT "tenantId" INTO product_owner FROM "products" WHERE id=NEW."productId";
  SELECT "tenantId" INTO modifier_owner FROM "modifiers" WHERE id=NEW."modifierId";
  IF product_owner IS DISTINCT FROM modifier_owner THEN RAISE EXCEPTION 'Product and modifier must share tenant ownership'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "product_modifier_tenant_guard" BEFORE INSERT OR UPDATE ON "product_modifiers" FOR EACH ROW EXECUTE FUNCTION "enforce_product_modifier_tenant"();

CREATE FUNCTION "enforce_bundle_component_tenant"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE bundle_owner TEXT; component_owner TEXT;
BEGIN
  IF NEW."componentProductId" IS NOT NULL THEN
    SELECT "tenantId" INTO bundle_owner FROM "products" WHERE id=NEW."bundleProductId";
    SELECT "tenantId" INTO component_owner FROM "products" WHERE id=NEW."componentProductId";
    IF bundle_owner IS DISTINCT FROM component_owner THEN RAISE EXCEPTION 'Bundle and component must share tenant ownership'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "bundle_component_tenant_guard" BEFORE INSERT OR UPDATE ON "product_bundle_items" FOR EACH ROW EXECUTE FUNCTION "enforce_bundle_component_tenant"();

COMMIT;
