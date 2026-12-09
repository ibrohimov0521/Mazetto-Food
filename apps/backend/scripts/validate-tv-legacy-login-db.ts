import assert from "node:assert/strict";
import { request } from "node:http";
import { compare, hash } from "bcryptjs";
import { PrismaService } from "../src/prisma/prisma.service";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";

const maz = "tenant_mazetto_food";
const other = "qa_tv_legacy_other";
const mazHost = "tv-legacy-maz.example.test";
const otherHost = "tv-legacy-other.example.test";
const standaloneEmail = "device-only@example.test";
const mixedEmail = "mixed-device-staff@example.test";
const password = "fixture-only-password-not-for-production";

async function seed(db: PrismaService) {
  const legacyRole = await db.role.findUniqueOrThrow({ where: { code: "KITCHEN_TV" } });
  const staff = await db.role.create({ data: { code: "QA_TV_LEGACY_STAFF", name: "QA cashier equivalent" } });
  await db.restaurantTenant.update({ where: { id: maz }, data: {
    status: "ACTIVE", domains: { create: { hostname: mazHost, status: "VERIFIED" } },
  } });
  await db.restaurantTenant.create({ data: {
    id: other, code: other, name: "QA other restaurant", status: "ACTIVE",
    domains: { create: { hostname: otherHost, status: "VERIFIED" } },
  } });
  await db.tenantFeature.upsert({
    where: { tenantId_code: { tenantId: maz, code: "KITCHEN_DISPLAY" } },
    create: { tenantId: maz, code: "KITCHEN_DISPLAY", isEnabled: true }, update: { isEnabled: true },
  });
  const branch = await db.branch.create({ data: { tenantId: maz, code: "QATVLEGACY", name: "QA branch" } });
  const passwordHash = await hash(password, 6);
  await db.user.create({ data: {
    email: standaloneEmail, passwordHash, employee: { create: { branchId: branch.id, employeeCode: "QATVONLY", firstName: "QA" } },
    tenantMemberships: { create: [
      { tenantId: maz, branchId: branch.id, status: "ACTIVE", roles: { create: { roleId: legacyRole.id } } },
      { tenantId: other, status: "ACTIVE", roles: { create: { roleId: staff.id } } },
    ] },
  } });
  await db.user.create({ data: {
    email: mixedEmail, passwordHash, employee: { create: { branchId: branch.id, employeeCode: "QATVMIXED", firstName: "QA" } },
    tenantMemberships: { create: {
      tenantId: maz, branchId: branch.id, status: "ACTIVE",
      roles: { create: [{ roleId: legacyRole.id }, { roleId: staff.id }] },
    } },
  } });
}

function login(host: string, identifier: string) {
  return new Promise<number>((resolve, reject) => {
    const body = JSON.stringify({ identifier, password });
    const req = request("http://127.0.0.1:15439/api/v1/auth/login", {
      method: "POST",
      headers: { Host: host, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      timeout: 10_000,
    }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode ?? 0));
      response.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Local auth endpoint timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

async function verify(db: PrismaService) {
  const only = await db.user.findUniqueOrThrow({ where: { email: standaloneEmail }, include: { tenantMemberships: true, employee: true } });
  const mixed = await db.user.findUniqueOrThrow({ where: { email: mixedEmail }, include: { tenantMemberships: true } });
  assert.equal(only.tenantMemberships.find((membership) => membership.tenantId === maz)?.status, "SUSPENDED");
  assert.equal(only.tenantMemberships.find((membership) => membership.tenantId === other)?.status, "ACTIVE");
  assert.equal(only.employee?.status, "ACTIVE");
  assert.ok(only.isActive && mixed.isActive);
  assert.equal(mixed.tenantMemberships[0]?.status, "ACTIVE");
  assert.ok(await compare(password, only.passwordHash ?? ""));
  assert.ok(await compare(password, mixed.passwordHash ?? ""));
  assert.equal(await login(mazHost, standaloneEmail), 401, "legacy TV-only login is denied");
  assert.equal(await login(otherHost, standaloneEmail), 201, "same account credentials still work in other tenant");
  assert.equal(await login(mazHost, mixedEmail), 201, "mixed staff keeps Mazetto access");
}

async function main() {
  assertDisposableLoopbackDatabase(process.env.DATABASE_URL, /^tv_migration_qa(?:_\d+)?$/, "15438");
  const db = new PrismaService();
  await db.$connect();
  try {
    const phase = process.argv[2];
    if (phase === "seed") {
      await seed(db); // Run before 20261209183000_tv_device_pairing.
    } else if (phase === "verify") {
      await verify(db); // Run after migration and once the local HTTP backend is ready.
    } else {
      throw new Error("Specify seed or verify");
    }
    console.log("PASS: TV-only login migration fixture (" + phase + ")");
  } finally {
    await db.onModuleDestroy();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
