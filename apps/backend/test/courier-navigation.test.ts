import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  buildCourierRoute,
  customerRoadEstimate,
  discardCustomerRoadEstimate,
  parseOsrmRoute,
  readRoutePoint,
} from "../src/modules/customers/courier-navigation";

const start = { latitude: 41.3, longitude: 69.2 };
const destination = { latitude: 41.32, longitude: 69.24 };
const fixture = {
  code: "Ok",
  routes: [
    {
      distance: 4120,
      duration: 390,
      geometry: {
        type: "LineString",
        coordinates: [
          [69.2, 41.3],
          [69.21, 41.3],
          [69.24, 41.32],
        ],
      },
      legs: [
        {
          steps: [
            {
              name: "Main Street",
              distance: 500,
              maneuver: {
                type: "turn",
                modifier: "right",
                location: [69.21, 41.3],
              },
            },
          ],
        },
      ],
    },
  ],
};

test("decodes road geometry, maneuver and real estimates; malformed routes do not appear live", () => {
  assert.deepEqual(readRoutePoint(start), start);
  assert.equal(readRoutePoint({ latitude: "41.3", longitude: 69.2 }), null);
  assert.equal(readRoutePoint({ latitude: 0, longitude: 0 }), null);
  assert.deepEqual(parseOsrmRoute(fixture), {
    geometry: [
      [41.3, 69.2],
      [41.3, 69.21],
      [41.32, 69.24],
    ],
    distanceMeters: 4120,
    durationSeconds: 390,
    steps: [
      {
        latitude: 41.3,
        longitude: 69.21,
        type: "turn",
        modifier: "right",
        name: "Main Street",
        distanceMeters: 500,
      },
    ],
  });
  assert.equal(parseOsrmRoute({ code: "NoRoute" }), null);
  assert.throws(() => parseOsrmRoute({ code: "Ok", routes: [] }));
});

test("uses only configured private router, no redirects, and asks for real steps", async () => {
  let requests = 0;
  const request: typeof fetch = async (url, options) => {
    requests++;
    assert.equal(
      String(url).split("?")[0],
      "http://private-routing/route/v1/driving/69.20000,41.30000;69.24000,41.32000",
    );
    assert.equal(new URL(String(url)).searchParams.get("steps"), "true");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.cache, "no-store");
    return Response.json(fixture);
  };
  const result = await buildCourierRoute(
    start,
    destination,
    "http://private-routing",
    request,
  );
  assert.equal(result.durationSeconds, 390);
  await assert.rejects(
    buildCourierRoute(start, destination, "", request),
    ServiceUnavailableException,
  );
  await assert.rejects(
    buildCourierRoute(
      start,
      destination,
      "https://router.project-osrm.org",
      request,
    ),
    ServiceUnavailableException,
  );
  assert.equal(requests, 1);
  await assert.rejects(
    buildCourierRoute(start, destination, "http://private-routing", async () =>
      Response.json({ code: "NoSegment" }, { status: 400 }),
    ),
    UnprocessableEntityException,
  );
  await assert.rejects(
    buildCourierRoute(
      start,
      destination,
      "http://private-routing",
      async () => {
        throw new Error("sensitive details");
      },
    ),
    {
      message: "Navigation temporarily unavailable",
    },
  );
});

test("customer route stays visible over multiple healthy eight-second polls", async (t) => {
  const state = mockCustomerRouter(t);
  const id = "healthy";
  assert.equal(customerRoadEstimate(id, "courier", "session", start, destination), undefined);
  await state.flush();
  for (let second = 8; second <= 64; second += 8) {
    state.setTime(second);
    const route = customerRoadEstimate(id, "courier", "session", start, destination);
    assert.equal(route?.durationSeconds, 390, `route should remain visible at ${second}s`);
    await state.flush();
  }
  assert.equal(state.calls(), 5);
});

test("no route clears the estimate; transient failures expire without a fake ETA and recover", async (t) => {
  const state = mockCustomerRouter(t);
  const read = () => customerRoadEstimate("failure", "courier", "session", start, destination);
  read();
  await state.flush();
  assert.equal(read()?.durationSeconds, 390);
  state.setMode("offline");
  state.setTime(16);
  assert.equal(read()?.durationSeconds, 390);
  await state.flush();
  state.setTime(24);
  assert.equal(read()?.durationSeconds, 390);
  state.setTime(28);
  assert.equal(read(), undefined);
  await state.flush();
  state.setMode("ok");
  state.setTime(40);
  assert.equal(read(), undefined);
  await state.flush();
  assert.equal(read()?.durationSeconds, 390);
  state.setMode("no-route");
  state.setTime(56);
  assert.equal(read()?.durationSeconds, 390);
  await state.flush();
  assert.equal(read(), undefined);
});

test("routes cannot carry over across destinations, couriers, sessions, or invalidation", async (t) => {
  const state = mockCustomerRouter(t);
  const read = (courier: string, session: string, end = destination) =>
    customerRoadEstimate("switch", courier, session, start, end);
  read("a", "1");
  await state.flush();
  assert.equal(read("a", "1")?.durationSeconds, 390);
  assert.equal(read("a", "2"), undefined);
  await state.flush();
  assert.equal(read("b", "2"), undefined);
  await state.flush();
  const newEnd = { ...destination, latitude: 41.35 };
  assert.equal(read("b", "2", newEnd), undefined);
  discardCustomerRoadEstimate("switch");
  await state.flush();
  assert.equal(read("b", "2", newEnd), undefined);
  await state.flush();
  assert.equal(read("b", "2", newEnd)?.durationSeconds, 390);
});

function mockCustomerRouter(t: TestContext) {
  const original = process.env.MAZETTO_PRIVATE_OSRM_URL;
  process.env.MAZETTO_PRIVATE_OSRM_URL = "http://private-routing";
  t.after(() => {
    if (original === undefined) delete process.env.MAZETTO_PRIVATE_OSRM_URL;
    else process.env.MAZETTO_PRIVATE_OSRM_URL = original;
    for (const id of ["healthy", "failure", "switch"]) discardCustomerRoadEstimate(id);
  });
  let now = 100_000;
  let calls = 0;
  let mode: "ok" | "offline" | "no-route" = "ok";
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (mode === "offline") throw new Error("synthetic router timeout");
    return mode === "no-route"
      ? Response.json({ code: "NoRoute" }, { status: 400 })
      : Response.json(fixture);
  });
  return {
    calls: () => calls,
    setMode: (next: typeof mode) => { mode = next; },
    setTime: (seconds: number) => { now = 100_000 + seconds * 1000; },
    flush: () => new Promise<void>((resolve) => setImmediate(resolve)),
  };
}
