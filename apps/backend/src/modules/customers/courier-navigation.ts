import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";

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

export function parseOsrmRoute(value: unknown) {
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
    route.legs.length !== 1
  ) {
    throw new Error("Invalid routing response");
  }
  const geometry = shape.coordinates.map((candidate: unknown) => {
    const point = pointPair(candidate);
    if (!point) throw new Error("Invalid routing response");
    return point;
  });
  const leg = record(route.legs[0]);
  if (
    !Array.isArray(leg.steps) ||
    !leg.steps.length ||
    leg.steps.length > 500
  ) {
    throw new Error("Invalid routing response");
  }
  const steps = leg.steps.map((candidate: unknown) => {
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

export async function buildCourierRoute(
  origin: RoutePoint,
  destination: RoutePoint,
  baseUrl = process.env.MAZETTO_PRIVATE_OSRM_URL,
  request = fetch,
) {
  if (!baseUrl)
    throw new ServiceUnavailableException("Navigation temporarily unavailable");
  if (!readRoutePoint(origin))
    throw new UnprocessableEntityException("No usable GPS point");
  try {
    const base = new URL(baseUrl);
    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash ||
      base.hostname === "router.project-osrm.org"
    ) {
      throw new Error("Invalid private routing configuration");
    }
    const coord = (point: RoutePoint) =>
      `${point.longitude.toFixed(5)},${point.latitude.toFixed(5)}`;
    const url = new URL(
      `/route/v1/driving/${coord(origin)};${coord(destination)}`,
      base,
    );
    url.search =
      "alternatives=false&overview=full&geometries=geojson&steps=true&radiuses=75;100";
    const response = await request(url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(4200),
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
    const route = parseOsrmRoute(JSON.parse(body));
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

export type CustomerRoadEstimate = {
  geometry: RoutePair[];
  distanceMeters: number;
  durationSeconds: number;
};

type PendingEstimate = {
  courierId: string;
  sessionId: string;
  destination: RoutePoint;
  refreshAt: number;
  expiresAt: number;
  pending: boolean;
  result?: CustomerRoadEstimate;
  cleanup?: ReturnType<typeof setTimeout>;
};

const REFRESH_MS = 12_000;
const HARD_EXPIRY_MS = 28_000;
const customerEstimates = new Map<string, PendingEstimate>();

export function discardCustomerRoadEstimate(orderId: string) {
  const entry = customerEstimates.get(orderId);
  if (entry?.cleanup) clearTimeout(entry.cleanup);
  customerEstimates.delete(orderId);
}

// GPS reads don't wait for routing. Keep the last verified route for this
// session and destination during a refresh, but never past its hard expiry.
export function customerRoadEstimate(
  id: string,
  courierId: string,
  sessionId: string,
  origin: RoutePoint,
  destination: RoutePoint,
): CustomerRoadEstimate | undefined {
  if (!process.env.MAZETTO_PRIVATE_OSRM_URL) {
    discardCustomerRoadEstimate(id);
    return;
  }
  const now = Date.now();
  for (const [key, entry] of customerEstimates) {
    if (!entry.pending && entry.expiresAt <= now && entry.refreshAt <= now)
      discardCustomerRoadEstimate(key);
  }
  let entry = customerEstimates.get(id);
  if (
    entry &&
    (entry.courierId !== courierId ||
      entry.sessionId !== sessionId ||
      entry.destination.latitude !== destination.latitude ||
      entry.destination.longitude !== destination.longitude)
  ) {
    discardCustomerRoadEstimate(id);
    entry = undefined;
  }
  if (!entry) {
    if (customerEstimates.size >= 250) return;
    entry = { courierId, sessionId, destination, refreshAt: 0, expiresAt: 0, pending: false };
    customerEstimates.set(id, entry);
  }
  const current = entry;
  if (!current.pending && now >= current.refreshAt) {
    current.pending = true;
    current.refreshAt = now + REFRESH_MS;
    if (current.cleanup) clearTimeout(current.cleanup);
    current.cleanup = setTimeout(() => {
      if (customerEstimates.get(id) === current) discardCustomerRoadEstimate(id);
    }, HARD_EXPIRY_MS).unref();
    void buildCourierRoute(origin, destination)
      .then(({ geometry, distanceMeters, durationSeconds }) => {
        if (customerEstimates.get(id) === current && now + HARD_EXPIRY_MS > Date.now()) {
          current.result = { geometry, distanceMeters, durationSeconds };
          current.expiresAt = now + HARD_EXPIRY_MS;
        }
      })
      .catch((error: unknown) => {
        if (error instanceof UnprocessableEntityException) {
          // An authoritative no-route response supersedes any previous result.
          delete current.result;
          current.expiresAt = 0;
        }
      })
      .finally(() => {
        current.pending = false;
      });
  }
  return current.expiresAt > now ? current.result : undefined;
}
