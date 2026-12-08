import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { JwtService } from "@nestjs/jwt";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const database = process.env.ATTENDANCE_TEST_DATABASE_URL;
type JsonResult = {
  status: number;
  cacheControl?: string;
  state?: string;
  timezone?: string;
  events?: { sequence: number; occurredAt: string; action: string }[];
  event?: { sequence: number; occurredAt: string; action: string };
  replayed?: boolean;
  nextBefore?: number | null;
};

async function port() {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  listener.close();
  await once(listener, "close");
  return address.port;
}

function send(
  portNumber: number,
  host: string,
  path: string,
  token?: string,
  body?: object,
  key?: string,
): Promise<JsonResult> {
  return new Promise((res, rej) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = request(
      {
        host: "127.0.0.1",
        port: portNumber,
        path: "/api/v1/" + path,
        method: body ? "POST" : "GET",
        headers: {
          Host: host,
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(key ? { "Idempotency-Key": key } : {}),
          ...(payload
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
        });
        response.on("end", () => {
          try {
            res({
              ...JSON.parse(text).data,
              status: response.statusCode ?? 0,
              cacheControl: response.headers["cache-control"],
            });
          } catch (error) {
            rej(error);
          }
        });
      },
    );
    req.setTimeout(12_000, () =>
      req.destroy(new Error("Attendance QA HTTP timeout")),
    );
    req.on("error", rej);
    req.end(payload);
  });
}

test(
  "isolated PostgreSQL attendance API: gates, scope, concurrent retries, and branch transfer",
  {
    skip: database
      ? false
      : "Supply a disposable localhost ATTENDANCE_TEST_DATABASE_URL after migrate and build",
    timeout: 70_000,
  },
  async (t) => {
    assert.ok(database);
    const url = new URL(database);
    assert.equal(url.protocol, "postgresql:");
    assert.equal(url.hostname, "127.0.0.1");
    assert.equal(url.pathname, "/mazetto_attendance");
    assert.ok(url.port && Number(url.port) >= 1024);
    const entry = resolve("dist/main.js");
    assert.ok(existsSync(entry), "Build backend before running the HTTP test");
    for (
      let depth = 0, dir = process.cwd();
      depth < 7;
      depth++, dir = resolve(dir, "..")
    ) {
      assert.ok(
        !existsSync(join(dir, ".env")),
        "Attendance QA must run without inherited .env files",
      );
    }

    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    t.after(() => db.$disconnect());
    const suffix = randomUUID().slice(0, 10);
    const tenant = await db.restaurantTenant.create({
      data: {
        code: "attendance-" + suffix,
        name: "Synthetic attendance",
        status: "ACTIVE",
      },
    });
    const otherTenant = await db.restaurantTenant.create({
      data: {
        code: "other-attendance-" + suffix,
        name: "Synthetic disabled attendance",
        status: "ACTIVE",
      },
    });
    const host = "branch-" + suffix + ".attendance.test";
    const otherHost = "other-" + suffix + ".attendance.test";
    await db.tenantDomain.createMany({
      data: [
        { tenantId: tenant.id, hostname: host, status: "VERIFIED" },
        { tenantId: otherTenant.id, hostname: otherHost, status: "VERIFIED" },
      ],
    });
    const makeBranch = (tenantId: string, code: string) =>
      db.branch.create({
        data: { tenantId, code: code + "-" + suffix, name: "Synthetic branch" },
      });
    const branch = await makeBranch(tenant.id, "A");
    const branchB = await makeBranch(tenant.id, "B");
    const foreignBranch = await makeBranch(otherTenant.id, "C");

    const roleCodes = ["CASHIER", "KITCHEN", "COURIER", "WAITER"] as const;
    const jwt = new JwtService();
    const secret = randomUUID() + randomUUID();
    async function fixture(tenantId: string, branchId: string, code: string) {
      const role = await db.role.upsert({
        where: { code },
        update: {},
        create: { code, name: code, isBranchScoped: true },
      });
      const user = await db.user.create({
        data: { displayName: "Synthetic employee only" },
      });
      const emp = await db.employee.create({
        data: {
          userId: user.id,
          branchId,
          employeeCode: user.id,
          firstName: "Test",
        },
      });
      const membership = await db.tenantMembership.create({
        data: { userId: user.id, tenantId, branchId, status: "ACTIVE" },
      });
      await db.tenantMembershipRole.create({
        data: { membershipId: membership.id, roleId: role.id },
      });
      const token = jwt.sign(
        {
          id: user.id,
          tenantId,
          membershipId: membership.id,
          credentialVersion: 0,
        },
        { secret },
      );
      return { user, emp, membership, token };
    }
    const staff = await Promise.all(
      roleCodes.map((code) => fixture(tenant.id, branch.id, code)),
    );
    const [cashier, kitchen, courier, waiter] = staff;
    assert.ok(cashier && kitchen && courier && waiter);
    const foreign = await fixture(otherTenant.id, foreignBranch.id, "CASHIER");
    const feature = await db.tenantFeature.create({
      data: { tenantId: tenant.id, code: "STAFF_ATTENDANCE", isEnabled: true },
    });

    async function start(enabled: boolean) {
      const p = await port();
      const child = spawn(process.execPath, [entry], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          NODE_ENV: "test",
          DATABASE_URL: database,
          BACKEND_HOST: "127.0.0.1",
          BACKEND_PORT: String(p),
          JWT_ACCESS_SECRET: secret,
          MAZETTO_ATTENDANCE_ENABLED: enabled ? "true" : "false",
          OUTBOX_POLLING_ENABLED: "false",
        },
      });
      t.after(async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const closed = once(child, "exit");
        child.kill("SIGTERM");
        await closed;
      });
      let logs = "";
      child.stderr.on("data", (data: Buffer) => {
        logs = (logs + data.toString()).slice(-5000);
      });
      child.stdout.on("data", (data: Buffer) => {
        logs = (logs + data.toString()).slice(-5000);
      });
      let health: number | string = "no response";
      for (let i = 0; i < 150; i += 1) {
        if (child.exitCode !== null)
          throw new Error("Attendance QA API stopped: " + logs);
        if (
          await send(p, host, "health").then(
            (r) => {
              health = r.status;
              return r.status === 200;
            },
            (err: Error) => {
              health = err.message;
              return false;
            },
          )
        )
          return p;
        await sleep(100);
      }
      throw new Error(
        "Attendance QA API never became healthy (" + health + "): " + logs,
      );
    }

    const disabled = await start(false);
    assert.equal(
      (await send(disabled, host, "attendance/me", cashier.token)).status,
      404,
    );
    const [a, b] = await Promise.all([start(true), start(true)]);
    const own = (
      p: number,
      token: string,
      action: string,
      key = randomUUID(),
    ) => send(p, host, "attendance/me/events", token, { action }, key);
    assert.equal((await send(a, host, "attendance/me")).status, 401);
    assert.equal(
      (await send(a, otherHost, "attendance/me", cashier.token)).status,
      403,
    );
    assert.equal(
      (await send(a, otherHost, "attendance/me", foreign.token)).status,
      404,
    );
    assert.equal(
      (
        await send(a, host, "attendance/me/events", cashier.token, {
          action: "START",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await send(
          a,
          host,
          "attendance/me/events",
          cashier.token,
          {
            action: "START",
            employeeId: kitchen.emp.id,
            occurredAt: "2001-01-01T00:00:00Z",
          },
          randomUUID(),
        )
      ).status,
      400,
    );
    assert.equal((await own(a, cashier.token, "BREAK")).status, 409);

    const startKey = randomUUID();
    const startedAt = Date.now();
    const repeated = await Promise.all([
      own(a, cashier.token, "START", startKey),
      own(b, cashier.token, "START", startKey),
    ]);
    assert.deepEqual(
      repeated.map((r) => r.status),
      [201, 201],
    );
    assert.deepEqual(repeated.map((r) => r.replayed).sort(), [false, true]);
    assert.deepEqual(repeated[0].event, repeated[1].event);
    assert.equal(repeated[0].event?.sequence, 1);
    assert.ok(Date.parse(repeated[0].event!.occurredAt) >= startedAt - 1000);
    assert.equal((await own(b, cashier.token, "END", startKey)).status, 409);

    const racingBreaks = await Promise.all([
      own(a, cashier.token, "BREAK"),
      own(b, cashier.token, "BREAK"),
    ]);
    assert.deepEqual(racingBreaks.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await own(a, cashier.token, "RESUME")).status, 201);
    assert.equal((await own(a, cashier.token, "END")).status, 201);
    const history = await send(b, host, "attendance/me", cashier.token);
    assert.equal(history.cacheControl, "private, no-store");
    assert.equal(history.state, "OFF_DUTY");
    assert.equal(history.timezone, "Asia/Tashkent");
    assert.equal(history.nextBefore, null);
    assert.deepEqual(
      history.events?.map(({ action }) => action),
      ["END", "RESUME", "BREAK", "START"],
    );
    assert.deepEqual(
      (
        await send(b, host, "attendance/me?before=3", cashier.token)
      ).events?.map(({ sequence }) => sequence),
      [2, 1],
    );
    assert.deepEqual(
      (await send(a, host, "attendance/me", kitchen.token)).events,
      [],
    );

    for (const actor of [kitchen, courier, waiter]) {
      assert.equal((await own(a, actor.token, "START")).status, 201);
    }
    await db.employee.update({
      where: { id: courier.emp.id },
      data: { status: "INACTIVE" },
    });
    assert.equal((await own(a, courier.token, "END")).status, 401);
    await db.$transaction([
      db.employee.update({
        where: { id: waiter.emp.id },
        data: { branchId: branchB.id },
      }),
      db.tenantMembership.update({
        where: { id: waiter.membership.id },
        data: { branchId: branchB.id },
      }),
    ]);
    const transferred = await send(a, host, "attendance/me", waiter.token);
    assert.equal(transferred.state, "TRANSFER_REVIEW");
    assert.deepEqual(transferred.events, []);
    assert.equal((await own(a, waiter.token, "START")).status, 409);
    await db.tenantFeature.update({
      where: { id: feature.id },
      data: { isEnabled: false },
    });
    assert.equal(
      (await send(a, host, "attendance/me", cashier.token)).status,
      404,
    );
    assert.equal(
      await db.attendanceEvent.count({ where: { tenantId: tenant.id } }),
      7,
    );
  },
);
