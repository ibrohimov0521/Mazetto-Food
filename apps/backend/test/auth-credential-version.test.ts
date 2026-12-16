import assert from "node:assert/strict";
import test from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import { JwtAuthGuard } from "../src/common/guards/jwt-auth.guard";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";

function createGuard(
  credentialVersion: number | undefined,
  cachedVersion: number,
  sessionId: string | null = 'session-a',
) {
  const request = {
    headers: { authorization: "Bearer access-token" },
    path: "/api/v1/admin/dashboard",
    socket: { remoteAddress: "127.0.0.1" },
  };
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({ id: "user-1", sessionId, credentialVersion }) } as never,
    { getAllAndOverride: () => false } as never,
    { session: { findFirst: async () => ({ id: sessionId }) } } as never,
    {
      read: async () =>
        ({
          id: "user-1",
          credentialVersion: cachedVersion,
          roles: ["PLATFORM_OWNER"],
          permissions: ["POS_USE"],
        }) satisfies AuthenticatedUser,
    } as never,
    { resolve: async () => ({ kind: "UNREGISTERED" }) } as never,
    {} as never,
  );
  const context = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  };

  return { guard, context };
}

test("access token is rejected after password credentials are changed", async () => {
  const { guard, context } = createGuard(2, 3);
  await assert.rejects(
    guard.canActivate(context as never),
    UnauthorizedException,
  );
});

test("pre-upgrade access token without session ID requires reauthentication", async () => {
  const { guard, context } = createGuard(undefined, 0, null);
  await assert.rejects(guard.canActivate(context as never), UnauthorizedException);
});
