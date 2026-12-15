import "reflect-metadata";
import assert from "node:assert/strict";
import { UnauthorizedException } from "@nestjs/common";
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
    const result = await Promise.all([a.login(dto), b.login(dto), a.login(dto), b.login(dto)]);
    assert.equal(await hasActiveStaffSession(db, old, account.id, membership.id), false);
    assert.ok(revoked.includes(old));
    const active = await db.session.findMany({ where: { userId: account.id, revokedAt: null } });
    assert.equal(active.length, 1);
    const winner = result.find((r) => getId(r.tokens.accessToken) === active[0]!.id)!;
    for (const loser of [s0, ...result.filter((r) => r !== winner)]) {
      await assert.rejects(a.refresh(loser.tokens.refreshToken), UnauthorizedException);
    }
    const rotated = await Promise.allSettled([
      a.refresh(winner.tokens.refreshToken), b.refresh(winner.tokens.refreshToken),
    ]);
    assert.equal(rotated.filter((r) => r.status === "fulfilled").length, 1);
    const current = rotated.find((r) => r.status === "fulfilled")!.value;
    assert.equal(getId(current.tokens.accessToken), active[0]!.id);
    assert.equal((await b.logout(current.tokens.refreshToken)).revoked, true);
    assert.equal(await hasActiveStaffSession(db, active[0]!.id, account.id, membership.id), false);
    await assert.rejects(a.refresh(current.tokens.refreshToken), UnauthorizedException);
    console.log("Single staff session verified: concurrent login, old access/refresh rejection, concurrent refresh, logout");
  } finally {
    await db.onModuleDestroy();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
