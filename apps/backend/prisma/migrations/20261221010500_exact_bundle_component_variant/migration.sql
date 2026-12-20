-- An exact choice remains recorded if a catalog variant is retired.
ALTER TABLE "product_bundle_items" ADD COLUMN "componentVariantId" TEXT;
