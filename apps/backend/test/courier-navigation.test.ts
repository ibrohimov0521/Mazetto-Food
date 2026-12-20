import assert from "node:assert/strict";
import test from "node:test";
import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  buildCourierRoute,
  buildCourierStopPlan,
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

test("private table selects stop order and draws the same itinerary on roads", async () => {
  const close = { latitude: 41.31, longitude: 69.21 };
  const paths: string[] = [];
  const plan = await buildCourierStopPlan(start, [close, destination], "http://private-routing", async (input, options) => {
    const url = new URL(String(input));
    paths.push(url.pathname);
    assert.equal(options?.redirect, "error");
    assert.equal(url.hostname, "private-routing");
    if (url.pathname.startsWith("/table")) {
      assert.equal(url.searchParams.get("annotations"), "duration,distance");
      assert.equal(url.searchParams.has("fallback_speed"), false);
      return Response.json({
        code: "Ok", durations: [[0, 30, 40], [20, 0, 400], [20, 20, 0]],
        distances: [[0, 150, 200], [150, 0, 700], [200, 80, 0]],
      });
    }
    return Response.json({ code: "Ok", routes: [{ ...fixture.routes[0], legs: [
      fixture.routes[0]!.legs[0], fixture.routes[0]!.legs[0],
    ] }] });
  });
  assert.deepEqual(paths, [
    "/table/v1/driving/69.20000,41.30000;69.21000,41.31000;69.24000,41.32000",
    "/route/v1/driving/69.20000,41.30000;69.24000,41.32000;69.21000,41.31000",
  ]);
  assert.deepEqual(plan?.stops, [
    { index: 2, distanceMeters: 200, arrivalSeconds: 40 },
    { index: 1, distanceMeters: 280, arrivalSeconds: 120 },
  ]);
  assert.equal(plan?.steps.length, 2);
  assert.equal(plan?.geometry.length, 3);
  await assert.rejects(buildCourierStopPlan(start, [close], "https://router.project-osrm.org.", async () => {
    assert.fail("public router must not receive courier coordinates");
  }), ServiceUnavailableException);
});

test("an unreachable assigned road never turns into a straight line or made-up ETA", async () => {
  let count = 0;
  const plan = await buildCourierStopPlan(start, [destination], "http://private-routing", async () => {
    count++;
    return Response.json({ code: "Ok", durations: [[0, null], [null, 0]], distances: [[0, null], [null, 0]] });
  });
  assert.equal(plan, null);
  assert.equal(count, 1);
});
