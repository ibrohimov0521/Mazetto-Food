import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { hash } from "bcryptjs";
import { OrderSource, OrderStatus, OrderType } from "@prisma/client";
import { PrismaService } from "../src/prisma/prisma.service";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";

// Run after migrate deploy against a disposable PostgreSQL database. Backend
// must be bound to loopback, use the same database, and listen on port 15439.
async function main() {
  assertDisposableLoopbackDatabase(process.env.DATABASE_URL, "tv_device_qa", "15438");
  const db = new PrismaService();
  await db.$connect();
  const run = randomUUID();
  const domain = `tv-${run}.example.test`;
  const domainB = `tv-b-${run}.example.test`;
  const password = "fixture-only-test-password";
  const globalRole = await db.role.upsert({
    where: { code: "SUPER_ADMIN" },
    update: {},
    create: { code: "SUPER_ADMIN", name: "Admin", isSystem: true },
  });
  await db.rolePermission.upsert({
    where: { roleId_permissionId: {
      roleId: globalRole.id,
      permissionId: (await db.permission.upsert({ where: { code: "*" }, update: {}, create: { code: "*", name: "Full access" } })).id,
    } },
    update: {},
    create: { role: { connect: { id: globalRole.id } }, permission: { connect: { code: "*" } } },
  });
  const tenant = await db.restaurantTenant.create({
    data: { code: run, name: "Disposable TV test", status: "ACTIVE",
      domains: { create: { hostname: domain, status: "VERIFIED" } },
      features: { create: [{ code: "TV_DEVICE_DISPLAY", isEnabled: true }, { code: "KITCHEN_DISPLAY", isEnabled: true }] } },
  });
  const tenantB = await db.restaurantTenant.create({
    data: { code: run + "-b", name: "Disposable other restaurant", status: "ACTIVE",
      domains: { create: { hostname: domainB, status: "VERIFIED" } },
      features: { create: [{ code: "TV_DEVICE_DISPLAY", isEnabled: true }, { code: "KITCHEN_DISPLAY", isEnabled: true }] } },
  });
  const branch = await db.branch.create({ data: { tenantId: tenant.id, code: run, name: "Test branch" } });
  const branchB = await db.branch.create({ data: { tenantId: tenant.id, code: run + "-2", name: "Second branch" } });
  const unrelated = await db.branch.create({ data: { tenantId: tenantB.id, code: run + "-b", name: "Unrelated branch" } });
  const email = `admin-${run}@example.test`;
  const user = await db.user.create({
    data: { email, passwordHash: await hash(password, 6), tenantMemberships: {
      create: { tenantId: tenant.id, status: "ACTIVE", roles: { create: { roleId: globalRole.id } } },
    } },
  });
  const managerEmail = "manager-" + run + "@example.test";
  const managerRole = await db.role.create({
    data: { code: "TV_MANAGER_" + run, name: "QA manager", isBranchScoped: true },
  });
  for (const code of ["DEVICE_VIEW", "DEVICE_MANAGE"]) {
    const permission = await db.permission.upsert({ where: { code }, update: {}, create: { code, name: code } });
    await db.rolePermission.create({ data: { roleId: managerRole.id, permissionId: permission.id } });
  }
  await db.user.create({
    data: {
      email: managerEmail, passwordHash: await hash(password, 6),
      tenantMemberships: { create: { tenantId: tenant.id, branchId: branchB.id, status: "ACTIVE", roles: { create: { roleId: managerRole.id } } } },
      employee: { create: { branchId: branchB.id, employeeCode: "TV-" + run, firstName: "QA" } },
    },
  });
  const api = "http://127.0.0.1:15439/api/v1";
  function send(path: string, options: { method?: string; token?: string; host?: string; body?: unknown }) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const body = options.body === undefined ? undefined : JSON.stringify(options.body);
      const req = httpRequest(api + path, {
        method: options.method ?? "GET",
        headers: {
          Host: options.host ?? domain,
          ...(options.token ? { Authorization: "Bearer " + options.token } : {}),
          ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}),
        },
        timeout: 10_000,
      }, (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => { text += chunk; });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text }));
        response.on("error", reject);
      });
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("Local TV API timed out")));
      req.end(body);
    });
  }
  async function request<T>(path: string, status: number, options: { method?: string; token?: string; host?: string; body?: unknown } = {}) {
    const response = await send(path, options);
    const json = JSON.parse(response.body) as { success: boolean; data: T; error?: { message?: string } };
    assert.equal(response.status, status, (options.method ?? "GET") + " " + path + ": " + (json.error?.message ?? ""));
    if (response.status < 300) assert.equal(json.success, true);
    return json.data;
  }
  try {
    await request("/tv-devices/pairing/start", 403, { method: "POST", host: "unregistered.example.test" });
    const auth = await request<{ tokens: { accessToken: string } }>("/auth/login", 201, { method: "POST", body: { identifier: email, password } });
    const admin = auth.tokens.accessToken;
    const managerAuth = await request<{ tokens: { accessToken: string } }>("/auth/login", 201, {
      method: "POST", body: { identifier: managerEmail, password },
    });
    const manager = managerAuth.tokens.accessToken;
    const start = () => request<{ code: string; pairingToken: string; expiresAt: string }>("/tv-devices/pairing/start", 201, { method: "POST" });
    const pairing = await start();
    assert.match(pairing.code, /^\d{6}$/);
    assert.match(pairing.pairingToken, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(Date.parse(pairing.expiresAt) > Date.now());
    const claim = () => request<{ status: string; deviceToken?: string }>("/tv-devices/pairing/claim", 200, {
      method: "POST", body: { pairingToken: pairing.pairingToken },
    });
    assert.deepEqual(await claim(), { status: "pending" });
    const input = { code: pairing.code, name: "Displey", branchId: branch.id };
    await request("/tv-devices/admin", 401, { method: "POST", body: input });
    await request("/tv-devices/admin", 404, { method: "POST", token: admin, body: { ...input, branchId: unrelated.id } });

    const candidates = await Promise.all([1, 2].map(() => send("/tv-devices/admin", {
      method: "POST", token: admin, body: input,
    })));
    assert.deepEqual(candidates.map((response) => response.status).sort(), [201, 400]);
    const display = (JSON.parse(candidates.find((response) => response.status === 201)!.body) as {data: {id: string}}).data;
    assert.deepEqual(await request("/tv-devices/admin", 200, { token: manager }), { devices: [] });
    await request("/tv-devices/admin/" + display.id, 404, { method: "PATCH", token: manager, body: { name: "Other branch" } });
    await request("/tv-devices/admin/settings", 403, { token: manager });
    const claimed = await claim();
    assert.equal(claimed.status, "paired");
    assert.match(claimed.deviceToken ?? "", /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(await claim(), claimed);
    const token = claimed.deviceToken!;
    await request("/tv-devices/admin", 401, { token });
    await request("/auth/me", 401, { token });
    await request("/tv-devices/board", 401, { token: admin });
    await request("/tv-devices/board", 401, { token, host: domainB });
    const addOrder = (number: string, source: OrderSource, status: OrderStatus, branchId = branch.id, type: OrderType = "TAKEAWAY") =>
      db.order.create({ data: {
        tenantId: branchId === unrelated.id ? tenantB.id : tenant.id,
        branchId, orderNumber: run + "-" + number, displayOrderNumber: number,
        source, type, status,
        customerName: "synthetic-private-name", customerPhone: "synthetic-private-phone", deliveryAddress: "synthetic-private-address",
      } });
    const confirmed = await addOrder("102", "POS", "CONFIRMED", branch.id, "DINE_IN");
    const web = await addOrder("WEB103", "WEB", "READY");
    const telegram = await addOrder("TG104", "TELEGRAM", "READY");
    await addOrder("105", "POS", "CANCELLED");
    await addOrder("106", "POS", "NEW");
    const delivery = await addOrder("107", "WEB", "READY", branch.id, "DELIVERY");
    const secondBranch = await addOrder("108", "POS", "READY", branchB.id);
    await addOrder("109", "POS", "READY", unrelated.id);
    type Board = { preparing: Array<{ id: string; number: string }>; ready: Array<{ id: string; number: string; announce: boolean }>; soundEnabled: boolean; selectiveSound: boolean; scopeVersion: string };
    const board = () => request<Board>("/tv-devices/board", 200, { token });
    const first = await board();
    assert.deepEqual(first.preparing, [{ id: confirmed.id, number: "102" }]);
    assert.deepEqual(first.ready, [{ id: web.id, number: "WEB103", announce: true }]);
    assert.equal(first.soundEnabled, true);
    assert.equal(first.selectiveSound, true);
    assert.ok(!JSON.stringify(first).includes("synthetic-private"));

    const extraPairing = await start();
    const extra = await request<{ id: string }>("/tv-devices/admin", 201, {
      method: "POST", token: admin, body: { code: extraPairing.code, name: "Ikkinchi TV", branchId: branch.id },
    });
    const secondary = await request<{ deviceToken: string }>("/tv-devices/pairing/claim", 200, {
      method: "POST", body: { pairingToken: extraPairing.pairingToken },
    });
    const otherBoard = () => request<Board>("/tv-devices/board", 200, { token: secondary.deviceToken });
    await request("/tv-devices/admin/settings", 410, { method: "PATCH", token: admin, body: { telegram: true, web: false } });
    await request("/tv-devices/admin/" + display.id, 400, {
      method: "PATCH", token: admin, body: { announceTypes: ["DELIVERY", "DELIVERY"] },
    });
    await request("/tv-devices/admin/" + display.id, 400, {
      method: "PATCH", token: admin, body: { displayTypes: ["INVALID"] },
    });
    await request("/tv-devices/admin/" + display.id, 200, {
      method: "PATCH", token: admin, body: {
        displaySources: ["TELEGRAM", "WEB", "POS"], displayTypes: ["DINE_IN", "TAKEAWAY", "DELIVERY"],
        announceTypes: ["TAKEAWAY"],
      },
    });
    const filtered = await board();
    assert.deepEqual(filtered.ready.map(({ id, announce }) => [id, announce]).sort(),
      [[telegram.id, true], [web.id, true], [delivery.id, false]].sort());
    assert.equal(filtered.soundEnabled, false);
    assert.notEqual(first.scopeVersion, filtered.scopeVersion);
    assert.deepEqual((await otherBoard()).ready, first.ready);
    await request("/tv-devices/admin/" + display.id, 200, {
      method: "PATCH", token: admin, body: { announceTypes: ["DELIVERY"] },
    });
    const deliveryVoice = await board();
    assert.equal(deliveryVoice.scopeVersion, filtered.scopeVersion, "a sound edit must not replay older ready orders");
    assert.deepEqual(deliveryVoice.ready.filter((entry) => entry.announce).map(({ id }) => id), [delivery.id]);
    assert.deepEqual((await otherBoard()).ready, first.ready);
    await db.order.update({ where: { id: confirmed.id }, data: { status: "READY" } });
    assert.equal((await board()).ready.some((entry) => entry.id === confirmed.id), true);
    await db.order.update({ where: { id: confirmed.id }, data: { status: "COMPLETED" } });
    assert.equal((await board()).ready.some((entry) => entry.id === confirmed.id), false);
    await request("/tv-devices/admin/" + display.id, 200, { method: "PATCH", token: admin, body: { soundEnabled: false, branchId: branchB.id } });
    const moved = await board();
    assert.deepEqual(moved.ready, [{ id: secondBranch.id, number: "108", announce: false }]);
    assert.equal(moved.soundEnabled, false);

    const entitlementKey = { tenantId: tenant.id, code: "TV_DEVICE_DISPLAY" };
    await db.tenantFeature.update({ where: { tenantId_code: entitlementKey }, data: { isEnabled: false } });
    await request("/tv-devices/board", 403, { token });
    await request("/tv-devices/admin/settings", 403, { token: admin });
    await request("/tv-devices/pairing/start", 403, { method: "POST" });
    await db.tenantFeature.update({ where: { tenantId_code: entitlementKey }, data: { isEnabled: true } });
    assert.deepEqual((await board()).ready, moved.ready);

    const expired = await start();
    await db.tvPairing.update({ where: { tenantId_code: { tenantId: tenant.id, code: expired.code } }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await request("/tv-devices/pairing/claim", 410, { method: "POST", body: { pairingToken: expired.pairingToken } });
    await request("/tv-devices/admin", 400, { method: "POST", token: admin, body: { ...input, code: expired.code } });
    await request("/tv-devices/admin/" + display.id, 200, { method: "DELETE", token: admin });
    await request("/tv-devices/admin/" + extra.id, 200, { method: "DELETE", token: admin });
    await request("/tv-devices/board", 401, { token });
    await request("/tv-devices/pairing/claim", 410, { method: "POST", body: { pairingToken: pairing.pairingToken } });
    assert.deepEqual(await request("/tv-devices/admin", 200, { token: admin }), { devices: [] });
    const audit = await db.auditLog.findMany({ where: { tenantId: tenant.id, entityId: display.id }, select: { userId: true, action: true, metadata: true } });
    assert.equal(audit.length, 5);
    assert.ok(audit.every((entry) => entry.userId === user.id));
    assert.ok(!JSON.stringify(audit).includes(pairing.code) && !JSON.stringify(audit).includes(token));
    console.log("PASS: production HTTP routes + real DB, one-code concurrent bind, branch/channel filtering, accepted without ticket, ready transition, isolated token, expiry and revoke");
  } finally {
    await db.onModuleDestroy();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
