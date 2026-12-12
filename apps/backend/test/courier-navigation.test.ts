import assert from "node:assert/strict";
import test from "node:test";
import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  buildCourierRoute,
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
