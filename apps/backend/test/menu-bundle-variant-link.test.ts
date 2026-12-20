import test from "node:test";
import assert from "node:assert/strict";
import { MenuService } from "../src/modules/menu/menu.service";

const item = { componentCode: "PEPSI:025", componentName: "Pepsi", componentProductId: "pepsi", componentVariantId: "025", quantity: 1 };

function fixture({ available = true, variantOwner = "pepsi", productInBranch = true, prior = false } = {}) {
  const writes: Record<string, unknown>[] = [];
  let variantReads = 0;
  const tx = {
    productBundleItem: {
      findMany: async () => prior ? [{ id: "old", componentProductId: "pepsi", componentVariantId: "025" }] : [],
      update: async ({ data }: { data: Record<string, unknown> }) => { writes.push(data); },
      create: async ({ data }: { data: Record<string, unknown> }) => { writes.push(data); },
      deleteMany: async () => {},
    },
    product: {
      findUniqueOrThrow: async () => ({ branchId: "branch-a" }),
      findMany: async ({ where }: { where: { OR: object[] } }) => {
        assert.deepEqual(where.OR, [{ branchId: null }, { branchId: "branch-a" }]);
        return productInBranch ? [{ id: "pepsi" }] : [];
      },
    },
    productVariant: {
      findMany: async ({ where }: { where: { isAvailable: boolean } }) => {
        variantReads++;
        assert.equal(where.isAvailable, true);
        return available ? [{ id: "025", productId: variantOwner }] : [];
      },
    },
  };
  const service = new MenuService({} as never);
  return { writes, readCount: () => variantReads, save: (row: object) => service["syncProductBundleItems"](tx as never, "set", [row as never]) };
}

test("a set records a sellable variant owned by its scoped component", async () => {
  const f = fixture();
  await f.save(item);
  assert.equal(f.writes[0]?.componentVariantId, "025");
});

test("wrong product, inaccessible branch, or unavailable variant never writes a component", async () => {
  for (const options of [{ variantOwner: "cola" }, { productInBranch: false }, { available: false }]) {
    const f = fixture(options);
    await assert.rejects(f.save(item));
    assert.deepEqual(f.writes, []);
  }
});

test("retired variant stays explicit so it cannot fall back during an unrelated edit", async () => {
  const f = fixture({ available: false, prior: true });
  await f.save({ ...item, id: "old", quantity: 2, componentVariantId: undefined });
  assert.equal(f.readCount(), 0);
  assert.deepEqual(f.writes[0]?.componentVariantId, "025");
  await f.save({ ...item, id: "old", componentProductId: null, componentVariantId: null });
  assert.deepEqual(f.writes[1]?.componentVariantId, null);
});
