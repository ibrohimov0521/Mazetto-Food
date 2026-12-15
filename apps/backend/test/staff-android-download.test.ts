import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory, Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { getJwtAccessSecret } from "../src/config/auth.config";
import { JwtAuthGuard } from "../src/common/guards/jwt-auth.guard";
import { PermissionsGuard } from "../src/common/guards/permissions.guard";
import { ApiResponseInterceptor } from "../src/common/interceptors/api-response.interceptor";
import { StaffDownloadsController } from "../src/modules/staff/staff-downloads.controller";

@Module({ controllers: [StaffDownloadsController] })
class DownloadTestModule {}

test("preview APK requires a current admin grant on the correct tenant and serves verified raw bytes", async () => {
  const admin = {
    id: "owner-test", tenantId: "tenant-a", membershipId: "owner-membership",
    credentialVersion: 2, roles: ["ADMIN"], permissions: ["ADMIN_ACCESS"],
  };
  const cashier = {
    id: "cashier-test", tenantId: "tenant-a", membershipId: "cashier-membership",
    credentialVersion: 2, roles: ["CASHIER"], permissions: ["CASH_REGISTER_VIEW"],
  };
  const jwt = new JwtService();
  const reflector = new Reflector();
  const app = await NestFactory.create(DownloadTestModule, { logger: false });
  const auth = new JwtAuthGuard(
    jwt, reflector, { session: { findFirst: async () => ({ id: 'session-a' }) } } as never, {} as never,
    { resolve: async () => ({ kind: "TRUSTED", tenantId: "tenant-a" }) } as never,
    {
      resolve: async (id: string, tenant: string, member: string) =>
        [admin, cashier].find((user) => user.id === id && user.tenantId === tenant && user.membershipId === member),
    } as never,
  );
  app.setGlobalPrefix("api/v1");
  app.useGlobalGuards(auth, new PermissionsGuard(reflector));
  app.useGlobalInterceptors(new ApiResponseInterceptor());
  const token = (payload: object) => jwt.sign({ sessionId: 'session-a', ...payload }, { secret: getJwtAccessSecret() });
  await app.listen(0, "127.0.0.1");
  try {
    const endpoint = `${await app.getUrl()}/api/v1/staff-apps/android/preview.apk`;
    assert.equal((await fetch(endpoint)).status, 401);
    assert.equal((await fetch(endpoint, {
      headers: { Authorization: "Bearer broken.token" },
    })).status, 401);
    // A signed token's claims alone cannot upgrade the current database grant.
    assert.equal((await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token({ ...cashier, permissions: ["ADMIN_ACCESS"] })}` },
    })).status, 403);
    assert.equal((await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token({ ...admin, tenantId: "tenant-b" })}` },
    })).status, 403);
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token(admin)}` },
    });
    const target = process.env.MAZETTO_ANDROID_PREVIEW_APK_PATH?.trim() ||
      join(__dirname, "../src/modules/staff/assets/Mazetto-Staff-preview.apk");
    const packaged = await readFile(target).catch(() => null);
    if (!packaged || createHash("sha256").update(packaged).digest("hex") !==
        "831993de133899c950357d964eaf34b318b22d293822075ff89c8bca81e8609d") {
      // Clean public checkouts intentionally omit the private artifact.
      assert.equal(response.status, 503);
      assert.notEqual(response.headers.get("content-type"), "application/vnd.android.package-archive");
      return;
    }
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/vnd.android.package-archive");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="Mazetto-Staff-preview.apk"');
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, Number(response.headers.get("content-length")));
    assert.equal(createHash("sha256").update(body).digest("hex"), "831993de133899c950357d964eaf34b318b22d293822075ff89c8bca81e8609d");
  } finally {
    await app.close();
  }
});
