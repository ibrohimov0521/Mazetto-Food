import { MAX_COURIER_STOPS, optimizeCourierStops } from "./courier-stop-order";
import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";

/** Disabled by default; requires an exact matched branch and employee pair. */
export function hasCourierNavigationPilot(
  branchId: string,
  employeeId: string,
  configured = process.env.MAZETTO_NAVIGATION_PILOT_SCOPE,
) {
  const identifier = /^[a-zA-Z0-9_-]{1,80}$/;
  if (!configured || !identifier.test(branchId) || !identifier.test(employeeId)) return false;
  return configured.split(",").some(candidate => candidate.trim() === `${branchId}:${employeeId}`);
}

export type RoutePoint = { latitude: number; longitude: number };
type RoutePair = [latitude: number, longitude: number];

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function readRoutePoint(value: unknown): RoutePoint | null {
  const { latitude, longitude } = record(value);
  return typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    Math.abs(latitude) <= 90 &&
    typeof longitude === "number" &&
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= 180 &&
    (latitude !== 0 || longitude !== 0)
    ? { latitude, longitude }
    : null;
}

function pointPair(value: unknown): RoutePair | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const point = readRoutePoint({ latitude: value[1], longitude: value[0] });
  return point ? [point.latitude, point.longitude] : null;
}

function nonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function parseOsrmRoute(value: unknown, expectedLegs = 1) {
  const body = record(value);
  if (body.code === "NoRoute" || body.code === "NoSegment") return null;
  if (body.code !== "Ok" || !Array.isArray(body.routes))
    throw new Error("Invalid routing response");
  const route = record(body.routes[0]);
  const shape = record(route.geometry);
  if (
    shape.type !== "LineString" ||
    !Array.isArray(shape.coordinates) ||
    shape.coordinates.length < 2 ||
    shape.coordinates.length > 10_000 ||
    !nonNegative(route.distance) ||
    !nonNegative(route.duration) ||
    !Array.isArray(route.legs) ||
    route.legs.length !== expectedLegs
  ) {
    throw new Error("Invalid routing response");
  }
  const geometry = shape.coordinates.map((candidate: unknown) => {
    const point = pointPair(candidate);
    if (!point) throw new Error("Invalid routing response");
    return point;
  });
  const rawSteps = route.legs.flatMap((candidate: unknown) => {
    const leg = record(candidate);
    if (!Array.isArray(leg.steps) || !leg.steps.length || leg.steps.length > 500)
      throw new Error("Invalid routing response");
    return leg.steps;
  });
  if (rawSteps.length > 1000) throw new Error("Invalid routing response");
  const steps = rawSteps.map((candidate: unknown) => {
    const step = record(candidate);
    const maneuver = record(step.maneuver);
    const point = pointPair(maneuver.location);
    if (
      !point ||
      !nonNegative(step.distance) ||
      typeof maneuver.type !== "string" ||
      !maneuver.type ||
      maneuver.type.length > 40
    ) {
      throw new Error("Invalid routing response");
    }
    return {
      latitude: point[0],
      longitude: point[1],
      type: maneuver.type,
      ...(typeof maneuver.modifier === "string"
        ? { modifier: maneuver.modifier.slice(0, 40) }
        : {}),
      ...(typeof step.name === "string" && step.name
        ? { name: step.name.slice(0, 120) }
        : {}),
      distanceMeters: step.distance,
    };
  });
  return {
    geometry,
    steps,
    distanceMeters: route.distance,
    durationSeconds: route.duration,
  };
}

function privateRouter(baseUrl: string) {
  const base = new URL(baseUrl);
  if (
    !["http:", "https:"].includes(base.protocol) || base.username ||
    base.password || base.pathname !== "/" || base.search || base.hash ||
    base.hostname.toLowerCase().replace(/\.$/, "") === "router.project-osrm.org"
  ) throw new Error("Invalid private routing configuration");
  return base;
}

function routerCoordinate(point: RoutePoint) {
  return `${point.longitude.toFixed(5)},${point.latitude.toFixed(5)}`;
}

async function readPrivateRouter(url: URL, request: typeof fetch, timeoutMs = 4200) {
  const response = await request(url, {
    method: "GET",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.body) throw new Error("Missing routing response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > 1_048_576) {
        await reader.cancel();
        throw new Error("Oversized routing response");
      }
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return { response, data: JSON.parse(body) as unknown };
}

export async function buildCourierStopPlan(
  origin: RoutePoint,
  destinations: readonly RoutePoint[],
  baseUrl = process.env.MAZETTO_PRIVATE_OSRM_URL,
  request = fetch,
) {
  if (!baseUrl)
    throw new ServiceUnavailableException("Navigation temporarily unavailable");
  if (!readRoutePoint(origin) || destinations.length < 1 ||
      destinations.length > MAX_COURIER_STOPS ||
      !destinations.every(point => readRoutePoint(point)))
    throw new UnprocessableEntityException("No usable delivery points");

  try {
    const coordinates = [origin, ...destinations].map(routerCoordinate).join(";");
    const url = new URL(`/table/v1/driving/${coordinates}`, privateRouter(baseUrl));
    url.search = "annotations=duration,distance&radiuses=" +
      [75, ...destinations.map(() => 100)].join(";");
    const { response, data } = await readPrivateRouter(url, request, 1200);
    const body = record(data);
    if (body.code === "NoTable" || body.code === "NoSegment") return null;
    if (!response.ok || body.code !== "Ok") throw new Error("Invalid route table");
    const plan = optimizeCourierStops(body.durations, body.distances, destinations.length);
    if (!plan) return null;
    const ordered = [origin, ...plan.stops.map(stop => destinations[stop.index - 1]!)];
    const routeUrl = new URL(
      `/route/v1/driving/${ordered.map(routerCoordinate).join(";")}`,
      privateRouter(baseUrl),
    );
    routeUrl.search = "alternatives=false&overview=full&geometries=geojson&steps=true&radiuses=" +
      [75, ...destinations.map(() => 100)].join(";");
    const routeReply = await readPrivateRouter(routeUrl, request, 1200);
    const road = parseOsrmRoute(routeReply.data, destinations.length);
    if (!road) return null;
    if (!routeReply.response.ok) throw new Error("Invalid route response");
    return { ...plan, geometry: road.geometry, steps: road.steps };
  } catch {
    // Never surface the private endpoint or coordinates in the error response.
    throw new ServiceUnavailableException("Navigation temporarily unavailable");
  }
}

export async function buildCourierRoute(
  origin: RoutePoint,
  destination: RoutePoint,
  baseUrl = process.env.MAZETTO_PRIVATE_OSRM_URL,
  request = fetch,
) {
  if (!baseUrl)
    throw new ServiceUnavailableException("Navigation temporarily unavailable");
  if (!readRoutePoint(origin) || !readRoutePoint(destination))
    throw new UnprocessableEntityException("No usable GPS point");
  try {
    const base = privateRouter(baseUrl);
    const url = new URL(
      `/route/v1/driving/${routerCoordinate(origin)};${routerCoordinate(destination)}`,
      base,
    );
    url.search =
      "alternatives=false&overview=full&geometries=geojson&steps=true&radiuses=75;100";
    const { response, data } = await readPrivateRouter(url, request);
    const route = parseOsrmRoute(data);
    if (!route)
      throw new UnprocessableEntityException("No verified road route");
    if (!response.ok) throw new Error("Routing service error");
    return route;
  } catch (error) {
    if (error instanceof UnprocessableEntityException) throw error;
    // Provider errors may include the computed URL. Do not expose or log coordinates.
    throw new ServiceUnavailableException("Navigation temporarily unavailable");
  }
}

type RoadPlan = Awaited<ReturnType<typeof buildCourierStopPlan>>;
const activePlans = new Map<string, { expires: number; work: Promise<RoadPlan>; result?: RoadPlan }>();

function getActivePlan(
  scope: string,
  origin: RoutePoint,
  stops: readonly { id: string; point: RoutePoint }[],
) {
  const now = Date.now();
  const key = JSON.stringify([scope, origin.latitude.toFixed(4), origin.longitude.toFixed(4),
    stops.map(stop => [stop.id, routerCoordinate(stop.point)])]);
  const cached = activePlans.get(key);
  if (cached && cached.expires > now) return cached;
  for (const [id, entry] of activePlans) if (entry.expires <= now) activePlans.delete(id);
  if (activePlans.size >= 150) return undefined;
  const entry: { expires: number; work: Promise<RoadPlan>; result?: RoadPlan } = {
    expires: now + 15_000,
    work: buildCourierStopPlan(origin, stops.map(stop => stop.point)),
  };
  activePlans.set(key, entry);
  void entry.work.then(result => { entry.result = result; }, () => { entry.result = null; });
  return entry;
}

export function readSharedCourierPlan(
  scope: string,
  origin: RoutePoint,
  stops: readonly { id: string; point: RoutePoint }[],
  wait: true,
): Promise<RoadPlan> | undefined;
export function readSharedCourierPlan(
  scope: string,
  origin: RoutePoint,
  stops: readonly { id: string; point: RoutePoint }[],
  wait?: false,
): RoadPlan | undefined;
export function readSharedCourierPlan(
  scope: string,
  origin: RoutePoint,
  stops: readonly { id: string; point: RoutePoint }[],
  wait = false,
) {
  const entry = getActivePlan(scope, origin, stops);
  return wait ? entry?.work : entry?.result;
}

export type CustomerRoadEstimate = {
  geometry: RoutePair[];
  distanceMeters: number;
  durationSeconds: number;
};

type PendingEstimate = {
  courierId: string;
  expiresAt: number;
  destinationKey: string;
  result?: Awaited<ReturnType<typeof buildCourierRoute>>;
};

const customerEstimates = new Map<string, PendingEstimate>();

export function discardCustomerRoadEstimate(orderId: string) {
  customerEstimates.delete(orderId);
}

// Never block GPS reads on route calculation. The next authorized poll can
// display a successful estimate. This bounded in-memory cache is not a history.
export function customerRoadEstimate(
  id: string,
  courierId: string,
  origin: RoutePoint,
  destination: RoutePoint,
): CustomerRoadEstimate | undefined {
  const route = staffRoadEstimate(id, courierId, origin, destination);
  if (!route) return;
  const { geometry, distanceMeters, durationSeconds } = route;
  return { geometry, distanceMeters, durationSeconds };
}

/** Only expose the full shape after authorization for this specific assigned order. */
export function staffRoadEstimate(
  id: string,
  courierId: string,
  origin: RoutePoint,
  destination: RoutePoint,
): Awaited<ReturnType<typeof buildCourierRoute>> | undefined {
  if (!process.env.MAZETTO_PRIVATE_OSRM_URL) return;
  const now = Date.now();
  const current = customerEstimates.get(id);
  const destinationKey = `${destination.latitude},${destination.longitude}`;
  if (current?.courierId === courierId && current.destinationKey === destinationKey && current.expiresAt > now)
    return current.result;
  for (const [key, entry] of customerEstimates) {
    if (entry.expiresAt <= now) customerEstimates.delete(key);
  }
  if (customerEstimates.size >= 250 && !customerEstimates.has(id)) return;
  const next: PendingEstimate = { courierId, destinationKey, expiresAt: now + 18_000 };
  customerEstimates.set(id, next);
  setTimeout(() => {
    if (customerEstimates.get(id) === next) customerEstimates.delete(id);
  }, 18_000).unref();
  void buildCourierRoute(origin, destination)
    .then((route) => {
      if (customerEstimates.get(id) === next && next.expiresAt > Date.now()) {
        next.result = route;
      }
    })
    .catch(() => {
      // Wait until the short cooldown after failures. No approximation.
    });
}
