import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { tenantVisibleCategoryWhere } from "../src/modules/customers/customer-catalog-visibility";
import { CustomerOrderEngineService } from "../src/modules/customers/customer-order-engine.service";

test("online checkout scopes shared product lookup to the selected branch category", async () => {
  let where: Record<string, unknown> | undefined;
  const engine = Object.create(
    CustomerOrderEngineService.prototype,
  ) as CustomerOrderEngineService;
  Object.assign(engine, {
    branchesService: {
      getUnavailableProductWhere: () => ({}),
    },
  });
  const internals = engine as unknown as {
    createItemSnapshot(
      tx: unknown,
      branchId: string,
      dto: unknown,
      tenantId: string,
    ): Promise<{ productName: string; totalPrice: Prisma.Decimal }>;
  };

  await internals.createItemSnapshot(
    {
      productModifier: { findMany: async () => [] },
      product: {
        findFirst: async (args: { where: Record<string, unknown> }) => {
          where = args.where;
          return {
            id: "product-shared",
            name: "Shared product",
            sellingPrice: new Prisma.Decimal(12000),
            variants: [],
          };
        },
      },
    },
    "branch-a",
    { productId: "product-shared", quantity: 1, modifiers: [] },
    "tenant-a",
  );

  assert.equal(where?.tenantId, "tenant-a");
  assert.deepEqual(where?.category, {
    tenantId: "tenant-a",
    isActive: true,
    AND: [tenantVisibleCategoryWhere()],
    OR: [{ branchId: "branch-a" }, { branchId: null }],
  });
});

test("an implicit default on a multi-variant item may price it but cannot suggest a set", async () => {
  const engine = Object.create(CustomerOrderEngineService.prototype);
  engine.branchesService = { getUnavailableProductWhere: () => ({}) };
  const product = {
    id: "drink", name: "Drink", sellingPrice: new Prisma.Decimal(7000),
    variants: [
      { id: "small", name: "0.25 L", isDefault: true, isAvailable: true, sellingPrice: new Prisma.Decimal(8000) },
      { id: "large", name: "0.50 L", isDefault: false, isAvailable: true, sellingPrice: new Prisma.Decimal(9500) },
    ],
  };
  const tx = { product: { findFirst: async () => product }, productModifier: { findMany: async () => [] } };
  const item = { productId: "drink", quantity: 1, modifiers: [] };
  const implicit = await engine.createItemSnapshot(tx,"branch-a",item,"tenant-a");
  assert.equal(implicit.variantId,"small");
  assert.equal(implicit.totalPrice.toString(),"8000");
  assert.equal(implicit.setComparable,false);
  assert.equal(implicit.needsSetVariant,true);
  const explicit = await engine.createItemSnapshot(tx,"branch-a",{...item,variantId:"small"},"tenant-a");
  assert.equal(explicit.setComparable,true);
  assert.equal(explicit.needsSetVariant,false);
  const explicitLarge = await engine.createItemSnapshot(tx,"branch-a",{...item,variantId:"large"},"tenant-a");
  assert.equal(explicitLarge.totalPrice.toString(),"9500");
  product.variants[0]!.isAvailable = false;
  await assert.rejects(() => engine.createItemSnapshot(tx,"branch-a",{...item,variantId:"small"},"tenant-a"),
    /Product variant not found or unavailable/);
  const afterArchive = await engine.createItemSnapshot(tx,"branch-a",item,"tenant-a");
  assert.equal(afterArchive.setComparable,false);
  assert.equal(afterArchive.needsSetVariant,true);
});
