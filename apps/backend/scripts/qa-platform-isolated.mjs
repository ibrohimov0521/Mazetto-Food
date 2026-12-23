import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";
import { Buffer } from "node:buffer";
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, URL } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { Pool } from "pg";
import { chromium } from "playwright";

const container = "mazetto-dev-postgres";
const database = `bestteam_owner_qa_${Date.now()}_${randomBytes(3).toString("hex")}`;
const backendDir = process.cwd();
const webDir = fileURLToPath(new URL("../../platform-web/", import.meta.url));
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const portMapping = docker("port", container, "5432/tcp");
assert.match(portMapping, /127\.0\.0\.1:5433/, "The isolated QA script requires the localhost dev database.");
const user = docker("exec", container, "printenv", "POSTGRES_USER");
const password = docker("exec", container, "printenv", "POSTGRES_PASSWORD");
assert.ok(user && password);

const url = new URL("postgresql://127.0.0.1:5433/postgres");
url.username = user;
url.password = password;
url.pathname = `/${database}`;
const ownerPassword = randomBytes(24).toString("base64url");
const ownerEmail = "qa-owner@bestteam.invalid";
const jwtSecret = randomBytes(32).toString("hex");
const refreshSecret = randomBytes(32).toString("hex");
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close(() => resolve(address.port));
  });
});
const env = {
  ...process.env,
  NODE_ENV: "test",
  CUSTOMER_TENANT_MIGRATION_QA: "1",
  MAZETTO_SETTINGS_DB_SMOKE: "1",
  BESTTEAM_MONITOR_URL: "",
  BESTTEAM_INSTANCE_KEY: "",
  BESTTEAM_INSTANCE_TOKEN: "",
  REDIS_URL: "redis://127.0.0.1:1",
  REDIS_PORT: "1",
  DATABASE_URL: url.toString(),
  BESTTEAM_OWNER_BOOTSTRAP: "1",
  BACKEND_PORT: String(port),
  BACKEND_HOST: "127.0.0.1",
  JWT_ACCESS_SECRET: jwtSecret,
  JWT_REFRESH_SECRET: refreshSecret,
  BESTTEAM_OWNER_EMAIL: ownerEmail,
  BESTTEAM_OWNER_PASSWORD: ownerPassword,
};

function run(command, args, timeout = 180_000, childEnv = env) {
  const result = spawnSync(command, args, { cwd: backendDir, env: childEnv, encoding: "utf8", timeout, maxBuffer: 10_000_000 });
  if (result.status !== 0) {
    throw new Error(`${command} failed (${result.status}):\n${(result.stderr || result.stdout || "").slice(-4000)}`);
  }
}

async function request(base, path, init = {}) {
  const requestedHost = init.headers?.host ?? init.headers?.Host;
  if (!requestedHost) {
    const response = await fetch(`${base}${path}`, { ...init, signal: globalThis.AbortSignal.timeout(8000) });
    const body = await response.json();
    return { status: response.status, body };
  }

  const url = new URL(`${base}${path}`);
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method: init.method ?? "GET",
      headers: { ...init.headers, host: requestedHost },
    }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => {
        try {
          resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.setTimeout(8000, () => req.destroy(new Error("QA request timed out")));
    req.on("error", reject);
    req.end(init.body);
  });
}

let server;
let webServer;
let browser;
let created = false;
let tenantHost = "";
let tenantAId = "";
let tenantBId = "";
let tenantBBranchId = "";
try {
  docker("exec", container, "createdb", "-U", user, database);
  created = true;
  run("./node_modules/.bin/prisma", ["migrate", "deploy"]);
  run(process.execPath, ["--import", "tsx", "scripts/validate-customer-tenant-migration-db.ts"], 60_000);
  run(process.execPath, ["--import", "tsx", "scripts/bootstrap-platform-owner.ts"]);
  run(process.execPath, ["--import", "tsx", "scripts/validate-settings-registry-db.ts"], 60_000, { ...env, REDIS_URL: "", REDIS_PORT: "" });

  let staffRefreshToken = "";
  const staffPassword = "qa-staff-password";
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    const tenant = await prisma.restaurantTenant.findUnique({ where: { code: "MAZETTO_FOOD" } });
    assert.equal(tenant?.status, "ACTIVE", "The initial Mazetto tenant must exist after migration.");
    tenantAId = tenant.id;
    const tenantSuffix = randomBytes(4).toString("hex");
    const branch = await prisma.branch.create({
      data: { code: "TENANTQA" + tenantSuffix, name: "Tenant registry QA branch" },
    });
    assert.equal(branch.tenantId, tenant.id, "New branches must default to the initial Mazetto tenant.");
    await prisma.branch.delete({ where: { id: branch.id } });
    const domain = await prisma.tenantDomain.create({
      data: { hostname: "qa-" + tenantSuffix + ".example.test", tenantId: tenant.id },
    });
    assert.equal(domain.status, "PENDING", "A new domain must not route before verification.");
    await prisma.tenantDomain.delete({ where: { id: domain.id } });
    tenantHost = "qa-restaurant-" + tenantSuffix + ".example.test";
    await prisma.tenantDomain.create({
      data: { hostname: tenantHost, tenantId: tenant.id, status: "VERIFIED", verifiedAt: new Date() },
    });
    const role = await prisma.role.create({ data: { code: "SUPER_ADMIN", name: "QA restaurant owner" } });
    const allPermissions = await prisma.permission.upsert({
      where: { code: "*" },
      update: {},
      create: { code: "*", name: "All permissions" },
    });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: allPermissions.id } });
    const staff = await prisma.user.create({ data: {
      email: "qa-staff@bestteam.invalid", passwordHash: await hash(staffPassword, 12), isActive: true,
    } });
    await prisma.userRole.create({ data: { userId: staff.id, roleId: role.id } });
    const backfillBranch = await prisma.branch.create({ data: {
      code: "BACKFILL" + tenantSuffix, name: "Membership backfill QA branch",
    } });
    const backfillEmployee = await prisma.employee.create({ data: {
      branchId: backfillBranch.id,
      employeeCode: "BACKFILL" + tenantSuffix,
      firstName: "Legacy",
      userId: staff.id,
    } });
    const migrationSql = readFileSync(new URL("../prisma/migrations/20260928090000_tenant_memberships/migration.sql", import.meta.url), "utf8");
    const cteStart = migrationSql.indexOf("WITH eligible_membership_candidates AS (");
    const insertStart = migrationSql.indexOf('\nINSERT INTO "tenant_memberships"', cteStart);
    assert.ok(cteStart >= 0 && insertStart > cteStart, "Membership migration backfill CTE must be available for QA.");
    const legacyMemberships = await prisma.$queryRawUnsafe(
      `${migrationSql.slice(cteStart, insertStart)}
SELECT "tenantId", "userId", "branchId" FROM eligible_memberships WHERE "tenantId" = $1 AND "userId" = $2`,
      tenant.id,
      staff.id,
    );
    assert.equal(legacyMemberships.length, 1, "A legacy employee and role must yield one membership candidate.");
    assert.equal(legacyMemberships[0].branchId, backfillEmployee.branchId, "The backfill must retain the employee branch.");
    const staffMembership = await prisma.tenantMembership.create({ data: {
      tenantId: tenant.id, userId: staff.id, status: "ACTIVE",
    } });
    await prisma.tenantMembershipRole.create({
      data: { membershipId: staffMembership.id, roleId: role.id },
    });
    await prisma.user.create({ data: {
      email: "qa-member@bestteam.invalid", passwordHash: await hash("qa-member-password", 12), isActive: true,
    } });
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }

  let logs = "";
  run("./node_modules/.bin/nest", ["build"], 180_000);
  server = spawn(process.execPath, ["dist/main.js"], { cwd: backendDir, env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", chunk => { logs = (logs + chunk).slice(-5000); });
  server.stderr.on("data", chunk => { logs = (logs + chunk).slice(-5000); });
  const base = `http://127.0.0.1:${port}/api/v1`;
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Owner API exited early: ${logs}`);
    try {
      const health = await request(base, "/health");
      if (health.status === 200 && (health.body.service ?? health.body.data?.service) === "mazetto-backend") {
        ready = true;
        break;
      }
    } catch { /* Wait for startup. */ }
    await sleep(300);
  }
  assert.ok(ready, `Owner API did not become healthy: ${logs}`);

  const anonymous = await request(base, "/platform/sites");
  assert.equal(anonymous.status, 401);
  const unknownHostLogin = await request(base, "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", host: "unknown.example.test" },
    body: JSON.stringify({ identifier: "qa-staff@bestteam.invalid", password: staffPassword }),
  });
  assert.equal(unknownHostLogin.status, 403, "Restaurant accounts must not use unknown-host login.");
  const staffLogin = await request(base, "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", host: tenantHost },
    body: JSON.stringify({ identifier: "qa-staff@bestteam.invalid", password: staffPassword }),
  });
  assert.equal(staffLogin.status, 201, "Restaurant login requires a verified host and active membership.");
  const restaurantAdminToken = staffLogin.body.data.tokens.accessToken;
  staffRefreshToken = staffLogin.body.data.tokens.refreshToken;
  const restaurantOwnerAccess = await request(base, "/platform/sites", { headers: { Authorization: "Bearer " + restaurantAdminToken, host: tenantHost } });
  assert.equal(restaurantOwnerAccess.status, 403, "Restaurant SUPER_ADMIN must not access BestTeam owner routes.");
  const unknownHostRefresh = await request(base, "/auth/refresh", {
    method: "POST", headers: { "Content-Type": "application/json", host: "unknown.example.test" },
    body: JSON.stringify({ refreshToken: staffRefreshToken }),
  });
  assert.equal(unknownHostRefresh.status, 403, "Tenant refresh is denied on an unknown host.");
  const staffRefresh = await request(base, "/auth/refresh", {
    method: "POST", headers: { "Content-Type": "application/json", host: tenantHost },
    body: JSON.stringify({ refreshToken: staffRefreshToken }),
  });
  assert.equal(staffRefresh.status, 201, JSON.stringify(staffRefresh.body.error));
  const signedIn = await request(base, "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: ownerEmail, password: ownerPassword }),
  });
  assert.equal(signedIn.status, 201, JSON.stringify(signedIn.body.error));
  const accessToken = signedIn.body.data.tokens.accessToken;
  const authorized = { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` };
  const invalidSite = await request(base, "/platform/sites", {
    method: "POST", headers: authorized,
    body: JSON.stringify({ name: "Private target", productCode: "FAST_FOOD", websiteUrl: "http://localhost", apiHealthUrl: "https://example.com/health" }),
  });
  assert.equal(invalidSite.status, 400);
  const suffix = randomBytes(4).toString("hex");
  const deniedTenantCreate = await request(base, "/platform/tenants", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${restaurantAdminToken}` },
    body: JSON.stringify({ code: `QA_${suffix}`, name: "Unauthorized tenant" }),
  });
  assert.equal(deniedTenantCreate.status, 403, "Restaurant admins must not provision tenants.");
  const createdTenant = await request(base, "/platform/tenants", {
    method: "POST", headers: authorized,
    body: JSON.stringify({ code: `QA_${suffix}`, name: "QA provisioning tenant" }),
  });
  assert.equal(createdTenant.status, 201, JSON.stringify(createdTenant.body.error));
  assert.equal(createdTenant.body.data.status, "PROVISIONING");
  tenantBId = createdTenant.body.data.id;
  const tenantRegistry = await request(base, "/platform/tenants", { headers: authorized });
  const provisionedTenant = tenantRegistry.body.data.find((tenant) => tenant.id === createdTenant.body.data.id);
  assert.equal(provisionedTenant?.status, "PROVISIONING");
  assert.equal(tenantRegistry.body.data.filter((tenant) => tenant.status === "ACTIVE").length, 1,
    "Provisioning must not disturb the existing restaurant activation.");
  const branchPath = `/platform/tenants/${createdTenant.body.data.id}/branches`;
  const branchPayload = { code: `QA_${suffix}_MAIN`, name: "QA main branch", address: "Test address" };
  const disabledFeature = await request(base, branchPath, {
    method: "POST", headers: authorized, body: JSON.stringify(branchPayload),
  });
  assert.equal(disabledFeature.status, 409, "An additional branch requires the multi-branch feature.");
  const enabledFeature = await request(base, `/platform/tenants/${createdTenant.body.data.id}/features`, {
    method: "PUT", headers: authorized, body: JSON.stringify({ enabledCodes: ["MULTI_BRANCH"] }),
  });
  assert.equal(enabledFeature.status, 200, JSON.stringify(enabledFeature.body.error));
  const createdBranch = await request(base, branchPath, {
    method: "POST", headers: authorized,
    body: JSON.stringify({ code: `QA_${suffix}_MAIN`, name: "QA main branch", address: "Test address" }),
  });
  assert.equal(createdBranch.status, 201, JSON.stringify(createdBranch.body.error));
  assert.equal(createdBranch.body.data.tenantId, createdTenant.body.data.id);
  assert.equal(createdBranch.body.data.isActive, false, "New branches must not accept work before onboarding finishes.");
  tenantBBranchId = createdBranch.body.data.id;
  const provisionedMembership = await request(base, `/platform/tenants/${createdTenant.body.data.id}/memberships`, {
    method: "POST", headers: authorized,
    body: JSON.stringify({ identifier: "qa-staff@bestteam.invalid", roleCodes: ["SUPER_ADMIN"] }),
  });
  assert.equal(provisionedMembership.status, 201, JSON.stringify(provisionedMembership.body.error));
  assert.equal(provisionedMembership.body.data.status, "ACTIVE");
  assert.equal(provisionedMembership.body.data.roles[0].role.code, "SUPER_ADMIN");
  const provisionedMembers = await request(base, `/platform/tenants/${createdTenant.body.data.id}/memberships`, { headers: authorized });
  assert.equal(provisionedMembers.body.data.length, 1);

  const activeTenant = tenantRegistry.body.data.find((tenant) => tenant.status === "ACTIVE");
  assert.ok(activeTenant, "The pre-existing active restaurant must remain present.");
  const membershipHost = `qa-auth-${suffix}.example.test`;
  const membershipPool = new Pool({ connectionString: env.DATABASE_URL });
  const membershipPrisma = new PrismaClient({ adapter: new PrismaPg(membershipPool) });
  try {
    await membershipPrisma.tenantDomain.create({
      data: { hostname: membershipHost, tenantId: activeTenant.id, status: "VERIFIED", verifiedAt: new Date() },
    });
  } finally {
    await membershipPrisma.$disconnect();
    await membershipPool.end();
  }
  const activeMembership = await request(base, `/platform/tenants/${activeTenant.id}/memberships`, {
    method: "POST", headers: authorized,
    body: JSON.stringify({ identifier: "qa-member@bestteam.invalid", roleCodes: ["SUPER_ADMIN"] }),
  });
  assert.equal(activeMembership.status, 201, JSON.stringify(activeMembership.body.error));
  const invalidPlatformRole = await request(base, `/platform/tenants/${activeTenant.id}/memberships/${activeMembership.body.data.id}/roles`, {
    method: "PATCH", headers: authorized,
    body: JSON.stringify({ roleCodes: ["PLATFORM_OWNER"] }),
  });
  assert.equal(invalidPlatformRole.status, 400, "Platform-only roles must never become restaurant membership roles.");
  const ownerTenantLogin = await request(base, "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", host: membershipHost },
    body: JSON.stringify({ identifier: ownerEmail, password: ownerPassword }),
  });
  assert.equal(ownerTenantLogin.status, 401, "An account without restaurant membership cannot log in on its tenant domain.");
  const scopedLogin = await request(base, "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", host: membershipHost },
    body: JSON.stringify({ identifier: "qa-member@bestteam.invalid", password: "qa-member-password" }),
  });
  assert.equal(scopedLogin.status, 201, JSON.stringify(scopedLogin.body.error));
  const scopedUser = scopedLogin.body.data.user;
  assert.equal(scopedUser.tenantId, activeTenant.id);
  assert.equal(scopedUser.membershipId, activeMembership.body.data.id);
  const scopedAccessToken = scopedLogin.body.data.tokens.accessToken;
  const scopedRefreshToken = scopedLogin.body.data.tokens.refreshToken;
  const scopedMe = await request(base, "/auth/me", { headers: { Authorization: `Bearer ${scopedAccessToken}`, host: membershipHost } });
  assert.equal(scopedMe.status, 200);
  assert.equal(scopedMe.body.data.tenantId, activeTenant.id);
  const replayedToken = await request(base, "/auth/me", { headers: { Authorization: `Bearer ${scopedAccessToken}` } });
  assert.equal(replayedToken.status, 403, "Tenant tokens must not be replayable on an unregistered host.");
  const wrongHostRefresh = await request(base, "/auth/refresh", {
    method: "POST", headers: { "Content-Type": "application/json", host: "other.example.test" },
    body: JSON.stringify({ refreshToken: scopedRefreshToken }),
  });
  assert.equal(wrongHostRefresh.status, 403);
  const refreshedScoped = await request(base, "/auth/refresh", {
    method: "POST", headers: { "Content-Type": "application/json", host: membershipHost },
    body: JSON.stringify({ refreshToken: scopedRefreshToken }),
  });
  assert.equal(refreshedScoped.status, 201, JSON.stringify(refreshedScoped.body.error));
  assert.equal(refreshedScoped.body.data.user.tenantId, activeTenant.id);
  const suspendMembership = await request(base, `/platform/tenants/${activeTenant.id}/memberships/${activeMembership.body.data.id}/status`, {
    method: "PATCH", headers: authorized, body: JSON.stringify({ status: "SUSPENDED" }),
  });
  assert.equal(suspendMembership.status, 200);
  const suspendedToken = await request(base, "/auth/me", {
    headers: { Authorization: `Bearer ${refreshedScoped.body.data.tokens.accessToken}`, host: membershipHost },
  });
  assert.equal(suspendedToken.status, 401, "Suspending membership revokes access immediately.");
  assert.equal(tenantRegistry.body.data.filter((tenant) => tenant.status === "ACTIVE").length, 1,
    "Adding memberships must not activate another restaurant.");
  const activeTenantBranch = await request(base, `/platform/tenants/${activeTenant.id}/branches`, {
    method: "POST", headers: authorized,
    body: JSON.stringify({ code: `QA_${suffix}_ACTIVE`, name: "Must be rejected" }),
  });
  assert.equal(activeTenantBranch.status, 409, "Platform onboarding must not mutate an existing active restaurant.");
  const createdSite = await request(base, "/platform/sites", {
    method: "POST", headers: authorized,
    body: JSON.stringify({ tenantId: tenantAId, name: "QA Restaurant", productCode: "FAST_FOOD", websiteUrl: `https://example.com/qa-${suffix}`, apiHealthUrl: `https://example.com/qa-${suffix}/health` }),
  });
  assert.equal(createdSite.status, 201, JSON.stringify(createdSite.body.error));
  const { site, agentToken } = createdSite.body.data;
  assert.match(site.siteKey, /^bt_/);
  assert.ok(agentToken.length >= 32);

  const heartbeat = {
    reportTenantId: tenantAId, version: "qa", status: "healthy", services: { backend: "ok", database: "ok", redis: "ok" },
    totals: { branchCount: 1, openOrders: 1, kitchenQueue: 1, onlineDevices: 1, offlineDevices: 0, deadPrintJobs: 0 },
    kitchens: [{ branchId: "qa-kitchen", name: "QA oshxona", status: "OPEN", openOrders: 1, kitchenQueue: 1, onlineDevices: 1, offlineDevices: 0 }],
    dailyReports: [{ day: new Date().toISOString().slice(0, 10), completedOrders: 3, cancelledOrders: 1, completedOrderTotal: "91500" }],
    backup: { status: "verified", verifiedAt: new Date().toISOString(), bytes: 4096, archiveEntries: 18, restoreTested: false },
    diagnostics: [{ id: `qa-diagnostic-${suffix}`, service: "control_plane", code: "CONTROL_PLANE_UNREACHABLE", severity: "error", occurredAt: new Date().toISOString() }],
    events: [
      { id: `qa-event-${suffix}`, code: "KITCHEN_TICKET_CHANGED", branchId: "qa-kitchen", branchName: "QA oshxona", occurredAt: new Date().toISOString() },
      { id: `qa-alert-${suffix}`, code: "DEVICE_DISCONNECTED", branchId: "qa-kitchen", branchName: "QA oshxona", occurredAt: new Date().toISOString() },
      { id: `qa-ui-alert-${suffix}`, code: "PRINTER_FAILED", branchId: "qa-kitchen", branchName: "QA oshxona", occurredAt: new Date().toISOString() },
    ],
  };
  const posted = await request(base, `/platform/heartbeat/${site.siteKey}`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-bestteam-agent-token": agentToken }, body: JSON.stringify(heartbeat),
  });
  assert.equal(posted.status, 201, JSON.stringify(posted.body.error));
  const diagnostics = await request(base, `/platform/diagnostics?siteId=${site.id}&severity=error`, { headers: authorized });
  assert.equal(diagnostics.status, 200, JSON.stringify(diagnostics.body.error));
  assert.equal(diagnostics.body.data[0].code, "CONTROL_PLANE_UNREACHABLE");
  assert.equal(diagnostics.body.data[0].site.name, "QA Restaurant");
  const registry = await request(base, "/platform/sites", { headers: authorized });
  assert.equal(registry.body.data.find(item => item.id === site.id)?.agentStatus, "ONLINE");
  assert.equal(registry.body.data.find(item => item.id === site.id)?.heartbeat.backup.status, "verified");
  const activity = await request(base, `/platform/events?siteId=${site.id}`, { headers: authorized });
  assert.ok(activity.body.data.some(event => event.code === "KITCHEN_TICKET_CHANGED" && event.site.name === "QA Restaurant"));
  const reports = await request(base, `/platform/reports?days=7&siteId=${site.id}`, { headers: authorized });
  assert.equal(reports.status, 200, JSON.stringify(reports.body.error));
  assert.equal(reports.body.data.sites[0].name, "QA Restaurant");
  assert.equal(reports.body.data.sites[0].reports[0].completedOrders, 3);
  assert.equal(reports.body.data.daily.reduce((total, day) => total + day.completedOrderTotal, 0), 91500);
  const openIncidents = await request(base, `/platform/events?siteId=${site.id}&state=open`, { headers: authorized });
  assert.ok(openIncidents.body.data.some(event => event.code === "DEVICE_DISCONNECTED"));
  assert.ok(!openIncidents.body.data.some(event => event.code === "KITCHEN_TICKET_CHANGED"));
  const alertEvent = activity.body.data.find(event => event.code === "DEVICE_DISCONNECTED");
  assert.ok(alertEvent);
  const acknowledgement = await request(base, `/platform/events/${alertEvent.id}/acknowledge`, { method: "POST", headers: authorized });
  assert.equal(acknowledgement.status, 201);
  assert.ok(acknowledgement.body.data.acknowledgedAt);
  assert.equal(acknowledgement.body.data.acknowledgedById, signedIn.body.data.user.id);
  assert.equal(acknowledgement.body.data.acknowledgedBy.email, ownerEmail);
  const openAfterAcknowledgement = await request(base, `/platform/events?siteId=${site.id}&state=open`, { headers: authorized });
  assert.ok(!openAfterAcknowledgement.body.data.some(event => event.code === "DEVICE_DISCONNECTED"));
  const repeatedAcknowledgement = await request(base, `/platform/events/${alertEvent.id}/acknowledge`, { method: "POST", headers: authorized });
  assert.equal(repeatedAcknowledgement.body.data.acknowledgedAt, acknowledgement.body.data.acknowledgedAt);
  const rejectedAcknowledgement = await request(base, `/platform/events/${activity.body.data.find(event => event.code === "KITCHEN_TICKET_CHANGED").id}/acknowledge`, { method: "POST", headers: authorized });
  assert.equal(rejectedAcknowledgement.status, 400);
  const audit = await request(base, "/platform/audit?limit=50&offset=0", { headers: authorized });
  assert.ok(audit.body.data.entries.some(entry => entry.action === "PLATFORM_SITE_CREATED" && entry.user?.email === ownerEmail));
  assert.ok(audit.body.data.entries.some(entry => entry.action === "PLATFORM_EVENT_ACKNOWLEDGED" && entry.user?.email === ownerEmail));
  const searchedAudit = await request(base, `/platform/audit?limit=50&offset=0&q=${encodeURIComponent(ownerEmail)}`, { headers: authorized });
  assert.ok(searchedAudit.body.data.entries.length > 0);
  assert.ok(searchedAudit.body.data.entries.every(entry => entry.user?.email === ownerEmail));
  const kitchen = await request(base, `/platform/sites/${site.id}/events?branchId=qa-kitchen`, { headers: authorized });
  assert.ok(kitchen.body.data.some(event => event.branchId === "qa-kitchen"));

  const webPort = await new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const address = socket.address();
      socket.close(() => resolve(address.port));
    });
  });
  webServer = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(webPort), "-H", "127.0.0.1"], {
    cwd: webDir,
    env: { ...env, NODE_ENV: "development", NEXT_DIST_DIR: ".next-owner-qa", BESTTEAM_API_INTERNAL_URL: `http://127.0.0.1:${port}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let webLogs = "";
  webServer.stdout.on("data", chunk => { webLogs = (webLogs + chunk).slice(-5000); });
  webServer.stderr.on("data", chunk => { webLogs = (webLogs + chunk).slice(-5000); });
  const webBase = `http://127.0.0.1:${webPort}`;
  let webReady = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (webServer.exitCode !== null) throw new Error(`Owner web exited early: ${webLogs}`);
    try {
      const response = await fetch(`${webBase}/login`, { signal: globalThis.AbortSignal.timeout(3000) });
      if (response.status === 200) { webReady = true; break; }
    } catch { /* Wait for Next.js. */ }
    await sleep(300);
  }
  assert.ok(webReady, `Owner web did not become ready: ${webLogs}`);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/snap/bin/chromium", headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  await page.goto(`${webBase}/login`);
  await page.locator("form[aria-busy=false]").waitFor({ timeout: 15000 });
  await page.getByLabel("Login yoki telefon").fill(ownerEmail);
  await page.getByLabel("Parol").fill(ownerPassword);
  await page.getByRole("button", { name: "Kirish" }).click();
  await page.getByRole("heading", { name: "Bu hisob boshqa qurilmada ochiq" }).waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Bu qurilmada kirish" }).click();
  await page.getByRole("heading", { name: "Umumiy holat" }).waitFor({ timeout: 15_000 });
  authorized.Authorization = "Bearer " + await page.evaluate(() => JSON.parse(globalThis.sessionStorage.getItem("bestteam.owner.session")).accessToken);
  const revokedOwner = await request(base, "/auth/me", { headers: { Authorization: `Bearer ${accessToken}` } });
  assert.equal(revokedOwner.status, 401, "The earlier owner session must be revoked only following confirmed takeover.");
  const liveStatus = page.locator(".live-label");
  await liveStatus.waitFor();
  assert.match(await liveStatus.getAttribute("title"), /Ma'lumotlar bazasi: ok; Redis:/);
  await page.getByText("QA Restaurant").first().waitFor();
  const visualState = await page.evaluate(() => {
    const background = globalThis.getComputedStyle(globalThis.document.body, "::before");
    const surface = globalThis.getComputedStyle(globalThis.document.querySelector(".metric"));
    const logo = globalThis.document.querySelector(".brand-mark img");
    return {
      backgroundImage: background.backgroundImage,
      backgroundPosition: background.position,
      surfaceBackground: surface.backgroundColor,
      logoObjectFit: logo ? globalThis.getComputedStyle(logo).objectFit : "missing",
      logoLoaded: Boolean(logo && logo.tagName === "IMG" && logo.complete && logo.naturalWidth > 0),
    };
  });
  assert.equal(visualState.backgroundImage, "none", "Operational pages must not use decorative full-screen artwork.");
  assert.equal(visualState.surfaceBackground, "rgb(255, 255, 255)", "Operational metric surfaces must be opaque and readable.");
  assert.equal(visualState.logoObjectFit, "contain");
  assert.ok(visualState.logoLoaded, "The complete BestTeam logo must load without cropping.");
  assert.equal(await page.locator(".metric-link").count(), 4, "Every overview metric must be actionable.");
  const screenshotDir = process.env.BESTTEAM_QA_SCREENSHOT_DIR;
  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, "owner-desktop.png"), fullPage: true });
  }
  await page.locator(".metric-link").first().click();
  await page.getByRole("heading", { name: "Monitoring xizmatlari" }).waitFor();
  await page.getByRole("link", { name: "Umumiy holat" }).click();
  await page.getByRole("heading", { name: "Umumiy holat" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const mobileState = await page.evaluate(() => {
    const sidebar = globalThis.document.querySelector(".sidebar");
    return {
      width: globalThis.innerWidth,
      sidebarOpen: Boolean(sidebar?.classList.contains("sidebar-open")),
      sidebarRight: sidebar?.getBoundingClientRect().right ?? 0,
      overflow: globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    };
  });
  assert.equal(mobileState.width, 390, `Unexpected mobile viewport: ${JSON.stringify(mobileState)}`);
  assert.equal(mobileState.sidebarOpen, false, `Mobile navigation must start closed: ${JSON.stringify(mobileState)}`);
  assert.ok(mobileState.sidebarRight <= 1, `Closed mobile sidebar remains visible: ${JSON.stringify(mobileState)}`);
  assert.equal(mobileState.overflow, false, "BestTeam owner dashboard must not overflow horizontally on mobile.");
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, "owner-mobile.png"), fullPage: true });
  }
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.getByRole("link", { name: "Hodisalar" }).click();
  await page.getByText("Printerda xato").waitFor();
  const alertRow = page.locator(".global-event").filter({ hasText: "Printerda xato" });
  assert.equal(await alertRow.locator(".global-event-icon.tone-danger").count(), 1, "Printer failure must be danger");
  await alertRow.getByRole("button", { name: "Ko'rib chiqildi" }).click();
  await alertRow.getByText(ownerEmail).waitFor();
  await page.getByRole("button", { name: "Ko'rib chiqilgan" }).click();
  await page.getByText("Printerda xato").waitFor();
  assert.equal(await page.locator(".global-event").filter({ hasText: "Printerda xato" }).getByRole("button", { name: "Ko'rib chiqildi" }).count(), 0);
  const openFilter = page.getByRole("button", { name: "Ochiq", exact: true });
  const openResponse = page.waitForResponse(response => response.url().includes("/platform/events?") && response.url().includes("state=open") && response.ok());
  await openFilter.click();
  await openResponse;
  await page.waitForFunction(() => !globalThis.document.querySelector(".global-event-copy strong") || ![...globalThis.document.querySelectorAll(".global-event-copy strong")].some(node => ["Printerda xato", "Qurilma uzildi", "Oshxona buyurtmani yangiladi"].includes(node.textContent.trim())));
  // Public probes may legitimately add new open incidents during this test.
  assert.equal(await page.locator(".global-event").filter({ hasText: "Printerda xato" }).count(), 0);
  assert.equal(await page.locator(".global-event").filter({ hasText: "Qurilma uzildi" }).count(), 0);
  assert.equal(await page.locator(".global-event").filter({ hasText: "Oshxona buyurtmani yangiladi" }).count(), 0);
  // Navigation only needs a recent count, not a full tenant registry.
  const tenantFetches = [];
  const trackTenantRequests = request => { if (new URL(request.url()).pathname === "/api/v1/platform/tenants" && request.method() === "GET") tenantFetches.push(request.url()); };
  page.on("request", trackTenantRequests);
  const tenantReload = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/platform/tenants" && response.ok());
  await page.getByRole("link", { name: "Umumiy holat" }).click();
  await tenantReload;
  await page.waitForFunction(() => globalThis.document.querySelector(".nav-count")?.textContent !== "—");
  const freshCountRequests = tenantFetches.length;
  await page.getByRole("link", { name: "Boshqaruv jurnali" }).click();
  await page.getByRole("heading", { name: "Boshqaruv jurnali" }).waitFor();
  await page.getByText("Restoran monitoringga qo'shildi").waitFor();
  await page.getByText(ownerEmail).waitFor();
  await page.getByRole("link", { name: "Hisobotlar" }).click();
  await page.getByRole("heading", { name: "Hisobotlar" }).waitFor();
  await page.locator(".report-day").first().waitFor();
  assert.equal(await page.locator(".report-day").count(), 14);
  assert.equal(tenantFetches.length, freshCountRequests, "Recent authenticated navigation count must avoid redundant tenant registry GETs");
  page.off("request", trackTenantRequests);

  assert.equal(await page.locator(".metrics .metric strong").first().textContent(), "3");
  await page.route("**/api/v1/platform/reports?*", async route => {
    await new Promise(resolve => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.locator(".topbar").getByRole("button", { name: "Yangilash" }).click();
  await page.getByText("Yangilanmoqda", { exact: false }).first().waitFor();
  assert.equal(await page.locator(".report-day").count(), 14, "Refreshing a valid report must preserve the chart");
  assert.equal(await page.locator(".metrics .metric strong").first().textContent(), "3");
  assert.equal(await page.getByRole("button", { name: "CSV yuklab olish" }).isDisabled(), true, "CSV is disabled during refresh");
  await page.waitForFunction(() => !globalThis.document.querySelector(".report-chart") || !globalThis.document.querySelector(".section-meta[role=status]")?.textContent?.includes("Yangilanmoqda"));
  assert.equal(await page.locator(".report-day").count(), 14);
  await page.unroute("**/api/v1/platform/reports?*");

  await page.getByRole("link", { name: "Texnik xatolar" }).click();
  await page.getByRole("heading", { name: "Texnik xatolar" }).waitFor();
  await page.getByText("Markaziy panelga ulanish uzildi").waitFor();
  await page.goto(`${webBase}/restaurants/${site.id}`);
  await page.getByText("Arxiv tekshirildi").waitFor();
  await page.getByText("Tiklash sinovi hali o'tkazilmagan").waitFor();
  await page.getByRole("link", { name: "Umumiy holat" }).click();
  await page.getByRole("button", { name: "Monitoringga ulash" }).click();
  await page.getByRole("dialog").getByLabel("Loyiha nomi").fill("QA From Browser");
  await page.getByRole("dialog").getByLabel("Loyiha kodi").fill("FAST_FOOD");
  await page.getByRole("dialog").getByLabel("Sayt manzili").fill("http://localhost");
  await page.getByRole("dialog").getByLabel("API holat manzili").fill(`https://example.com/browser-${suffix}/health`);
  await page.getByRole("dialog").getByRole("button", { name: "Saqlash" }).click();
  await page.getByRole("dialog").getByRole("alert").getByText("Faqat ommaviy domenning HTTPS manzili qabul qilinadi.").waitFor();
  await page.getByRole("dialog").getByLabel("Sayt manzili").fill(`https://example.com/browser-${suffix}`);
  await page.getByRole("dialog").getByRole("button", { name: "Saqlash" }).click();
  await page.locator(".token-field").waitFor({ timeout: 15_000 });
  const afterBrowser = await request(base, "/platform/sites", { headers: authorized });
  assert.ok(afterBrowser.body.data.some(item => item.name === "QA From Browser"));

  // Exercise actual screens with the isolated owner session, not mocked DOM.
  const views = [
    ["overview", "/", "Umumiy holat"], ["restaurants", "/restaurants", "Monitoring xizmatlari"],
    ["tenants", "/tenants", "Restoran tenantlari"], ["reports", "/reports", "Hisobotlar"],
    ["activity", "/activity", "Hodisalar"], ["diagnostics", "/diagnostics", "Texnik xatolar"],
    ["audit", "/audit", "Boshqaruv jurnali"], ["detail", `/restaurants/${site.id}`, "QA Restaurant"],
  ];
  for (const [label, path, heading] of views) {
    await page.setViewportSize({ width: 1366, height: 850 });
    await page.goto(webBase + path);
    await page.getByRole("heading", { name: heading, exact: true }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(350);
    if (label === "tenants") {
      await page.locator(".tenant-registry-table tbody tr").first().waitFor();
      const row = await page.locator(".tenant-registry-table tbody tr").first().boundingBox();
      const action = await page.locator(".tenant-registry-table tbody tr").first().getByRole("button", { name: "Boshqarish", exact:true }).boundingBox();
      assert.ok(row && row.height <= 280, "Desktop domain layout must not become excessively tall");
      assert.ok(action && action.x >= 0 && action.x + action.width <= 1366 && action.y + action.height <= 850, "Desktop manage must fit first viewport");
      console.log("Desktop tenant row:", JSON.stringify({row, action}));
    }
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, label + "-desktop.png"), fullPage: true });
    for (const width of [320, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1);
      assert.equal(overflow, false, `${label} overflows at ${width}px`);
      if (label === "tenants") {
        const action = await page.locator(".tenant-registry-table tbody tr").first().getByRole("button", { name: "Boshqarish", exact:true }).boundingBox();
        assert.ok(action && action.x >= 0 && action.x + action.width <= width + 1, `Manage action must be visible horizontally at ${width}px`);
      }
      if (label === "detail" && width <= 430) {
        const kitchen = page.locator(".kitchen-overview-table");
        if (await kitchen.count()) assert.equal(await kitchen.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, "Kitchen table must fit mobile width");
      }

      if (width === 390 && screenshotDir) { await page.waitForTimeout(250); await page.screenshot({ path: join(screenshotDir, label + "-mobile.png"), fullPage: true }); }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(webBase + "/tenants");
  await page.getByRole("button", { name: "Yangi restoran" }).waitFor();
  await page.locator(".tenant-registry-table tbody tr").first().waitFor();
  const firstRestaurant = await page.locator(".tenant-registry-table tbody tr").first().boundingBox();
  const firstManage = await page.locator(".tenant-registry-table tbody tr").first().getByRole("button", { name: "Boshqarish", exact:true }).boundingBox();
  console.log("Mobile tenant fold:", JSON.stringify({firstRestaurant, firstManage}));
  assert.ok(firstRestaurant && firstRestaurant.y <= 450, "First tenant must start within 450px of top");
  assert.ok(firstManage && firstManage.y + firstManage.height <= 844, "Manage action must fit first viewport");
  await page.waitForTimeout(300);
  const mobileLabels = await page.evaluate(() => {
    const manage = globalThis.document.querySelector(".tenant-registry-table tbody tr td:nth-child(8) button");
    const filter = globalThis.document.querySelector(".view-tenants .toolbar select");
    const style = globalThis.getComputedStyle(filter);
    const canvas = globalThis.document.createElement("canvas").getContext("2d");
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const text = filter.selectedOptions[0].textContent;
    const metrics = canvas.measureText(text);
    return { background: globalThis.getComputedStyle(manage).backgroundColor, foreground: globalThis.getComputedStyle(manage).color, filterWidth: filter.clientWidth, textWidth: metrics.width };
  });
  assert.equal(mobileLabels.background, "rgb(21, 85, 182)");
  assert.equal(mobileLabels.foreground, "rgb(255, 255, 255)");
  assert.ok(mobileLabels.filterWidth >= mobileLabels.textWidth + 4, "Filter label must fit without cropping");
  console.log("Mobile label and contrast:", JSON.stringify(mobileLabels));

  await page.getByRole("button", { name: "Yangi restoran" }).click();
  const onboarding = page.getByRole("dialog", { name: "Yangi restoran" });
  await onboarding.waitFor();
  assert.ok(await onboarding.evaluate(node => node.contains(globalThis.document.activeElement)), "Modal must receive focus.");
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    assert.ok(await onboarding.evaluate(node => node.contains(globalThis.document.activeElement)), "Tab must stay in the modal.");
  }
  await page.keyboard.press("Escape");
  await onboarding.waitFor({ state: "hidden" });
  assert.ok(await page.getByRole("button", { name: "Yangi restoran" }).evaluate(node => node === globalThis.document.activeElement), "Modal must restore trigger focus.");
  console.log("Eight real owner views tested at six widths; modal keyboard focus and Escape passed.");

  const tenantBHost = `qa-restaurant-b-${suffix}.example.test`;
  const sharedPhone = "+998901234567";
  const codeA = "135791";
  const codeB = "246802";
  const qaPool = new Pool({ connectionString: env.DATABASE_URL });
  const qaPrisma = new PrismaClient({ adapter: new PrismaPg(qaPool) });
  try {
    await qaPrisma.restaurantTenant.update({ where: { id: tenantBId }, data: { status: "ACTIVE" } });
    for (const testTenantId of [tenantAId, tenantBId]) {
      for (const code of ["CUSTOMER_WEB", "WEB_ORDERS"]) {
        await qaPrisma.tenantFeature.upsert({ where: { tenantId_code: { tenantId: testTenantId, code } }, create: { tenantId: testTenantId, code, isEnabled: true }, update: { isEnabled: true } });
      }
    }
    await qaPrisma.branch.updateMany({ where: { tenantId: tenantAId }, data: { isActive: false } });
    const tenantABranch = await qaPrisma.branch.create({
      data: { code: `QAA_${suffix}`, tenantId: tenantAId, name: "QA tenant A branch" },
    });
    await qaPrisma.branch.update({ where: { id: tenantBBranchId }, data: { isActive: true } });
    await qaPrisma.tenantDomain.create({
      data: { hostname: tenantBHost, tenantId: tenantBId, status: "VERIFIED", verifiedAt: new Date() },
    });
    await qaPrisma.setting.createMany({ data: [
      { tenantId: tenantAId, key: "customer_delivery_fee", value: "1100", isPublic: true },
      { tenantId: tenantBId, key: "customer_delivery_fee", value: "2200", isPublic: true },
    ] });
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await qaPrisma.customerVerificationChallenge.createMany({ data: [
      { tenantId: tenantAId, phone: sharedPhone, codeHash: await hash(codeA, 4), expiresAt },
      { tenantId: tenantBId, phone: sharedPhone, codeHash: await hash(codeB, 4), expiresAt },
    ] });

    // Real isolated ledger rows, not hand-authored report payloads. The
    // locally built heartbeat must partition *all* tenant business data.
    const createdMonitorB = await request(base, "/platform/sites", {
      method: "POST", headers: authorized,
      body: JSON.stringify({ tenantId: tenantBId, name: "QA Restaurant B", productCode: "FAST_FOOD", websiteUrl: "https://example.com", apiHealthUrl: "https://example.com/health" }),
    });
    assert.equal(createdMonitorB.status, 201);
    const { site: monitorB, agentToken: tokenB } = createdMonitorB.body.data;
    for (const [testTenantId, testBranchId, amount, label] of [
      [tenantAId, tenantABranch.id, 100000, "A"],
      [tenantBId, tenantBBranchId, 250000, "B"],
    ]) {
      await qaPrisma.order.create({ data: {
        tenantId: testTenantId, branchId: testBranchId, orderNumber: `QA-REPORT-${label}-${suffix}`,
        source: "POS", type: "TAKEAWAY", status: "COMPLETED", orderState: "COMPLETED",
        subtotal: amount, total: amount, closedAt: new Date(),
      } });
    }
    const { PlatformMonitoringService } = await import("../dist/modules/platform-monitoring/platform-monitoring.service.js");
    const monitoringService = new PlatformMonitoringService(Object.assign(qaPrisma, { checkHealth: async () => undefined }), { getClient: () => null });
    const localA = await monitoringService.buildLocalHeartbeat(site.siteKey, agentToken);
    const localB = await monitoringService.buildLocalHeartbeat(monitorB.siteKey, tokenB);
    assert.equal(localA.reportTenantId, tenantAId);
    assert.equal(localB.reportTenantId, tenantBId);
    assert.deepEqual(localA.kitchens.map(branch => branch.branchId), [tenantABranch.id]);
    assert.deepEqual(localB.kitchens.map(branch => branch.branchId), [tenantBBranchId]);
    assert.equal(localA.dailyReports.reduce((total, day) => total + Number(day.completedOrderTotal), 0), 100000);
    assert.equal(localB.dailyReports.reduce((total, day) => total + Number(day.completedOrderTotal), 0), 250000);
    const unbound = await monitoringService.buildLocalHeartbeat(site.siteKey, "invalid-token");
    assert.equal(unbound.reportTenantId, undefined);
    assert.deepEqual(unbound.kitchens, []);
    const postScoped = (key, token, payload) => request(base, `/platform/heartbeat/${key}`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-bestteam-agent-token": token }, body: JSON.stringify(payload),
    });
    assert.equal((await postScoped(site.siteKey, agentToken, localB)).status, 401);
    assert.equal((await postScoped(site.siteKey, agentToken, localA)).status, 201);
    assert.equal((await postScoped(monitorB.siteKey, tokenB, localB)).status, 201);
    const actualReports = await request(base, "/platform/reports?days=7", { headers: authorized });
    assert.equal(actualReports.status, 200);
    assert.equal(actualReports.body.data.daily.reduce((sum, day) => sum + day.completedOrderTotal, 0), 350000);
    assert.equal(actualReports.body.data.sites.find(row => row.siteId === site.id).reports[0].completedOrderTotal, 100000);
    assert.equal(actualReports.body.data.sites.find(row => row.siteId === monitorB.id).reports[0].completedOrderTotal, 250000);
    const auditLog = await request(base, "/platform/audit?limit=100", { headers: authorized });
    for (const action of ["PLATFORM_TENANT_BRANCH_CREATED", "PLATFORM_TENANT_MEMBERSHIP_CREATED", "PLATFORM_TENANT_MEMBERSHIP_SUSPENDED", "PLATFORM_TENANT_FEATURES_UPDATED"]) {
      assert.ok(auditLog.body.data.entries.some(entry => entry.action === action), `Missing audit action ${action}`);
    }
    console.log("Scoped heartbeat A/B proof: A=100000, B=250000, total=350000; wrong-token/scope denial and audit coverage passed.");

    // Each tenant owns branchless catalog and standalone homepage artwork.
    // Matching category/product codes must never turn into shared ownership.
    const fixtures = {};
    for (const [label, tenantId, host] of [["A", tenantAId, tenantHost], ["B", tenantBId, tenantBHost]]) {
      const category = await qaPrisma.category.create({ data: { tenantId, code: "LAVASH", name: `QA ${label} category` } });
      const product = await qaPrisma.product.create({ data: { tenantId, categoryId: category.id, code: "BIG_LAVASH", name: `QA ${label} product`, sellingPrice: label === "A" ? 10000 : 25000 } });
      const hero = await qaPrisma.homepageHeroSlide.create({ data: { tenantId, title: `QA ${label} hero`, imageUrl: "https://example.com/fixture.png" } });
      const promotion = await qaPrisma.promotion.create({ data: { tenantId, title: `QA ${label} promotion` } });
      fixtures[label] = { tenantId, host, category, product, hero, promotion };
    }
    for (const [own, foreign] of [[fixtures.A, fixtures.B], [fixtures.B, fixtures.A]]) {
      const headers = { host: own.host };
      const cats = await request(base, "/customer/menu/categories", { headers });
      const products = await request(base, "/customer/menu/products", { headers });
      const home = await request(base, "/customer/home", { headers });
      for (const response of [cats, products, home]) assert.equal(response.status, 200, JSON.stringify(response.body.error));
      assert.ok(cats.body.data.some(row => row.id === own.category.id));
      assert.ok(!cats.body.data.some(row => row.id === foreign.category.id));
      assert.ok(products.body.data.some(row => row.id === own.product.id));
      assert.ok(!products.body.data.some(row => row.id === foreign.product.id));
      assert.ok(home.body.data.heroSlides.some(row => row.id === own.hero.id));
      assert.ok(!home.body.data.heroSlides.some(row => row.id === foreign.hero.id));
      assert.ok(home.body.data.promotions.some(row => row.id === own.promotion.id));
      assert.ok(!home.body.data.promotions.some(row => row.id === foreign.promotion.id));
      assert.equal((await request(base, "/customer/menu/products/" + foreign.product.id, { headers })).status, 404);
    }
    const customCategory = await qaPrisma.category.create({ data: { tenantId: tenantBId, code: "QA_CUSTOM_CATEGORY", name: "Other restaurant category" } });
    const customProduct = await qaPrisma.product.create({ data: { tenantId: tenantBId, categoryId: customCategory.id, code: "WATER", name: "Other restaurant water", sellingPrice: 1000 } });
    const customCats = await request(base, "/customer/menu/categories", { headers: { host: tenantBHost } });
    const customProducts = await request(base, "/customer/menu/products", { headers: { host: tenantBHost } });
    assert.ok(customCats.body.data.some(row => row.id === customCategory.id), "A non-Mazetto category code must not be hidden.");
    assert.ok(customProducts.body.data.some(row => row.id === customProduct.id), "A non-Mazetto product may use a code that is legacy only for Mazetto.");
    console.log("Tenant catalog and homepage A/B: identical branchless product/category codes, standalone hero/promo isolated; foreign product detail denied.");
    // Direct POS service on the same disposable database: exercise real Prisma
    // predicates without creating orders, printing, or touching payment state.
    const { OrdersService } = await import("../dist/modules/orders/orders.service.js");
    const posService = new OrdersService(qaPrisma, {}, {});
    for (const [own, foreign, branchId] of [[fixtures.A, fixtures.B, tenantABranch.id], [fixtures.B, fixtures.A, tenantBBranchId]]) {
      const actor = { id: "qa-pos", branchId, isGlobalScope: false, roles: ["CASHIER"], permissions: ["POS_USE"] };
      const pos = await posService.listPosCatalog(actor);
      assert.ok(pos.categories.some(row => row.id === own.category.id));
      assert.ok(!pos.categories.some(row => row.id === foreign.category.id));
      assert.ok(pos.products.some(row => row.id === own.product.id));
      assert.ok(!pos.products.some(row => row.id === foreign.product.id));
      if (own.tenantId === tenantBId) assert.ok(pos.products.some(row => row.id === customProduct.id));
      const snapshot = await posService.createItemSnapshot(qaPrisma, branchId, own.tenantId, { productId: own.product.id, quantity: 1 }, { requireCanonical: true });
      assert.equal(Number(snapshot.totalPrice), Number(own.product.sellingPrice));
      await assert.rejects(posService.createItemSnapshot(qaPrisma, branchId, own.tenantId, { productId: foreign.product.id, quantity: 1 }, { requireCanonical: true }), /Product not found or unavailable/);
    }
    console.log("POS catalog and immutable item price snapshot partitioned A/B; foreign product denied, no order created.");
    const secondABranch = await qaPrisma.branch.create({ data: { code: `QAASIDE_${suffix}`, tenantId: tenantAId, name: "QA tenant A side branch", isActive: false } });
    const sideCategory = await qaPrisma.category.create({ data: { tenantId: tenantAId, branchId: secondABranch.id, code: "DRINKS", name: "Side branch category" } });
    const sideProduct = await qaPrisma.product.create({ data: { tenantId: tenantAId, categoryId: sideCategory.id, code: "QA_SIDE_PRODUCT", name: "Side branch product", sellingPrice: 3500 } });
    const mainActor = { id: "qa-pos", branchId: tenantABranch.id, isGlobalScope: false, roles: ["CASHIER"], permissions: ["POS_USE"] };
    const mainPos = await posService.listPosCatalog(mainActor);
    assert.ok(!mainPos.categories.some(row => row.id === sideCategory.id));
    assert.ok(!mainPos.products.some(row => row.id === sideProduct.id));
    await assert.rejects(posService.createItemSnapshot(qaPrisma, tenantABranch.id, tenantAId, { productId: sideProduct.id, quantity: 1 }, { requireCanonical: true }), /Product not found or unavailable/);
    const sidePos = await posService.listPosCatalog({ ...mainActor, branchId: secondABranch.id });
    assert.ok(sidePos.categories.some(row => row.id === sideCategory.id));
    assert.ok(sidePos.products.some(row => row.id === sideProduct.id));
    console.log("POS branch isolation: branchless product in branch-specific category is only listed and priced at its own branch.");
    const { InventoryService } = await import("../dist/modules/inventory/inventory.service.js");
    const { RecipesService } = await import("../dist/modules/recipes/recipes.service.js");
    const inventory = new InventoryService(qaPrisma);
    const recipes = new RecipesService(qaPrisma);
    const inventoryFixtures = [];
    for (const [own, branchId, price, quantity] of [[fixtures.A, tenantABranch.id, 12, 3], [fixtures.B, tenantBBranchId, 24, 8]]) {
      const ingredient = await qaPrisma.ingredient.create({ data: { tenantId: own.tenantId, name: "QA Salt", unit: "KG", costPerUnit: price } });
      const warehouse = await qaPrisma.warehouse.create({ data: { branchId, name: "QA Warehouse" } });
      const variant = await qaPrisma.productVariant.create({ data: { productId: own.product.id, code: "QA_OWNED", name: "QA variant", sellingPrice: own.product.sellingPrice } });
      await qaPrisma.stock.create({ data: { ingredientId: ingredient.id, warehouseId: warehouse.id, quantity } });
      const actor = { id: "qa-inventory", branchId, isGlobalScope: false, roles: ["ADMIN"], permissions: ["INVENTORY_VIEW", "RECIPE_MANAGE"] };
      await recipes.upsertRecipe({ variantId: variant.id, items: [{ ingredientId: ingredient.id, quantity: 1, unit: "KG" }] }, actor);
      inventoryFixtures.push({ actor, ingredient, warehouse, variant, quantity, price });
    }
    for (const [own, foreign] of [[inventoryFixtures[0], inventoryFixtures[1]], [inventoryFixtures[1], inventoryFixtures[0]]]) {
      const ingredients = await inventory.listIngredients(own.actor);
      assert.ok(ingredients.some(row => row.id === own.ingredient.id));
      assert.ok(!ingredients.some(row => row.id === foreign.ingredient.id));
      const stock = await inventory.getStock({}, own.actor);
      assert.ok(stock.some(row => row.ingredient.id === own.ingredient.id && Number(row.currentQuantity) === own.quantity));
      assert.ok(!stock.some(row => row.ingredient.id === foreign.ingredient.id));
      const cost = await inventory.getCost({}, own.actor);
      assert.equal(Number(cost.totalInventoryValue), own.quantity * own.price);
      await assert.rejects(inventory.createMovement({ ingredientId: foreign.ingredient.id, warehouseId: own.warehouse.id, type: "IN", quantity: 1 }, own.actor), /Ingredient not found/);
      const ownRecipe = await recipes.getRecipeByVariant(own.variant.id, own.actor);
      assert.equal(ownRecipe.items[0].ingredientId, own.ingredient.id);
      await assert.rejects(recipes.getRecipeByVariant(foreign.variant.id, own.actor), /Recipe not found/);
      await assert.rejects(recipes.upsertRecipe({ variantId: own.variant.id, items: [{ ingredientId: foreign.ingredient.id, quantity: 1, unit: "KG" }] }, own.actor), /Active recipe ingredient not found/);
      assert.equal((await recipes.getRecipeByVariant(own.variant.id, own.actor)).items[0].ingredientId, own.ingredient.id);
    }
    console.log("Inventory A/B service proof: same ingredient name, independent quantity and cost, foreign movement and recipe edits denied, own recipe preserved.");




    const branchesA = await request(base, "/customer/branches", { headers: { host: tenantHost } });
    const branchesB = await request(base, "/customer/branches", { headers: { host: tenantBHost } });
    assert.equal(branchesA.status, 200, JSON.stringify(branchesA.body.error));
    assert.equal(branchesB.status, 200, JSON.stringify(branchesB.body.error));
    assert.deepEqual(branchesA.body.data.map(branch => branch.id), [tenantABranch.id]);
    assert.deepEqual(branchesB.body.data.map(branch => branch.id), [tenantBBranchId]);
    const publicSettingsA = await request(base, "/settings/public", { headers: { host: tenantHost } });
    const publicSettingsB = await request(base, "/settings/public", { headers: { host: tenantBHost } });
    assert.equal(publicSettingsA.status, 200, JSON.stringify(publicSettingsA.body.error));
    assert.equal(publicSettingsB.status, 200, JSON.stringify(publicSettingsB.body.error));
    assert.equal(publicSettingsA.body.data.customerDeliveryFee, 1100);
    assert.equal(publicSettingsB.body.data.customerDeliveryFee, 2200);

    const updateTenantSetting = (host, token, value) => request(base, "/settings/customer_delivery_fee", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", host, Authorization: "Bearer " + token },
      body: JSON.stringify({ value: String(value) }),
    });
    const crossTenantSettingUpdate = await updateTenantSetting(tenantBHost, restaurantAdminToken, 2600);
    assert.ok([401, 403].includes(crossTenantSettingUpdate.status),
      "Tenant A's staff token must not update tenant B's settings.");
    const homeAdminA = { "Content-Type": "application/json", host: tenantHost, Authorization: "Bearer " + staffRefresh.body.data.tokens.accessToken };
    const ownedHeroesA = await request(base, "/homepage/hero-slides", { headers: homeAdminA });
    assert.equal(ownedHeroesA.status, 200, JSON.stringify(ownedHeroesA.body.error));
    assert.ok(ownedHeroesA.body.data.some(row => row.id === fixtures.A.hero.id));
    assert.ok(!ownedHeroesA.body.data.some(row => row.id === fixtures.B.hero.id));
    const crossHeroPatch = await request(base, "/homepage/hero-slides/" + fixtures.B.hero.id, { method: "PATCH", headers: homeAdminA, body: JSON.stringify({ title: "Forbidden edit" }) });
    assert.equal(crossHeroPatch.status, 404);
    const staffLoginBConflict = await request(base, "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", host: tenantBHost },
      body: JSON.stringify({ identifier: "qa-staff@bestteam.invalid", password: staffPassword }),
    });
    assert.equal(staffLoginBConflict.status, 409);
    const staffLoginB = await request(base, "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", host: tenantBHost },
      body: JSON.stringify({ identifier: "qa-staff@bestteam.invalid", password: staffPassword, sessionTakeoverToken: staffLoginBConflict.body.error.details.sessionTakeoverToken }),
    });
    assert.equal(staffLoginB.status, 201, JSON.stringify(staffLoginB.body.error));
    assert.equal(staffLoginB.body.data.user.tenantId, tenantBId);
    const settingsUpdateB = await updateTenantSetting(tenantBHost, staffLoginB.body.data.tokens.accessToken, 2500);
    assert.equal(settingsUpdateB.status, 200, JSON.stringify(settingsUpdateB.body.error));
    const settingsAfterWriteA = await request(base, "/settings/public", { headers: { host: tenantHost } });
    const settingsAfterWriteB = await request(base, "/settings/public", { headers: { host: tenantBHost } });
    assert.equal(settingsAfterWriteA.body.data.customerDeliveryFee, 1100);
    assert.equal(settingsAfterWriteB.body.data.customerDeliveryFee, 2500);

    const verify = (host, code, name) => request(base, "/customer/auth/verify-code", {
      method: "POST",
      headers: { "Content-Type": "application/json", host },
      body: JSON.stringify({ phone: sharedPhone, code, name }),
    });
    const crossTenantCode = await verify(tenantHost, codeB, "Wrong tenant");
    assert.equal(crossTenantCode.status, 401, "Tenant B's OTP must not authenticate on tenant A's host.");
    const customerAResponse = await verify(tenantHost, codeA, "Tenant A customer");
    const customerBResponse = await verify(tenantBHost, codeB, "Tenant B customer");
    assert.equal(customerAResponse.status, 201, JSON.stringify(customerAResponse.body.error));
    assert.equal(customerBResponse.status, 201, JSON.stringify(customerBResponse.body.error));
    const customerA = customerAResponse.body.data;
    const customerB = customerBResponse.body.data;
    assert.equal(customerA.customer.tenantId, tenantAId);
    assert.equal(customerB.customer.tenantId, tenantBId);
    assert.notEqual(customerA.customer.id, customerB.customer.id);

    // True authenticated customer quote under each restaurant domain. No actual
    // orders or payments are created, and foreign products remain unpriceable.
    await qaPrisma.branch.updateMany({ where: { id: { in: [tenantABranch.id, tenantBBranchId] } }, data: { acceptsOrders: true, pickupEnabled: true } });
    const quote = (host, accessToken, branchId, productId) => request(base, "/customer/checkout/quote", {
      method: "POST", headers: { "Content-Type": "application/json", host, Authorization: "Bearer " + accessToken },
      body: JSON.stringify({ branchId, type: "PICKUP", items: [{ productId, quantity: 1 }] }),
    });
    const quoteA = await quote(tenantHost, customerA.tokens.accessToken, tenantABranch.id, fixtures.A.product.id);
    const quoteB = await quote(tenantBHost, customerB.tokens.accessToken, tenantBBranchId, fixtures.B.product.id);
    assert.equal(quoteA.status, 201, JSON.stringify(quoteA.body.error));
    assert.equal(quoteB.status, 201, JSON.stringify(quoteB.body.error));
    assert.equal(Number(quoteA.body.data.subtotal), 10000);
    assert.equal(Number(quoteB.body.data.subtotal), 25000);
    assert.equal((await quote(tenantHost, customerA.tokens.accessToken, tenantABranch.id, fixtures.B.product.id)).status, 404);
    assert.equal((await quote(tenantBHost, customerB.tokens.accessToken, tenantBBranchId, fixtures.A.product.id)).status, 404);
    await qaPrisma.category.update({ where: { id: fixtures.B.category.id }, data: { isActive: false } });
    const hiddenProduct = await request(base, "/customer/menu/products/" + fixtures.B.product.id, { headers: { host: tenantBHost } });
    assert.equal(hiddenProduct.status, 404);
    assert.equal((await quote(tenantBHost, customerB.tokens.accessToken, tenantBBranchId, fixtures.B.product.id)).status, 404);
    await qaPrisma.category.update({ where: { id: fixtures.B.category.id }, data: { isActive: true } });
    console.log("Tenant customer quotes A=10000/B=25000, foreign and inactive product price denied, staff foreign hero edit denied.");
    const customerMe = (host, accessToken) => request(base, "/customer/auth/me", {
      headers: { host, Authorization: `Bearer ${accessToken}` },
    });
    assert.equal((await customerMe(tenantBHost, customerA.tokens.accessToken)).status, 401,
      "Tenant A's access token must not authenticate on tenant B's host.");
    assert.equal((await customerMe(tenantHost, customerB.tokens.accessToken)).status, 401,
      "Tenant B's access token must not authenticate on tenant A's host.");

    const refresh = (host, refreshToken) => request(base, "/customer/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", host },
      body: JSON.stringify({ refreshToken }),
    });
    assert.equal((await refresh(tenantBHost, customerA.tokens.refreshToken)).status, 401,
      "Tenant A's refresh token must not rotate on tenant B's host.");
    assert.equal((await refresh(tenantHost, customerB.tokens.refreshToken)).status, 401,
      "Tenant B's refresh token must not rotate on tenant A's host.");
    const refreshedB = await refresh(tenantBHost, customerB.tokens.refreshToken);
    assert.equal(refreshedB.status, 201, JSON.stringify(refreshedB.body.error));
    assert.equal(refreshedB.body.data.customer.tenantId, tenantBId);
    console.log("Isolated A/B proof passed: verified domains isolate branches, same-phone OTP identities, access tokens, and refresh tokens.");
  } finally {
    await qaPrisma.$disconnect();
    await qaPool.end();
  }

  console.log("Shared-backend QA passed: migrations, platform bootstrap, tenant-bound login/refresh, unknown-host denial, membership onboarding, role isolation, monitoring, reports, activity, audit.");
  console.log("Owner web end-to-end QA passed: real login, reports, diagnostics, backup evidence, and site registration through the Next.js proxy.");
} finally {
  if (browser) await browser.close();
  if (webServer && webServer.exitCode === null) {
    webServer.kill("SIGTERM");
    await Promise.race([new Promise(resolve => webServer.once("exit", resolve)), sleep(5000)]);
    if (webServer.exitCode === null) webServer.kill("SIGKILL");
  }
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([new Promise(resolve => server.once("exit", resolve)), sleep(5000)]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  if (created) docker("exec", container, "dropdb", "-U", user, "--force", database);
}
