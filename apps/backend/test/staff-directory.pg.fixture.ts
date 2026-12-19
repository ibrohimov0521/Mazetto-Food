import assert from "node:assert/strict";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import type { ListStaffDirectoryDto } from "../src/modules/staff/dto/staff.dto";
import { StaffService } from "../src/modules/staff/staff.service";
import { PrismaService } from "../src/prisma/prisma.service";

async function run() {
  assert.ok(process.env.DATABASE_URL, "Set an isolated PostgreSQL fixture URL");
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/mazetto_staff_directory_fixture");
  assert.notEqual(url.port, "5432", "Require a dedicated fixture port");
  const prisma = new PrismaService();
  try {
    const service = new StaffService(prisma, {} as never);
    const old = new Date("2026-01-01T00:00:00Z");
    const newer = new Date("2026-02-01T00:00:00Z");
    const [tenantA, tenantB] = await Promise.all(["a", "b"].map((code) =>
      prisma.restaurantTenant.create({ data: { code: "directory-fixture-" + code, name: "Fixture " + code, status: "ACTIVE" } }),
    ));
    assert.ok(tenantA && tenantB);
    const [branchA1, branchA2, branchB] = await Promise.all(([["A1", tenantA.id], ["A2", tenantA.id], ["B", tenantB.id]] as const).map(([code, tenantId]) =>
      prisma.branch.create({ data: { code: "DIRECTORY-" + code, tenantId, name: "Fixture branch " + code } }),
    ));
    assert.ok(branchA1 && branchA2 && branchB);
    const [cashier, otherRole, platformRole] = await Promise.all(([
      ["DIRECTORY_CASHIER", "Kassir"], ["DIRECTORY_WAITER", "Ofitsiant"], ["PLATFORM_DIRECTORY_FIXTURE", "Platform"],
    ] as const).map(([code, name]) => prisma.role.create({ data: { code, name, isBranchScoped: true } })));
    assert.ok(cashier && otherRole && platformRole);

    const target = await prisma.user.create({
      data: {
        displayName: "Dilnora 201",
        email: "directory-201@example.invalid",
        phone: "+998991234567",
        passwordHash: "synthetic-password-hash",
        isActive: false,
        createdAt: old,
        employee: { create: { branchId: branchA1.id, firstName: "Dilnora", employeeCode: "ZZ-201" } },
      },
    });
    const escaped = await prisma.user.create({
      data: { displayName: "Chegirma 15% _literal_", createdAt: old },
    });
    const [foreign, branchNeighbor, platformUser] = await Promise.all([
      prisma.user.create({ data: { displayName: "Dilnora 201", createdAt: newer } }),
      prisma.user.create({ data: { displayName: "Dilnora 201", createdAt: old } }),
      prisma.user.create({ data: {
        displayName: "Dilnora 201", createdAt: newer,
        roles: { create: { roleId: platformRole.id } },
      } }),
    ]);
    const background = await prisma.user.createManyAndReturn({
      data: Array.from({ length: 200 }, (_, n) => ({
        displayName: "Namuna xodim " + n,
        createdAt: newer,
      })),
    });
    const memberships = await prisma.tenantMembership.createManyAndReturn({
      data: [
        ...background.map((person) => ({ tenantId: tenantA.id, userId: person.id, branchId: branchA1.id, status: "ACTIVE" as const })),
        { tenantId: tenantA.id, userId: target.id, branchId: branchA1.id, status: "ACTIVE" },
        // The same account's other-tenant role must not match or leak.
        { tenantId: tenantB.id, userId: target.id, branchId: branchB.id, status: "ACTIVE" },
        { tenantId: tenantB.id, userId: foreign.id, branchId: branchB.id, status: "ACTIVE" },
        { tenantId: tenantA.id, userId: branchNeighbor.id, branchId: branchA2.id, status: "ACTIVE" },
        { tenantId: tenantA.id, userId: platformUser.id, branchId: branchA1.id, status: "ACTIVE" },
        { tenantId: tenantA.id, userId: escaped.id, branchId: null, status: "ACTIVE" },
      ],
    });
    await prisma.tenantMembershipRole.createMany({
      data: memberships.map((membership) => ({
        membershipId: membership.id,
        roleId: membership.userId === target.id && membership.tenantId === tenantA.id
          ? cashier.id : otherRole.id,
      })),
    });

    const actor: AuthenticatedUser = {
      id: "directory-fixture-actor", tenantId: tenantA.id, membershipId: "fixture-role",
      roles: ["SUPER_ADMIN"], permissions: ["STAFF_VIEW"], isGlobalScope: true,
    };
    const scoped = { ...actor, roles: ["BRANCH_MANAGER"], branchId: branchA1.id, isGlobalScope: false };
    const find = (query: Partial<ListStaffDirectoryDto> = {}, user: AuthenticatedUser = scoped) => service.getDirectory({ limit: 50, offset: 0, ...query }, user);
    const first = await find();
    assert.equal(first.items.length, 50);
    assert.equal(first.hasMore, true);
    assert.equal(first.items.some((person) => person.id === target.id), false);
    const fifth = await find({ offset: 200 });
    assert.deepEqual(fifth.items.map((person) => person.id), [target.id]);
    assert.equal(fifth.hasMore, false);
    for (const search of ["DILNORA", "+998 (99) 123-45-67", "directory-201", "ZZ-201", "kassir"]) {
      const result = await find({ search });
      assert.deepEqual(result.items.map((person) => person.id), [target.id]);
      const item = result.items[0];
      assert.ok(item);
      assert.deepEqual(item.roles.map((role) => role.code), [cashier.code]);
      assert.equal("passwordHash" in item, false);
    }
    assert.deepEqual((await find({ search: "DILNORA", roleCode: cashier.code, status: "BLOCKED", branchId: branchA1.id }, actor)).items.map((person) => person.id), [target.id]);
    assert.deepEqual((await find({ search: "DILNORA", roleCode: otherRole.code })).items, []);
    assert.deepEqual((await find({ search: "DILNORA", branchId: branchA2.id }, actor)).items.map((person) => person.id), [branchNeighbor.id]);
    assert.deepEqual((await find({ search: "15% _literal_", scope: "BRANCHLESS" }, actor)).items.map((person) => person.id), [escaped.id]);
    assert.deepEqual((await find({ search: "%" }, actor)).items.map((person) => person.id), [escaped.id]);
    await assert.rejects(() => find({ branchId: branchA2.id }), /Boshqa filialga/);
    await assert.rejects(() => find({ branchId: branchB.id }, actor), /Branch not found/);
    await assert.rejects(() => find({ scope: "BRANCHLESS" }), /Filialsiz xodimlarni/);
    assert.deepEqual((await service.getDirectoryOptions(scoped)).branches, []);
    assert.deepEqual((await service.getDirectoryOptions(actor)).branches.map((branch) => branch.id), [branchA1.id, branchA2.id]);
    console.log("PASS PostgreSQL: 201st staff row, search, membership-scoped role, branch, permission scope and protected fields");
  } finally {
    await prisma.onModuleDestroy();
  }
}

void run().catch((error) => { console.error(error); process.exitCode = 1; });
