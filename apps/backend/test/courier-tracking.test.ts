import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { validate } from "class-validator";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { CourierTrackingService } from "../src/modules/customers/courier-tracking.service";
import { UpdateCourierLocationDto } from "../src/modules/customers/dto/courier-tracking.dto";
import type { PrismaService } from "../src/prisma/prisma.service";

test("customer only gets fresh coordinates on their own active assigned delivery", async (t) => {
  const now = new Date("2026-12-06T20:00:00Z");
  t.mock.method(Date, "now", () => now.getTime());
  const destination = { latitude: 41.32, longitude: 69.24 };
  let row = {
    deliveryLocation: { ...destination, address: "not returned" },
    order: { status: "SERVED", servedById: "courier-a" },
    courierTracking: {
      courierId: "courier-a",
      latitude: 41.3 as number | null,
      longitude: 69.2 as number | null,
      accuracyMeters: 20,
      updatedAt: new Date(now.getTime() - 10_000),
    },
  };
  const db = {
    customerOrder: {
      findFirst: async ({
        where,
      }: {
        where: {
          id: string;
          customerId: string;
          branch: { tenantId: string };
          customer: { tenantId: string };
          order: { tenantId: string };
        };
      }) =>
        where.id === "order-a" &&
        where.customerId === "customer-a" &&
        where.branch.tenantId === "tenant-a" &&
        where.customer.tenantId === "tenant-a" &&
        where.order.tenantId === "tenant-a"
          ? row
          : null,
    },
  } as unknown as PrismaService;
  const current = () =>
    CourierTrackingService.read(db, "order-a", "customer-a", "tenant-a");
  await assert.rejects(
    CourierTrackingService.read(db, "order-a", "customer-b", "tenant-a"),
    NotFoundException,
  );
  await assert.rejects(
    CourierTrackingService.read(db, "order-a", "customer-a", "tenant-b"),
    NotFoundException,
  );
  assert.deepEqual(await current(), {
    status: "active",
    destination,
    location: {
      latitude: 41.3,
      longitude: 69.2,
      accuracyMeters: 20,
      updatedAt: "2026-12-06T19:59:50.000Z",
    },
  });
  row.courierTracking.updatedAt = new Date(now.getTime() - 29_999);
  assert.equal((await current()).status, "active");
  row.courierTracking.updatedAt = new Date(now.getTime() - 30_000);
  assert.deepEqual(await current(), {
    status: "stale",
    location: null,
    lastFixAt: row.courierTracking.updatedAt.toISOString(),
    destination,
  });
  const previousTracking = row.courierTracking;
  row = { ...row, courierTracking: { ...previousTracking, latitude: null, longitude: null } };
  assert.deepEqual(await current(), { status: "waiting", location: null, destination });
  row = { ...row, courierTracking: previousTracking };
  row = { ...row, order: { ...row.order, servedById: "courier-b" } };
  assert.deepEqual(await current(), {
    status: "waiting",
    location: null,
    destination,
  });
  for (const status of ["COMPLETED", "CANCELLED"]) {
    row.order.status = status;
    assert.deepEqual(await current(), { status: "ended", location: null });
  }
});

test("an old or stopped session cannot overwrite or stop the current sharing session", async () => {
  let session: string | null = null;
  let approved = true;
  let writes = 0;
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray, ...values: string[]) => {
      assert.match(sql.join("?"), /FOR UPDATE OF o/);
      assert.match(sql.join("?"), /o\.status = 'SERVED'/);
      assert.deepEqual(values, [
        "delivery-a",
        "tenant-a",
        "tenant-a",
        "branch-a",
        "branch-a",
        "courier-a",
      ]);
      return approved ? [{ id: "order-a" }] : [];
    },
    courierTracking: {
      upsert: async ({
        create,
      }: {
        create: { sessionId: string; latitude: null; longitude: null };
      }) => {
        assert.equal(create.latitude, null);
        assert.equal(create.longitude, null);
        session = create.sessionId;
      },
      updateMany: async ({
        where,
      }: {
        where: { sessionId: string; courierId: string };
      }) => {
        assert.equal(where.courierId, "courier-a");
        if (session !== where.sessionId) return { count: 0 };
        writes++;
        return { count: 1 };
      },
      deleteMany: async ({ where }: { where: { sessionId: string } }) => {
        if (where.sessionId !== session) return { count: 0 };
        session = null;
        return { count: 1 };
      },
    },
  };
  const db = {
    $transaction: async (cb: (client: typeof tx) => unknown) => cb(tx),
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
  } as unknown as PrismaService;
  const user: AuthenticatedUser = {
    id: "user-a",
    employeeId: "courier-a",
    branchId: "branch-a",
    tenantId: "tenant-a",
    membershipId: "member-a",
    roles: ["COURIER"],
    permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const service = new CourierTrackingService(db);
  const id = "delivery-a";
  const first = await service.start(id, user);
  const second = await service.start(id, user);
  const update = (sessionId: string) =>
    service.update(id, user, { sessionId, latitude: 41, longitude: 69 });
  assert.deepEqual(await service.stop(id, user, first.sessionId), {
    stopped: false,
  });
  await assert.rejects(update(first.sessionId), ConflictException);
  assert.equal((await update(second.sessionId)).updatedAt.length, 24);
  assert.deepEqual(await service.stop(id, user, second.sessionId), {
    stopped: true,
  });
  await assert.rejects(update(second.sessionId), ConflictException);
  approved = false;
  await assert.rejects(service.start(id, user), NotFoundException);
  await assert.rejects(update(second.sessionId), NotFoundException);
  assert.equal(writes, 1);
});

test("GPS request validation rejects invalid coordinates, accuracy and session IDs", async () => {
  const check = (values: Partial<UpdateCourierLocationDto>) =>
    validate(
      Object.assign(
        new UpdateCourierLocationDto(),
        {
          sessionId: "11111111-1111-4111-8111-111111111111",
          latitude: 41,
          longitude: 69,
          accuracyMeters: 5,
        },
        values,
      ),
    );
  assert.deepEqual(await check({}), []);
  for (const [values, attribute] of [
    [{ latitude: Number.NaN }, "latitude"],
    [{ longitude: 181 }, "longitude"],
    [{ accuracyMeters: -1 }, "accuracyMeters"],
    [{ sessionId: "stale" }, "sessionId"],
  ] as const) {
    assert.equal((await check(values))[0]?.property, attribute);
  }
});

test("eligibility polling exposes only IDs for the active employee in their assigned branch", async () => {
  let reads = 0;
  const db = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    customerOrder: {
      findMany: async (query: {
        where: {
          branch: unknown;
          order: { servedById: string; servedBy: unknown; status: string };
        };
        select: unknown;
      }) => {
        reads++;
        assert.deepEqual(query.where.branch, {
          id: "branch-a",
          tenantId: "tenant-a",
        });
        assert.equal(query.where.order.servedById, "courier-a");
        assert.deepEqual(query.where.order.servedBy, {
          branchId: "branch-a",
          status: "ACTIVE",
        });
        assert.equal(query.where.order.status, "SERVED");
        assert.deepEqual(query.select, { id: true });
        return [{ id: "own-delivery" }];
      },
    },
  } as unknown as PrismaService;
  const service = new CourierTrackingService(db);
  const actor: AuthenticatedUser = {
    id: "user-a",
    employeeId: "courier-a",
    branchId: "branch-a",
    tenantId: "tenant-a",
    membershipId: "member-a",
    roles: ["COURIER"],
    permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const branchless = { ...actor };
  delete branchless.branchId;
  const noEmployee = { ...actor };
  delete noEmployee.employeeId;
  assert.deepEqual(await service.eligibleOrders(branchless), { orderIds: [] });
  assert.deepEqual(await service.eligibleOrders(noEmployee), { orderIds: [] });
  assert.equal(reads, 0);
  assert.deepEqual(await service.eligibleOrders(actor), {
    orderIds: ["own-delivery"],
  });
  assert.equal(reads, 1);
});

test("courier map reads only assigned active deliveries in the employee branch", async () => {
  const db = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    customerOrder: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.type, "DELIVERY");
        assert.deepEqual(where.branch, { tenantId: "tenant-a", id: "branch-a" });
        assert.deepEqual(where.customer, { tenantId: "tenant-a" });
        const order = where.order as Record<string, unknown>;
        assert.deepEqual(order, {
          tenantId: "tenant-a", branchId: "branch-a", type: "DELIVERY",
          status: "SERVED", servedById: order.servedById, servedBy: { branchId: "branch-a", status: "ACTIVE" },
        });
        return where.id === "delivery-a" && order.servedById === "courier-a" ? {
          order: { status: "SERVED", servedById: "courier-a" },
          deliveryLocation: { latitude: 41.31, longitude: 69.25 },
          courierTracking: null,
        } : null;
      },
    },
  } as unknown as PrismaService;
  const actor: AuthenticatedUser = {
    id: "user-a", employeeId: "courier-a", branchId: "branch-a", tenantId: "tenant-a",
    membershipId: "member-a", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const service = new CourierTrackingService(db);
  assert.deepEqual(await service.readForCourier("delivery-a", actor), {
    status: "waiting", location: null, destination: { latitude: 41.31, longitude: 69.25 },
  });
  await assert.rejects(service.readForCourier("delivery-b", actor), NotFoundException);
  await assert.rejects(service.readForCourier("delivery-a", { ...actor, employeeId: "courier-b" }), NotFoundException);
  const unassigned = { ...actor };
  delete unassigned.branchId;
  await assert.rejects(service.readForCourier("delivery-a", unassigned), NotFoundException);
});

test("native GPS writes require an open courier shift as well as an assigned delivery", async () => {
  let openShift = false;
  let writes = 0;
  const tx = {
    $queryRaw: async (query: TemplateStringsArray, ...values: string[]) => {
      const sql = query.join("?");
      if (sql.includes('FROM "shifts"')) {
        assert.match(sql, /status = 'OPEN' AND type = 'COURIER'/);
        assert.match(sql, /FOR SHARE/);
        assert.deepEqual(values, ["courier-a", "branch-a"]);
        return openShift ? [{ id: "shift-a" }] : [];
      }
      assert.match(sql, /o\.status = 'SERVED'/);
      return [{ id: "order-a" }];
    },
    courierTracking: {
      upsert: async () => { writes++; },
      updateMany: async () => { writes++; return { count: 1 }; },
    },
  };
  const db = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaService;
  const user: AuthenticatedUser = {
    id: "user-a", tenantId: "tenant-a", membershipId: "member-a", branchId: "branch-a",
    employeeId: "courier-a", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const tracking = new CourierTrackingService(db);
  await assert.rejects(tracking.start("delivery-a", user, true), ConflictException);
  assert.equal(writes, 0);
  openShift = true;
  const { sessionId } = await tracking.start("delivery-a", user, true);
  await tracking.update("delivery-a", user, { sessionId, latitude: 41.31, longitude: 69.25 }, true);
  assert.equal(writes, 2);
  openShift = false;
  await assert.rejects(tracking.update("delivery-a", user, { sessionId, latitude: 41.31, longitude: 69.25 }, true), ConflictException);
  assert.equal(writes, 2);
});

test("only the assigned staff navigation view receives maneuvers, sharing one route calculation", async (t) => {
  const previous = process.env.MAZETTO_PRIVATE_OSRM_URL;
  process.env.MAZETTO_PRIVATE_OSRM_URL = "http://private-routing:5000";
  t.after(() => {
    if (previous === undefined) delete process.env.MAZETTO_PRIVATE_OSRM_URL;
    else process.env.MAZETTO_PRIVATE_OSRM_URL = previous;
  });
  let now = Date.parse("2026-12-20T15:00:00Z");
  t.mock.method(Date, "now", () => now);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json({ code: "Ok", routes: [{
      distance: 1000, duration: 200, geometry: { type: "LineString", coordinates: [[69.2, 41.3], [69.24, 41.32]] },
      legs: [{ steps: [{ distance: 20, name: "Test street", maneuver: { type: "turn", modifier: "left", location: [69.21, 41.31] } }] }],
    }] });
  });
  const db = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    customerOrder: {
      findMany: async () => [{ id: "nav-order", deliveryLocation: { latitude: 41.32, longitude: 69.24 } }],
      findFirst: async ({ where }: { where: { id: string; customerId?: string; order: { servedById?: string } } }) => {
        if (where.id !== "nav-order" || (where.order.servedById ?? "courier-a") !== "courier-a" ||
            (where.customerId ?? "customer-a") !== "customer-a") return null;
        return {
          branchId: "branch-a",
          order: { status: "SERVED", servedById: "courier-a" },
          deliveryLocation: { latitude: 41.32, longitude: 69.24 },
          courierTracking: {
            courierId: "courier-a", latitude: 41.3, longitude: 69.2, accuracyMeters: 20,
            updatedAt: new Date("2026-12-20T15:00:00Z"),
          },
        };
      },
    },
  } as unknown as PrismaService;
  const staff: AuthenticatedUser = {
    id: "user-a", tenantId: "tenant-a", membershipId: "member-a", branchId: "branch-a",
    employeeId: "courier-a", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const service = new CourierTrackingService(db);
  const customer = () => service.read("nav-order", "customer-a", "tenant-a");
  const navigation = () => service.readForCourier("nav-order", staff, true);

  await assert.rejects(service.readForCourier("nav-order", { ...staff, employeeId: "courier-b" }, true), NotFoundException);
  assert.equal(requests, 0);
  assert.equal((await customer()).status, "active");
  await new Promise<void>(resolve => setImmediate(resolve));
  const standard = await customer();
  const operational = await navigation();
  const standardCourier = await service.readForCourier("nav-order", staff);
  assert.equal(standard.status, "active");
  assert.equal(standardCourier.status, "active");
  assert.equal(operational.status, "active");
  assert.ok(standard.route && !("steps" in standard.route));
  assert.ok(standardCourier.route && !("steps" in standardCourier.route));
  assert.ok(operational.route && "steps" in operational.route);
  assert.equal(requests, 1);
  now += 30_000;
  const stale = await navigation();
  assert.equal(stale.status, "stale");
  assert.ok(!("route" in stale));
  assert.equal(requests, 1);
});

test("courier plan uses only the actor's assigned deliveries and rejects stale or another courier's GPS", async (t) => {
  const priorAllowlist = process.env.MAZETTO_NAVIGATION_PILOT_SCOPE;
  process.env.MAZETTO_NAVIGATION_PILOT_SCOPE = "branch-a:courier-a";
  t.after(() => {
    if (priorAllowlist === undefined) delete process.env.MAZETTO_NAVIGATION_PILOT_SCOPE;
    else process.env.MAZETTO_NAVIGATION_PILOT_SCOPE = priorAllowlist;
  });
  const now = new Date("2026-12-20T15:50:00Z");
  t.mock.method(Date, "now", () => now.getTime());
  let fix = { courierId: "courier-b", latitude: 41.31, longitude: 69.23, updatedAt: now };
  const db = {
    restaurantTenant: { findFirst: async () => ({ id: "tenant-a" }) },
    branch: { findFirst: async () => ({ id: "branch-a" }) },
    customerOrder: { findMany: async (query: { where: Record<string, unknown>; take: number }) => {
      assert.equal(query.take, 11);
      assert.deepEqual(query.where.customer, { tenantId: "tenant-a" });
      assert.deepEqual(query.where.branch, { id: "branch-a", tenantId: "tenant-a" });
      assert.deepEqual(query.where.order, {
        tenantId: "tenant-a", branchId: "branch-a", type: "DELIVERY", status: "SERVED",
        servedById: "courier-a", servedBy: { branchId: "branch-a", status: "ACTIVE" },
      });
      return [{ id: "a", deliveryLocation: { latitude: 41.33, longitude: 69.25 }, courierTracking: fix }];
    } },
  } as unknown as PrismaService;
  const actor: AuthenticatedUser = {
    id: "user-a", employeeId: "courier-a", branchId: "branch-a", tenantId: "tenant-a",
    membershipId: "member-a", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const service = new CourierTrackingService(db);
  await assert.rejects(service.readCourierPlan({ ...actor, employeeId: "courier-b" }), NotFoundException);
  await assert.rejects(service.readCourierPlan({ ...actor, branchId: "branch-b" }), NotFoundException);
  assert.deepEqual(await service.readCourierPlan(actor), { status: "waiting-for-gps" });
  fix = { ...fix, courierId: "courier-a", updatedAt: new Date(now.getTime() - 30_000) };
  assert.deepEqual(await service.readCourierPlan(actor), { status: "waiting-for-gps" });
  const withoutBranch = { ...actor };
  delete withoutBranch.branchId;
  await assert.rejects(service.readCourierPlan(withoutBranch), NotFoundException);
});

test("a later customer sees only their ETA, not the earlier stop, path, or identifiers", async (t) => {
  const priorAllowlist = process.env.MAZETTO_NAVIGATION_PILOT_SCOPE;
  process.env.MAZETTO_NAVIGATION_PILOT_SCOPE = "private-branch:private-courier";
  t.after(() => {
    if (priorAllowlist === undefined) delete process.env.MAZETTO_NAVIGATION_PILOT_SCOPE;
    else process.env.MAZETTO_NAVIGATION_PILOT_SCOPE = priorAllowlist;
  });
  const now = new Date();
  const original = process.env.MAZETTO_PRIVATE_OSRM_URL;
  process.env.MAZETTO_PRIVATE_OSRM_URL = "http://fixture-route-private";
  t.after(() => {
    if (original === undefined) delete process.env.MAZETTO_PRIVATE_OSRM_URL;
    else process.env.MAZETTO_PRIVATE_OSRM_URL = original;
  });
  const legs = [[69.2, 41.3], [69.21, 41.31], [69.3, 41.4]];
  t.mock.method(globalThis, "fetch", async (input: URL) => input.pathname.startsWith("/table")
    ? Response.json({code: "Ok", durations: [[0,30,90],[20,0,60],[20,200,0]],
      distances: [[0,200,800],[100,0,300],[200,900,0]]})
    : Response.json({code: "Ok", routes: [{ distance: 500, duration: 90,
      geometry: {type: "LineString", coordinates: legs},
      legs: legs.slice(0,2).map(location => ({steps: [{distance: 10, name:"Other customer street",
        maneuver:{type:"depart",location}}]})),
    }]}));
  const gps = { courierId: "private-courier", latitude: 41.3, longitude: 69.2, accuracyMeters: 15, updatedAt: now };
  const db = { customerOrder: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => where.customerId === "later-customer" ? {
      branchId: "private-branch", deliveryLocation: { latitude: 41.4, longitude: 69.3 },
      order: { status: "SERVED", servedById: "private-courier" }, courierTracking: gps,
    } : null,
    findMany: async () => [
      { id: "earlier-private-order", deliveryLocation: { latitude: 41.31, longitude: 69.21 }, courierTracking: gps },
      { id: "later-order", deliveryLocation: { latitude: 41.4, longitude: 69.3 }, courierTracking: gps },
    ],
  } } as unknown as PrismaService;
  const read = () => CourierTrackingService.read(db, "later-order", "later-customer", "private-tenant");
  await read();
  await new Promise<void>(resolve => setImmediate(resolve));
  const result = await read();
  assert.equal(result.status, "active");
  assert.ok(result.status === "active");
  assert.equal(result.etaSeconds, 150);
  assert.equal(result.route, undefined);
  assert.doesNotMatch(JSON.stringify(result), /earlier-private-order|Other customer street|69\.21|41\.31/);
  gps.updatedAt = new Date(Date.now()-31_000);
  const stale = await read();
  assert.deepEqual(stale, {
    status:"stale", location:null, destination:{latitude:41.4,longitude:69.3},
    lastFixAt:gps.updatedAt.toISOString(), navigationPilot:true,
  });
  await assert.rejects(() => CourierTrackingService.read(db, "later-order", "other-customer", "private-tenant"));

});

test("only actual unfinished delivery owner receives currently assigned active courier contact", async ()=>{
  const employee={branchId:"b",status:"ACTIVE",phone:"+998900000000",user:{roles:[{role:{code:"COURIER"}}]}};
  const row={branchId:"b",deliveryLocation:{latitude:41.32,longitude:69.24},branch:{latitude:41.31,longitude:69.23},order:{status:"PREPARING",servedById:"courier-a",servedBy:employee},courierTracking:null};
  const db={customerOrder:{findFirst:async({where}: {where:{id:string;customerId:string;branch:{tenantId:string}}})=>where.id==="order"&&where.customerId==="owner"&&where.branch.tenantId==="tenant"?row:null}} as unknown as PrismaService;
  const read=()=>CourierTrackingService.read(db,"order","owner","tenant");
  assert.equal((await read()).courierPhone,"+998900000000");
  await assert.rejects(CourierTrackingService.read(db,"order","stranger","tenant"),NotFoundException);
  await assert.rejects(CourierTrackingService.read(db,"order","owner","other"),NotFoundException);
  employee.branchId="another";assert.equal((await read()).courierPhone,undefined);
  employee.branchId="b";employee.user.roles[0]!.role.code="CASHIER";assert.equal((await read()).courierPhone,undefined);
  employee.user.roles[0]!.role.code="COURIER";row.order.servedById="";assert.equal((await read()).courierPhone,undefined);
  row.order.servedById="courier-a";row.order.status="COMPLETED";assert.deepEqual(await read(),{status:"ended",location:null});
});
