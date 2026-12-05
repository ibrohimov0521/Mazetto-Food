BEGIN;

CREATE TABLE "mini_categories" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "icon" TEXT NOT NULL DEFAULT 'OTHER',
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "mini_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mini_categories_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mini_categories_categoryId_sortOrder_idx" ON "mini_categories"("categoryId", "sortOrder");

ALTER TABLE "products" ADD COLUMN "miniCategoryId" TEXT;
ALTER TABLE "products" ADD CONSTRAINT "products_miniCategoryId_fkey" FOREIGN KEY ("miniCategoryId") REFERENCES "mini_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "products_miniCategoryId_idx" ON "products"("miniCategoryId");

INSERT INTO "mini_categories" ("id", "categoryId", "icon", "name", "sortOrder")
SELECT 'mini-' || c."id" || '-' || lower(groups.icon), c."id", groups.icon, groups.name, groups.sort
FROM "categories" c
CROSS JOIN (VALUES
    ('COLA', 'Cola', 10),
    ('FANTA', 'Fanta', 20),
    ('PEPSI', 'Pepsi', 30),
    ('HOT_DRINKS', 'Issiq ichimliklar', 40),
    ('WATER', 'Oddiy suv', 50),
    ('JUICE', 'Sharbatlar', 60),
    ('ENERGY_DRINKS', 'Energetiklar', 70),
    ('ICED_TEA', 'Sovuq choy', 80),
    ('SODA', 'Boshqa gazli ichimliklar', 90),
    ('OTHER', 'Boshqa ichimliklar', 100)
) AS groups(icon, name, sort)
WHERE c."code" = 'DRINKS';

WITH matching_products AS (
    SELECT p."id", p."categoryId",
        CASE
            WHEN p."name" ~* '^(coca[ -]?)?cola([[:space:][:digit:]-]|$)' THEN 'COLA'
            WHEN p."name" ~* '^fanta([[:space:][:digit:]-]|$)' THEN 'FANTA'
            WHEN p."name" ~* '^pepsi([[:space:][:digit:]-]|$)' THEN 'PEPSI'
            WHEN p."name" ~* '^(coffee|kofe|qahva|qora choy|ko.k choy|limon choy|shirin choy)([[:space:]]|$)' THEN 'HOT_DRINKS'
            WHEN p."name" ~* '^(suv|asu)([[:space:][:digit:]]|$)' THEN 'WATER'
            WHEN p."name" ~* '^(sok|sharbat|tropic|dinay|flavis|muzy[[:space:]]+sok)([[:space:][:digit:]]|$)' THEN 'JUICE'
            WHEN p."name" ~* '^(adrenaline|saber|18[+]|red bull|gorilla|flash)([[:space:][:digit:]]|$)' THEN 'ENERGY_DRINKS'
            WHEN p."name" ~* '^(lipton|fuse tea|muzy[[:space:]]+choy|greentea)([[:space:][:digit:]]|$)' THEN 'ICED_TEA'
            WHEN p."name" ~* '^(sprite|mirinda|7up|moxito|mojito)([[:space:][:digit:]]|$)' THEN 'SODA'
            WHEN p."name" ~* '^(stakan)([[:space:]]|$)' THEN NULL
            ELSE 'OTHER'
        END AS icon
    FROM "products" p
    JOIN "categories" c ON c."id" = p."categoryId"
    WHERE c."code" = 'DRINKS'
)
UPDATE "products" p
SET "miniCategoryId" = m."id"
FROM matching_products mp
JOIN "mini_categories" m ON m."categoryId" = mp."categoryId" AND m."icon" = mp.icon
WHERE p."id" = mp."id";

COMMIT;
