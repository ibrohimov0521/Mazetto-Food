import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "class-validator";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import {
  HomepageSection,
  UpdateHomepageSectionDto,
} from "../src/modules/homepage/dto/homepage.dto";
import { HomepageService } from "../src/modules/homepage/homepage.service";
import type { PrismaService } from "../src/prisma/prisma.service";

const user = {
  id: "test-admin",
  tenantId: "tenant-a",
  membershipId: "test-membership",
  roles: ["SUPER_ADMIN"],
  permissions: ["*"],
} as AuthenticatedUser;

test("section list validation distinguishes automatic, hidden and invalid lists", async () => {
  for (const ids of [null, [], ["product-b", "product-a"]]) {
    assert.deepEqual(
      await validate(Object.assign(new UpdateHomepageSectionDto(), { ids })),
      [],
    );
  }
  for (const ids of [
    undefined,
    ["id", "id"],
    [" id"],
    [1],
    Array.from({ length: 101 }, (_, i) => String(i)),
  ]) {
    assert.ok(
      (await validate(Object.assign(new UpdateHomepageSectionDto(), { ids })))
        .length,
    );
  }
});

test("homepage sections preserve order, support empty lists and reject unavailable products before writing", async () => {
  const rows = new Map<string, string>();
  const changes: string[] = [];
  const database = {
    restaurantTenant: {
      findMany: async () => [{ id: "tenant-a" }],
      findFirst: async ({ where }: { where: { id: string } }) => ({
        id: where.id,
      }),
    },
    setting: {
      findMany: async ({ where }: { where: { tenantId: string } }) => {
        assert.equal(where.tenantId, "tenant-a");
        return [...rows].map(([key, value]) => ({ key, value }));
      },
      findUnique: async ({
        where,
      }: {
        where: { tenantId_key: { key: string } };
      }) => {
        const value = rows.get(where.tenantId_key.key);
        return value === undefined ? null : { value };
      },
      upsert: async ({
        create,
      }: {
        create: { tenantId: string; key: string; value: string };
      }) => {
        assert.equal(create.tenantId, "tenant-a");
        rows.set(create.key, create.value);
      },
    },
    product: {
      count: async ({
        where,
      }: {
        where: { id: { in: string[] }; isAvailable: boolean };
      }) => {
        assert.equal(where.isAvailable, true);
        return where.id.in.filter((id) =>
          ["product-a", "product-b"].includes(id),
        ).length;
      },
      findMany: async () => [],
    },
    category: { findMany: async () => [] },
    homepageHeroSlide: { findMany: async () => [{ id: "hero" }] },
    promotion: { findMany: async () => [] },
    auditLog: {
      create: async ({ data }: { data: { action: string } }) =>
        changes.push(data.action),
    },
    $transaction: async (
      callback: (tx: unknown) => unknown,
    ): Promise<unknown> => callback(database),
  };
  const service = new HomepageService(database as unknown as PrismaService);

  assert.deepEqual((await service.getCustomerHome()).sections, {});
  await service.updateSection(
    HomepageSection.Recommended,
    ["product-b", "product-a"],
    user,
  );
  await service.updateSection(HomepageSection.Popular, [], user);
  assert.deepEqual((await service.getSections(user)).sections, {
    recommended: ["product-b", "product-a"],
    popular: [],
  });
  await assert.rejects(
    service.updateSection(HomepageSection.Recommended, ["hidden"], user),
  );
  await assert.rejects(
    service.updateSection(HomepageSection.Recommended, [], {
      ...user,
      tenantId: "tenant-b",
    }),
  );
  assert.deepEqual((await service.getCustomerHome()).sections.recommended, [
    "product-b",
    "product-a",
  ]);
  assert.equal(changes.length, 2);
  await service.updateSection(HomepageSection.Recommended, null, user);
  assert.deepEqual((await service.getCustomerHome()).sections, { popular: [] });
});
