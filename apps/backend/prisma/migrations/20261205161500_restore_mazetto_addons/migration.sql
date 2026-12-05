BEGIN;

ALTER TABLE "modifiers" ADD COLUMN "imageUrl" TEXT;

-- The global legacy catalog belongs to Mazetto Food while it is the only
-- active restaurant. Branch-specific products must belong to that tenant.
WITH target AS (
  SELECT id FROM "restaurant_tenants"
  WHERE id = 'tenant_mazetto_food' AND status = 'ACTIVE'
    AND (SELECT count(*) FROM "restaurant_tenants" WHERE status = 'ACTIVE') = 1
), catalog (code, name, description, price, icon, sort_order) AS (
  VALUES
    ('JALAPENO', 'Xalapenyo', 'Dilimlangan xalapenyo qalampiri.', 5000, 'jalapeno', 10),
    ('EXTRA_CHEESE', 'Qo''shimcha pishloq', 'Cheddar pishlog''i porsiyasi.', 5000, 'extra-cheese', 20),
    ('CHILI_SAUCE', 'Chili sousi', 'Achchiq chili sousi.', 4000, 'chili-sauce', 30),
    ('MAYONNAISE', 'Mayonez', 'Mayonez porsiyasi.', 4000, 'mayonnaise', 40),
    ('GARLIC_SAUCE', 'Sarimsoqli sous', 'Sarimsoq ta''mli sous.', 4000, 'garlic-sauce', 50),
    ('CHEESE_SAUCE', 'Pishloqli sous', 'Pishloq ta''mli sous.', 4000, 'cheese-sauce', 60),
    ('KETCHUP', 'Ketchup', 'Pomidorli ketchup.', 4000, 'ketchup', 70),
    ('BBQ_SAUCE', 'Barbekyu sousi', 'Tutun ta''mli barbekyu sousi.', 4000, 'bbq-sauce', 80)
)
INSERT INTO "modifiers" (id, code, name, description, price, "imageUrl", "sortOrder", "updatedAt")
SELECT 'mazetto_addon_' || lower(code), code, name, description, price,
       '/addons/' || icon || '.webp', sort_order, CURRENT_TIMESTAMP
FROM catalog CROSS JOIN target
ON CONFLICT (code) DO UPDATE
SET "imageUrl" = EXCLUDED."imageUrl", "updatedAt" = CURRENT_TIMESTAMP
WHERE "modifiers"."imageUrl" IS NULL;

WITH target AS (
  SELECT id FROM "restaurant_tenants"
  WHERE id = 'tenant_mazetto_food' AND status = 'ACTIVE'
    AND (SELECT count(*) FROM "restaurant_tenants" WHERE status = 'ACTIVE') = 1
), product_groups (product_code, addon_group) AS (
  VALUES
    ('CLASSIC_LAVASH', 'lavash'), ('BIG_LAVASH', 'lavash'),
    ('LAVASH_CHEESE', 'lavash'), ('BIG_LAVASH_CHEESE', 'lavash'),
    ('LAVASH_SPICY', 'lavash'), ('BIG_LAVASH_SPICY', 'lavash'),
    ('CHICKEN_LAVASH', 'lavash'), ('BIG_CHICKEN_LAVASH', 'lavash'),
    ('CHICKEN_CHEESE_LAVASH', 'lavash'), ('BIG_CHICKEN_LAVASH_CHEESE', 'lavash'),
    ('CHICKEN_SPICY_LAVASH', 'lavash'), ('BIG_CHICKEN_SPICY_LAVASH', 'lavash'),
    ('FRIES_SMALL', 'potato'), ('FRIES', 'potato'),
    ('COUNTRY_POTATO_120', 'potato'), ('COUNTRY_POTATO_150', 'potato')
), addon_rules (addon_group, modifier_code, max_qty, sort_order) AS (
  VALUES
    ('lavash', 'JALAPENO', 1, 10), ('lavash', 'EXTRA_CHEESE', 2, 20),
    ('potato', 'CHILI_SAUCE', 4, 30), ('potato', 'MAYONNAISE', 4, 40),
    ('potato', 'GARLIC_SAUCE', 4, 50), ('potato', 'CHEESE_SAUCE', 4, 60),
    ('potato', 'KETCHUP', 4, 70), ('potato', 'BBQ_SAUCE', 4, 80)
)
INSERT INTO "product_modifiers" ("productId", "modifierId", "maxSelect", "sortOrder")
SELECT p.id, m.id, a.max_qty, a.sort_order
FROM target
JOIN product_groups pg ON true
JOIN addon_rules a ON a.addon_group = pg.addon_group
JOIN "products" p ON p.code = pg.product_code AND p."isAvailable" AND NOT p."isCombo"
JOIN "categories" c ON c.id = p."categoryId"
  AND c.code = CASE pg.addon_group WHEN 'lavash' THEN 'LAVASH' ELSE 'FAST_FOOD' END
JOIN "modifiers" m ON m.code = a.modifier_code AND m."isActive"
LEFT JOIN "branches" pb ON pb.id = p."branchId"
LEFT JOIN "branches" cb ON cb.id = c."branchId"
WHERE (p."branchId" IS NULL OR pb."tenantId" = target.id)
  AND (c."branchId" IS NULL OR cb."tenantId" = target.id)
ON CONFLICT ("productId", "modifierId") DO NOTHING;

COMMIT;
