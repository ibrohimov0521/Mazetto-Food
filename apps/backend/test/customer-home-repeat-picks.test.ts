import assert from "node:assert/strict";
import test from "node:test";
import { CustomersService } from "../src/modules/customers/customers.service";

test("home repeat candidates are bounded, tenant-and-account scoped, and project only IDs", async () => {
  const seen: unknown[] = [];
  const prisma = {
    customer: {
      async findFirst(input: { where: { id: string; tenantId: string } }) {
        seen.push(input);
        if (input.where.id !== "mine" || input.where.tenantId !== "restaurant-a") return null;
        return {
          favorites: [{ productId: "favorite" }, { productId: "duplicate" }, { productId: "favorite-2" }, { productId: "favorite-3" }, { productId: "favorite-4" }],
          customerOrders: Array.from({ length: 12 }, (_, i) => ({
            order: { items: [{ productId: "duplicate" }, ...Array.from({ length: 11 }, (_, j) => ({ productId: i + "-" + j }))] },
          })),
        };
      },
    },
  };
  const service = new CustomersService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  const { productIds } = await service.getRepeatProductIds("mine", "restaurant-a");
  assert.equal(productIds.length, 24);
  assert.equal(new Set(productIds).size, productIds.length);
  assert.deepEqual(productIds.slice(0, 4), ["favorite", "duplicate", "favorite-2", "0-0"]);
  const ownedCatalog = { tenantId: "restaurant-a", OR: [{ branchId: null }, { branch: { tenantId: "restaurant-a" } }] };
  const productScope = { ...ownedCatalog, isAvailable: true, category: { ...ownedCatalog, isActive: true } };
  assert.deepEqual(seen[0], {
    where: { id: "mine", tenantId: "restaurant-a" },
    select: {
      favorites: { where: { product: productScope }, orderBy: [{ createdAt: "desc" }, { productId: "asc" }], take: 20, select: { productId: true } },
      customerOrders: {
        where: {
          branch: { tenantId: "restaurant-a" }, order: { tenantId: "restaurant-a" },
          OR: [{ order: { status: "COMPLETED" } }, { type: "PICKUP", order: { status: "SERVED" } }],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 12,
        select: { order: { select: { items: {
          where: { status: "ACTIVE", productId: { not: null }, product: productScope }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 12, select: { productId: true },
        } } } },
      },
    },
  });
  assert.deepEqual(await service.getRepeatProductIds("other", "restaurant-a"), { productIds: [] });
  assert.deepEqual(await service.getRepeatProductIds("mine", "restaurant-b"), { productIds: [] });
});
