import assert from "node:assert/strict";
import test from "node:test";
import type { JwtService } from "@nestjs/jwt";
import type { Socket } from "socket.io";
import { PERMISSIONS } from "../src/common/auth/permissions";
import type {
  TestMembershipAuth,
  TestTenantContext,
} from "./kitchen-gateway-test-factory";
import { createKitchenGatewayForTest } from "./kitchen-gateway-test-factory";
import type { PrismaService } from "../src/prisma/prisma.service";

function makeGateway(
  payload: Record<string, unknown>,
  credentialVersion: number | number[],
  role = "KITCHEN",
  activeTenantIds = ["tenant-a"],
  tenantContext?: TestTenantContext,
  membershipAuth?: TestMembershipAuth,
  kitchenFeatureEnabled = true,
  activeSession = true,
) {
  const versions = Array.isArray(credentialVersion)
    ? credentialVersion
    : [credentialVersion];
  let versionRead = 0;
  const jwt = {
    verifyAsync: async () => ({
      tenantId: "tenant-a",
      membershipId: "membership-a",
      sessionId: "session-a",
      ...payload,
      exp: Math.floor(Date.now() / 1000) + 60,
    }),
  } as unknown as JwtService;
  const prisma = {
    session: { findFirst: async () => activeSession ? { id: "session-a" } : null },
    restaurantTenant: {
      findMany: async () => activeTenantIds.map((id) => ({ id })),
    },
    tenantFeature: { findUnique: async () => ({ isEnabled: kitchenFeatureEnabled }) },
  } as unknown as PrismaService;
  const resolvedMembershipAuth: TestMembershipAuth = membershipAuth ?? {
    resolve: async (userId, tenantId, id) => ({
      id: userId,
      credentialVersion:
        versions[Math.min(versionRead++, versions.length - 1)] ?? 0,
      tenantId,
      membershipId: id ?? "membership-a",
      employeeId: "employee-1",
      branchId: "branch-1",
      isGlobalScope: role === "SUPER_ADMIN",
      roles: [role],
      permissions:
        role === "SUPER_ADMIN"
          ? [PERMISSIONS.ALL]
          : [PERMISSIONS.KITCHEN_VIEW],
    }),
  };
  return createKitchenGatewayForTest(
    jwt,
    prisma,
    tenantContext,
    resolvedMembershipAuth,
  );
}

function makeSocket(host = "mazetto-a.test") {
  let disconnected = false;
  const joined: string[] = [];
  const client = {
    handshake: {
      auth: { token: "access-token", tokenType: "staff" },
      headers: { host },
    },
    data: {},
    disconnect: () => {
      disconnected = true;
    },
    join: (room: string) => {
      joined.push(room);
    },
  } as unknown as Socket;
  return { client, joined, wasDisconnected: () => disconnected };
}

test("kitchen websocket rejects a staff access token after its credential version changes", async () => {
  const gateway = makeGateway({ id: "user-1", credentialVersion: 1 }, 2);
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("kitchen websocket rechecks credentials after joining the revocation room", async () => {
  const gateway = makeGateway({ id: "user-1", credentialVersion: 1 }, [1, 2]);
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
});

test("tenant-bound version-zero staff tokens are accepted on their verified host", async () => {
  const gateway = makeGateway({ id: "user-1" }, 0);
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), false);
  assert.ok(socket.joined.includes("branch:branch-1"));
  assert.ok(socket.joined.includes("tenant-feature:tenant-a:KITCHEN_DISPLAY"));
});

test("disabled kitchen feature rejects kitchen realtime sockets", async () => {
  const gateway = makeGateway({ id: "user-1" }, 0, "KITCHEN", ["tenant-a"], undefined, undefined, false);
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("unregistered hosts reject legacy unbound staff tokens", async () => {
  const tenantContext: TestTenantContext = {
    resolve: async () => ({ kind: "UNREGISTERED", hostname: "old.example" }),
  };
  const gateway = makeGateway(
    { id: "user-1", tenantId: undefined, membershipId: undefined },
    0,
    "KITCHEN",
    ["tenant-a"],
    tenantContext,
  );
  const socket = makeSocket("old.example");

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("a tenant token cannot be replayed through another restaurant hostname", async () => {
  const tenantContext: TestTenantContext = {
    resolve: async () => ({
      kind: "TRUSTED",
      hostname: "restaurant-b.example",
      tenantId: "tenant-b",
    }),
  };
  const gateway = makeGateway(
    { id: "user-1", credentialVersion: 0 },
    0,
    "KITCHEN",
    ["tenant-a", "tenant-b"],
    tenantContext,
  );
  const socket = makeSocket("restaurant-b.example");

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("inactive tenant memberships cannot join restaurant realtime rooms", async () => {
  const membershipAuth: TestMembershipAuth = { resolve: async () => null };
  const gateway = makeGateway(
    { id: "user-1", credentialVersion: 0 },
    0,
    "KITCHEN",
    ["tenant-a"],
    undefined,
    membershipAuth,
  );
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("global restaurant sockets fail closed when multiple tenants are active", async () => {
  const gateway = makeGateway(
    { id: "user-1", credentialVersion: 0 },
    0,
    "SUPER_ADMIN",
    ["tenant-a", "tenant-b"],
  );
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("platform-only users cannot join restaurant order event rooms", async () => {
  const gateway = makeGateway({ id: "user-1" }, 0, "PLATFORM_OWNER");
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
});

test("accepted staff sockets join a per-user revocation room", async () => {
  const gateway = makeGateway({ id: "user-1", credentialVersion: 2 }, 2);
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.ok(socket.joined.includes("staff-user:user-1"));
  assert.ok(socket.joined.includes("staff-membership:membership-a"));
});

test("credential invalidation disconnects all sockets for that staff user", () => {
  const gateway = makeGateway({ id: "user-1", credentialVersion: 2 }, 2);
  const calls: Array<{ room: string; close: boolean }> = [];
  Object.defineProperty(gateway, "server", {
    value: {
      in: (room: string) => ({
        disconnectSockets: (close: boolean) => calls.push({ room, close }),
      }),
    },
  });

  gateway.disconnectStaffUser("user-1");

  assert.deepEqual(calls, [{ room: "staff-user:user-1", close: true }]);
});

test("tenant membership invalidation disconnects only sockets for that membership", () => {
  const gateway = makeGateway({ id: "user-1", credentialVersion: 2 }, 2);
  const calls: Array<{ room: string; close: boolean }> = [];
  Object.defineProperty(gateway, "server", {
    value: {
      in: (room: string) => ({
        disconnectSockets: (close: boolean) => calls.push({ room, close }),
      }),
    },
  });

  gateway.disconnectTenantMembership("membership-a");

  assert.deepEqual(calls, [{ room: "staff-membership:membership-a", close: true }]);
});

test("disabling kitchen feature rejects SUPER_ADMIN realtime connections", async () => {
  const gateway = makeGateway({ id: "owner-1" }, 0, "SUPER_ADMIN", ["tenant-a"], undefined, undefined, false);
  const socket = makeSocket();

  await gateway.handleConnection(socket.client);

  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});

test("feature invalidation disconnects only sockets subscribed to that tenant feature", () => {
  const gateway = makeGateway({ id: "user-1" }, 0);
  const calls: Array<{ room: string; close: boolean }> = [];
  Object.defineProperty(gateway, "server", {
    value: {
      in: (room: string) => ({
        disconnectSockets: (close: boolean) => calls.push({ room, close }),
      }),
    },
  });

  gateway.disconnectTenantFeature("tenant-a", "KITCHEN_DISPLAY");

  assert.deepEqual(calls, [{ room: "tenant-feature:tenant-a:KITCHEN_DISPLAY", close: true }]);
});

test("a replaced staff session cannot reconnect even with a valid signed token", async () => {
  const gateway = makeGateway({ id: "user-1" }, 0, "KITCHEN", ["tenant-a"], undefined, undefined, true, false);
  const socket = makeSocket();
  await gateway.handleConnection(socket.client);
  assert.equal(socket.wasDisconnected(), true);
  assert.deepEqual(socket.joined, []);
});
