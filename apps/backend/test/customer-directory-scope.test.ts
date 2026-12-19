import assert from "node:assert/strict";
import test from "node:test";
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CustomersService } from "../src/modules/customers/customers.service";
import { ListCustomerDirectoryDto } from "../src/modules/customers/dto/list-customers.dto";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";

test("customer search first applies tenant, branch, name/phone and channel; one lookahead decides the next page", async () => {
  const actor: AuthenticatedUser = {
    id: "fixture", tenantId: "tenant-a", membershipId: "member-a",
    branchId: "branch-a", roles: ["BRANCH_MANAGER"], permissions: [], isGlobalScope: false,
  };
  let args: unknown;
  const prisma = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    customer: { findMany: async (input: unknown) => {
      args = input;
      return [{ id: "51" }, { id: "52" }];
    } },
  };
  const service = Object.assign(Object.create(CustomersService.prototype), { prisma }) as CustomersService;
  const filter = plainToInstance(ListCustomerDirectoryDto, { search: " +998 90-123 45 67 ", channel: "TELEGRAM", limit: "1", offset: "0" });
  assert.equal((await validate(filter)).length, 0);
  assert.deepEqual(await service.getCustomerDirectory(filter, actor), { items: [{ id: "51" }], hasMore: true });
  const model = args as { where: unknown; take: number; skip: number; orderBy: unknown; select: Record<string, unknown> };
  assert.deepEqual(model.where, {
    tenantId: "tenant-a",
    customerOrders: { some: { branchId: "branch-a" } },
    telegramUserId: { not: null },
    OR: [
      { name: { contains: "+998 90-123 45 67", mode: "insensitive" } },
      { email: { contains: "+998 90-123 45 67", mode: "insensitive" } },
      { phone: { contains: "998901234567" } },
    ],
  });
  assert.equal(model.take, 2);
  assert.equal(model.skip, 0);
  assert.deepEqual(model.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.equal("passwordHash" in model.select, false);
  assert.equal("telegramChatId" in model.select, false);
});

test("directory input rejects unbounded search, page size and unknown channels", async () => {
  const invalid = plainToInstance(ListCustomerDirectoryDto, { search: "q".repeat(121), limit: "101", channel: "ALL" });
  assert.deepEqual((await validate(invalid)).map(({ property }) => property).sort(), ["channel", "limit", "search"]);
});
