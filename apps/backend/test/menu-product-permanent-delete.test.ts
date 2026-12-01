import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException } from "@nestjs/common";
import { PERMISSIONS } from "../src/common/auth/permissions";
import { PERMISSIONS_KEY } from "../src/common/decorators/permissions.decorator";
import { MenuController } from "../src/modules/menu/menu.controller";
import { MenuService } from "../src/modules/menu/menu.service";

const actor = { id: "admin-a", roles: [], permissions: [] };

function counts(overrides: Record<string, number> = {}) {
  return {
    orderItems: 0,
    priceHistory: 0,
    favorites: 0,
    usedInBundles: 0,
    bundleItems: 0,
    heroSlides: 0,
    promotions: 0,
    branchAvailabilities: 0,
    ...overrides,
  };
}

function makeService(
  options: {
    products?: Array<Record<string, unknown>>;
    variants?: Array<Record<string, unknown>>;
    categoryCount?: Record<string, number>;
  } = {},
) {
  const calls = {
    cartDeletes: [] as unknown[],
    productDeletes: [] as unknown[],
    productUpdates: [] as unknown[],
    categoryDeletes: [] as unknown[],
    audit: [] as unknown[],
  };
  const products = options.products ?? [
    {
      id: "custom-a",
      code: "CUSTOM_SANDWICH",
      name: "Sinov sendvich",
      _count: { ...counts() },
    },
  ];
  const variants = options.variants ?? [];
  const tx = {
    $queryRawUnsafe: async () => [],
    product: {
      findMany: async () => products,
      findUnique: async () => ({ id: "custom-a", name: "Sinov sendvich" }),
      update: async (args: unknown) => {
        calls.productUpdates.push(args);
        return { id: "custom-a", isAvailable: true };
      },
      delete: async (args: unknown) => {
        calls.productDeletes.push(args);
        return {};
      },
    },
    productVariant: { findMany: async () => variants },
    cartItem: {
      deleteMany: async (args: unknown) => {
        calls.cartDeletes.push(args);
        return { count: 2 };
      },
    },
    category: {
      deleteMany: async (args: unknown) => {
        calls.categoryDeletes.push(args);
        return { count: 1 };
      },
    },
    auditLog: {
      create: async (args: unknown) => {
        calls.audit.push(args);
        return {};
      },
    },
  };
  const prisma = {
    restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] },
    product: {
      findUnique: async () => ({ id: "custom-a", name: "Sinov sendvich" }),
    },
    productVariant: {},
    cartItem: {},
    category: {
      findMany: async () => [
        {
          id: "category-a",
          name: "Sinov",
          _count: options.categoryCount ?? {
            products: 0,
            children: 0,
            promotions: 0,
          },
        },
      ],
    },
    $transaction: async (
      callback: (transaction: typeof tx) => Promise<unknown>,
    ) => callback(tx),
  };
  return { service: new MenuService(prisma as never), calls };
}

test("custom product without business history is deleted with its cart rows and audit entry", async () => {
  const { service, calls } = makeService();

  const result = await service.permanentlyDeleteProducts(["custom-a"], actor);

  assert.deepEqual(result, {
    deleted: true,
    count: 1,
    ids: ["custom-a"],
  });
  assert.deepEqual(calls.cartDeletes, [{ where: { productId: "custom-a" } }]);
  assert.deepEqual(calls.productDeletes, [{ where: { id: "custom-a" } }]);
  assert.equal(calls.audit.length, 1);
  assert.deepEqual(calls.audit[0], {
    data: {
      tenantId: "tenant-a",
      userId: "admin-a",
      action: "PRODUCT_PERMANENTLY_DELETED",
      entity: "Product",
      entityId: "custom-a",
      metadata: {
        name: "Sinov sendvich",
        code: "CUSTOM_SANDWICH",
        removedCartItems: 2,
      },
    },
  });
});

test("product with order history is protected from permanent deletion", async () => {
  const { service, calls } = makeService({
    products: [
      {
        id: "custom-a",
        code: "CUSTOM_SANDWICH",
        name: "Sinov sendvich",
        _count: { ...counts({ orderItems: 1 }) },
      },
    ],
  });

  await assert.rejects(
    service.permanentlyDeleteProducts(["custom-a"], actor),
    (error: unknown) =>
      error instanceof BadRequestException && /buyurtma/.test(error.message),
  );
  assert.equal(calls.cartDeletes.length, 0);
  assert.equal(calls.productDeletes.length, 0);
  assert.equal(calls.audit.length, 0);
});

test("canonical products cannot be permanently deleted", async () => {
  const { service, calls } = makeService({
    products: [
      {
        id: "canonical-a",
        code: "CLASSIC_LAVASH",
        name: "Lavash",
        _count: { ...counts() },
      },
    ],
  });

  await assert.rejects(
    service.permanentlyDeleteProducts(["canonical-a"], actor),
    (error: unknown) =>
      error instanceof BadRequestException && /standart/.test(error.message),
  );
  assert.equal(calls.cartDeletes.length, 0);
  assert.equal(calls.productDeletes.length, 0);
});

test("bulk deletion is atomic when any selected product has protected references", async () => {
  const { service, calls } = makeService({
    products: [
      {
        id: "custom-a",
        code: "CUSTOM_SANDWICH",
        name: "Sinov sendvich",
        _count: { ...counts() },
      },
      {
        id: "custom-b",
        code: "CUSTOM_DRINK",
        name: "Sinov ichimlik",
        _count: { ...counts({ favorites: 1 }) },
      },
    ],
  });

  await assert.rejects(
    service.permanentlyDeleteProducts(["custom-a", "custom-b"], actor),
    (error: unknown) =>
      error instanceof BadRequestException && /sevimlisi/.test(error.message),
  );
  assert.equal(calls.cartDeletes.length, 0);
  assert.equal(calls.productDeletes.length, 0);
  assert.equal(calls.audit.length, 0);
});

test("variant recipe or historical order prevents product deletion", async () => {
  const { service, calls } = makeService({
    variants: [
      {
        id: "variant-a",
        productId: "custom-a",
        _count: { orderItems: 0, priceHistory: 0 },
        recipe: { id: "recipe-a" },
      },
    ],
  });

  await assert.rejects(
    service.permanentlyDeleteProducts(["custom-a"], actor),
    (error: unknown) =>
      error instanceof BadRequestException && /retsept/.test(error.message),
  );
  assert.equal(calls.productDeletes.length, 0);
});

test("category deletion refuses to cascade through its products", async () => {
  const { service, calls } = makeService({
    categoryCount: { products: 4, children: 0, promotions: 0 },
  });

  await assert.rejects(
    service.permanentlyDeleteCategories(["category-a"], actor),
    (error: unknown) =>
      error instanceof BadRequestException && /mahsulot/.test(error.message),
  );
  assert.equal(calls.categoryDeletes.length, 0);
  assert.equal(calls.productDeletes.length, 0);
});

for (const relation of [
  "priceHistory",
  "usedInBundles",
  "bundleItems",
  "heroSlides",
  "promotions",
  "branchAvailabilities",
]) {
  test(
    "product with " + relation + " is protected from permanent deletion",
    async () => {
      const { service, calls } = makeService({
        products: [
          {
            id: "custom-a",
            code: "CUSTOM_SANDWICH",
            name: "Sinov sendvich",
            _count: { ...counts({ [relation]: 1 }) },
          },
        ],
      });

      await assert.rejects(
        service.permanentlyDeleteProducts(["custom-a"], actor),
        (error: unknown) => error instanceof BadRequestException,
      );
      assert.equal(calls.cartDeletes.length, 0);
      assert.equal(calls.productDeletes.length, 0);
      assert.equal(calls.audit.length, 0);
    },
  );
}

for (const relation of ["orderItems", "priceHistory"]) {
  test(
    "variant with " + relation + " is protected from permanent deletion",
    async () => {
      const { service, calls } = makeService({
        variants: [
          {
            id: "variant-a",
            productId: "custom-a",
            _count: {
              orderItems: relation === "orderItems" ? 1 : 0,
              priceHistory: relation === "priceHistory" ? 1 : 0,
            },
            recipe: null,
          },
        ],
      });

      await assert.rejects(
        service.permanentlyDeleteProducts(["custom-a"], actor),
        (error: unknown) => error instanceof BadRequestException,
      );
      assert.equal(calls.productDeletes.length, 0);
    },
  );
}

test("product archive keeps the row and writes an actor audit entry", async () => {
  const { service, calls } = makeService();

  await service.deleteProduct("custom-a", actor);

  assert.deepEqual(calls.productUpdates, [
    { where: { id: "custom-a" }, data: { isAvailable: false } },
  ]);
  assert.deepEqual(calls.audit, [
    {
      data: {
        tenantId: "tenant-a",
        userId: "admin-a",
        action: "PRODUCT_ARCHIVED",
        entity: "Product",
        entityId: "custom-a",
        metadata: { name: "Sinov sendvich" },
      },
    },
  ]);
});

test("product archive can be restored with delete permission and the restore is audited", async () => {
  const { service, calls } = makeService();

  const restored = await service.restoreProduct("custom-a", actor);

  assert.deepEqual(restored, { id: "custom-a", isAvailable: true });
  assert.deepEqual(calls.productUpdates, [
    { where: { id: "custom-a" }, data: { isAvailable: true } },
  ]);
  assert.deepEqual(calls.audit, [
    {
      data: {
        tenantId: "tenant-a",
        userId: "admin-a",
        action: "PRODUCT_RESTORED",
        entity: "Product",
        entityId: "custom-a",
        metadata: { name: "Sinov sendvich" },
      },
    },
  ]);
});

test("product archive, restore, and permanent deletion all require MENU_DELETE", () => {
  for (const handler of [
    MenuController.prototype.deleteProduct,
    MenuController.prototype.restoreProduct,
    MenuController.prototype.permanentlyDeleteProduct,
    MenuController.prototype.permanentlyDeleteProducts,
  ]) {
    assert.deepEqual(Reflect.getMetadata(PERMISSIONS_KEY, handler), [
      PERMISSIONS.MENU_DELETE,
    ]);
  }
  assert.deepEqual(
    Reflect.getMetadata(
      PERMISSIONS_KEY,
      MenuController.prototype.updateProduct,
    ),
    [PERMISSIONS.MENU_EDIT],
  );
});
