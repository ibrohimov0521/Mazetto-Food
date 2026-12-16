import "reflect-metadata";
import assert from "node:assert/strict";
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { hash } from "bcryptjs";
import { AuthService } from "../src/modules/auth/auth.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { StaffSessionEvents, hasActiveStaffSession } from "../src/common/auth/staff-session";
import { getJwtAccessSecret } from "../src/config/auth.config";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";

async function main(): Promise<void> {
  assertDisposableLoopbackDatabase(process.env.DATABASE_URL, "maz_staff_session_test", "55483");
  const db = new PrismaService();
  try {
    const password = "Test-Only-Password42";
    const account = await db.user.create({
      data: { email: "staff-session@example.test", passwordHash: await hash(password, 4) },
    });
    const tenantId = "tenant_mazetto_food";
    const membership = await db.tenantMembership.create({
      data: { tenantId, userId: account.id, status: "ACTIVE" },
    });
    const jwt = new JwtService();
    const events = new StaffSessionEvents();
    const revoked: string[] = [];
    events.on("revokedSession", (id: string) => revoked.push(id));
    const service = () => new AuthService(db, jwt, {
      assertAllowed: async () => undefined, clear: async () => undefined,
      registerFailure: async () => undefined,
    } as never, {
      resolve: async () => ({
        id: account.id, tenantId, membershipId: membership.id, credentialVersion: 0,
        roles: ["CASHIER"], permissions: [],
      }),
    } as never, {
      resolve: async () => ({ kind: "TRUSTED", tenantId }),
    } as never, events);
    const [a, b] = [service(), service()];
    const dto = { identifier: account.email!, password };
    const s0 = await a.login(dto);
    await assert.rejects(a.login({ ...dto, password: "wrong" }), UnauthorizedException);
    const getId = (token: string): string => jwt.verify(token, { secret: getJwtAccessSecret() }).sessionId;
    const old = getId(s0.tokens.accessToken);
    assert.equal(await hasActiveStaffSession(db, old, account.id, membership.id), true);
    const isActiveConflict = (e: unknown) =>
      e instanceof ConflictException &&
      (e.getResponse() as { error?: string }).error === "STAFF_SESSION_ALREADY_ACTIVE";
    const blocked = await Promise.allSettled([a.login(dto), b.login(dto), a.login(dto), b.login(dto)]);
    assert.ok(blocked.every((r) => r.status === "rejected" && isActiveConflict(r.reason)));
    assert.equal(await hasActiveStaffSession(db, old, account.id, membership.id), true);
    assert.deepEqual(revoked, []);
    const rotated = await Promise.allSettled([
      a.refresh(s0.tokens.refreshToken), b.refresh(s0.tokens.refreshToken),
    ]);
    assert.equal(rotated.filter((r) => r.status === "fulfilled").length, 1);
    const current = rotated.find((r) => r.status === "fulfilled")!.value;
    assert.equal(getId(current.tokens.accessToken), old);
    assert.equal((await b.logout(current.tokens.refreshToken)).revoked, true);
    assert.equal(await hasActiveStaffSession(db, old, account.id, membership.id), false);
    await assert.rejects(a.refresh(current.tokens.refreshToken), UnauthorizedException);
    assert.deepEqual(revoked, [old]);

    const contenders = await Promise.allSettled([a.login(dto), b.login(dto), a.login(dto), b.login(dto)]);
    assert.equal(contenders.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(contenders.filter((r) => r.status === "rejected" && isActiveConflict(r.reason)).length, 3);
    const winner = contenders.find((r) => r.status === "fulfilled")!.value;
    const active = await db.session.findMany({ where: { userId: account.id, revokedAt: null } });
    assert.deepEqual(active.map((row) => row.id), [getId(winner.tokens.accessToken)]);

    await db.session.update({ where: { id: active[0]!.id }, data: { expiresAt: new Date(0) } });
    const recovered = await b.login(dto);
    const recoveredId = getId(recovered.tokens.accessToken);
    assert.notEqual(recoveredId, active[0]!.id);
    assert.equal(await hasActiveStaffSession(db, active[0]!.id, account.id, membership.id), false);
    assert.equal(await hasActiveStaffSession(db, recoveredId, account.id, membership.id), true);
    console.log("Single staff session verified: second device blocked, first device stays active, concurrent login/refresh, logout and expiry");
  } finally {
    await db.onModuleDestroy();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
