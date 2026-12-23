BEGIN;
-- Derive existing ingredient ownership from all inventory and recipe references.
-- Conflicts are never silently reassigned. Unreferenced historical records belong
-- to the confirmed initial restaurant; implicit future writes are legacy-only.
ALTER TABLE "ingredients" ADD COLUMN "tenantId" TEXT;
CREATE TEMP TABLE ingredient_owners ON COMMIT DROP AS
SELECT si."ingredientId", b."tenantId" FROM stock si
JOIN warehouses w ON w.id=si."warehouseId" JOIN branches b ON b.id=w."branchId"
UNION
SELECT sm."ingredientId", b."tenantId" FROM stock_movements sm
JOIN warehouses w ON w.id=sm."warehouseId" JOIN branches b ON b.id=w."branchId"
UNION
SELECT ri."ingredientId", p."tenantId" FROM recipe_items ri
JOIN recipes r ON r.id=ri."recipeId" JOIN product_variants v ON v.id=r."variantId"
JOIN products p ON p.id=v."productId";
DO $$
DECLARE legacy_owner TEXT;
BEGIN
  SELECT id INTO legacy_owner FROM restaurant_tenants WHERE code='MAZETTO_FOOD' AND status='ACTIVE';
  IF legacy_owner IS NULL OR (SELECT count(*) FROM restaurant_tenants WHERE status='ACTIVE')<>1 THEN
    RAISE EXCEPTION 'Cannot infer legacy ingredient owner outside the known single-restaurant transition';
  END IF;
  IF EXISTS (SELECT "ingredientId" FROM ingredient_owners GROUP BY "ingredientId" HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Conflicting ingredient ownership; reconcile before migration';
  END IF;
  UPDATE ingredients i SET "tenantId"=COALESCE((SELECT o."tenantId" FROM ingredient_owners o WHERE o."ingredientId"=i.id),legacy_owner);
END $$;
ALTER TABLE ingredients ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE ingredients ADD CONSTRAINT "ingredients_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES restaurant_tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "ingredients_tenantId_isActive_idx" ON ingredients("tenantId","isActive");
CREATE FUNCTION enforce_ingredient_tenant() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."tenantId" := COALESCE(NEW."tenantId",legacy_catalog_owner());
  IF TG_OP='UPDATE' AND NEW."tenantId"<>OLD."tenantId" THEN
    RAISE EXCEPTION 'Ingredient ownership cannot change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ingredient_tenant_guard BEFORE INSERT OR UPDATE ON ingredients FOR EACH ROW EXECUTE FUNCTION enforce_ingredient_tenant();
CREATE FUNCTION enforce_stock_ingredient_tenant() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ingredient_owner TEXT; warehouse_owner TEXT;
BEGIN
  SELECT "tenantId" INTO ingredient_owner FROM ingredients WHERE id=NEW."ingredientId";
  SELECT b."tenantId" INTO warehouse_owner FROM warehouses w JOIN branches b ON b.id=w."branchId" WHERE w.id=NEW."warehouseId";
  IF ingredient_owner IS DISTINCT FROM warehouse_owner OR ingredient_owner IS NULL THEN
    RAISE EXCEPTION 'Warehouse and ingredient must share tenant ownership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_ingredient_tenant_guard BEFORE INSERT OR UPDATE OF "ingredientId","warehouseId" ON stock FOR EACH ROW EXECUTE FUNCTION enforce_stock_ingredient_tenant();
CREATE TRIGGER stock_movement_ingredient_tenant_guard BEFORE INSERT OR UPDATE OF "ingredientId","warehouseId" ON stock_movements FOR EACH ROW EXECUTE FUNCTION enforce_stock_ingredient_tenant();
CREATE FUNCTION enforce_recipe_ingredient_tenant() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ingredient_owner TEXT; product_owner TEXT;
BEGIN
  SELECT "tenantId" INTO ingredient_owner FROM ingredients WHERE id=NEW."ingredientId";
  SELECT p."tenantId" INTO product_owner FROM recipes r JOIN product_variants v ON v.id=r."variantId" JOIN products p ON p.id=v."productId" WHERE r.id=NEW."recipeId";
  IF ingredient_owner IS DISTINCT FROM product_owner OR ingredient_owner IS NULL THEN
    RAISE EXCEPTION 'Product recipe and ingredient must share tenant ownership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER recipe_ingredient_tenant_guard BEFORE INSERT OR UPDATE OF "ingredientId","recipeId" ON recipe_items FOR EACH ROW EXECUTE FUNCTION enforce_recipe_ingredient_tenant();
-- Parent links cannot be repointed across owners behind existing children.
CREATE FUNCTION enforce_inventory_parent_owner() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE old_owner TEXT; new_owner TEXT;
BEGIN
 IF TG_TABLE_NAME='warehouses' THEN
   SELECT "tenantId" INTO old_owner FROM branches WHERE id=OLD."branchId";
   SELECT "tenantId" INTO new_owner FROM branches WHERE id=NEW."branchId";
 ELSIF TG_TABLE_NAME='product_variants' THEN
   SELECT "tenantId" INTO old_owner FROM products WHERE id=OLD."productId";
   SELECT "tenantId" INTO new_owner FROM products WHERE id=NEW."productId";
 ELSIF TG_TABLE_NAME='recipes' THEN
   SELECT p."tenantId" INTO old_owner FROM product_variants v JOIN products p ON p.id=v."productId" WHERE v.id=OLD."variantId";
   SELECT p."tenantId" INTO new_owner FROM product_variants v JOIN products p ON p.id=v."productId" WHERE v.id=NEW."variantId";
 END IF;
 IF old_owner IS DISTINCT FROM new_owner THEN RAISE EXCEPTION 'Inventory parent ownership cannot change'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER warehouse_owner_guard BEFORE UPDATE OF "branchId" ON warehouses FOR EACH ROW EXECUTE FUNCTION enforce_inventory_parent_owner();
CREATE TRIGGER variant_owner_guard BEFORE UPDATE OF "productId" ON product_variants FOR EACH ROW EXECUTE FUNCTION enforce_inventory_parent_owner();
CREATE TRIGGER recipe_owner_guard BEFORE UPDATE OF "variantId" ON recipes FOR EACH ROW EXECUTE FUNCTION enforce_inventory_parent_owner();
CREATE FUNCTION enforce_branch_owner_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."tenantId" IS DISTINCT FROM NEW."tenantId" THEN RAISE EXCEPTION 'Branch ownership cannot change'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER branch_owner_guard BEFORE UPDATE OF "tenantId" ON branches FOR EACH ROW EXECUTE FUNCTION enforce_branch_owner_immutable();
COMMIT;
