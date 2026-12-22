import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { OrderStatus, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { MAX_COURIER_STOPS } from "./courier-stop-order";
import { normalizeCustomerPhone } from "./customer-phone";
import { requireEmployee } from "./customer-shared";
import type { UpdateCourierLocationDto } from "./dto/courier-tracking.dto";
import {
  readSharedCourierPlan,
  customerRoadEstimate,
  discardCustomerRoadEstimate,
  hasCourierNavigationPilot,
  readRoutePoint,
  staffRoadEstimate,
  type CustomerRoadEstimate,
  type RoutePoint,
} from "./courier-navigation";

const FRESHNESS_MS = 30_000;
const SESSION_IDLE_MS = 30 * 60_000;
const UUID =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

type RoutingScope = { tenantId: string; branchId: string; courierId: string };
function routingKey({ tenantId, branchId, courierId }: RoutingScope) {
  return JSON.stringify([tenantId, branchId, courierId]);
}

function routeAssignments(prisma: Pick<PrismaService, "customerOrder">, { tenantId, branchId, courierId }: RoutingScope) {
  return prisma.customerOrder.findMany({
    where: {
      type: "DELIVERY",
      branch: { id: branchId, tenantId },
      customer: { tenantId },
      order: {
        tenantId, branchId, type: "DELIVERY", status: OrderStatus.SERVED,
        servedById: courierId, servedBy: { branchId, status: "ACTIVE" },
      },
    },
    select: {
      id: true, deliveryLocation: true,
      courierTracking: { select: { courierId: true, latitude: true, longitude: true, updatedAt: true } },
    },
    orderBy: { id: "asc" },
    take: MAX_COURIER_STOPS + 1,
  });
}

type TrackingView = ({ restaurant?: RoutePoint; courierPhone?: string } & (
  | { status: "waiting"; location: null; destination?: RoutePoint; navigationPilot?: true }
  | { status: "stale"; location: null; destination?: RoutePoint; lastFixAt: string; navigationPilot?: true }
  | { status: "ended"; location: null }
  | {
      status: "active";
      destination?: RoutePoint;
      route?: CustomerRoadEstimate;
      etaSeconds?: number;
      navigationPilot?: true;
      location: {
        latitude: number;
        longitude: number;
        accuracyMeters?: number;
        updatedAt: string;
      };
    }));

@Injectable()
export class CourierTrackingService {
  constructor(private readonly prisma: PrismaService) {}

  static async read(
    prisma: Pick<PrismaService, "customerOrder">,
    id: string,
    customerId: string,
    tenantId: string,
  ): Promise<TrackingView> {
    return this.readScoped(prisma, id, {
      customerId,
      type: "DELIVERY",
      branch: { tenantId },
      customer: { tenantId },
      order: { tenantId, type: "DELIVERY" },
    }, false, tenantId);
  }

  async readForCourier(id: string, user: AuthenticatedUser, includeManeuvers = false): Promise<TrackingView> {
    const courierId = requireEmployee(user);
    const branchId = user.branchId;
    if (!branchId) throw new NotFoundException("Active assigned delivery not found");
    const scope = await resolveRestaurantScope(this.prisma, user, branchId);
    return CourierTrackingService.readScoped(this.prisma, id, {
      type: "DELIVERY",
      branch: { tenantId: scope.tenantId, id: branchId },
      customer: { tenantId: scope.tenantId },
      order: {
        tenantId: scope.tenantId,
        branchId,
        type: "DELIVERY",
        status: OrderStatus.SERVED,
        servedById: courierId,
        servedBy: { branchId, status: "ACTIVE" },
      },
    }, includeManeuvers);
  }

  assertNativeNavigationPilot(user: AuthenticatedUser) {
    if (!user.employeeId || !user.branchId || !hasCourierNavigationPilot(user.branchId, user.employeeId))
      throw new NotFoundException("Active assigned delivery not found");
  }

  async readCourierPlan(user: AuthenticatedUser) {
    const courierId = requireEmployee(user);
    const branchId = user.branchId;
    if (!branchId || !hasCourierNavigationPilot(branchId, courierId)) throw new NotFoundException("Active assigned delivery not found");
    const { tenantId } = await resolveRestaurantScope(this.prisma, user, branchId);
    const scope = { tenantId, branchId, courierId };
    const rows = await routeAssignments(this.prisma, scope);
    if (!rows.length) return { status: "empty" as const };
    if (rows.length > MAX_COURIER_STOPS) return { status: "too-many-stops" as const };
    const now = Date.now();
    const latest = rows.map(row => row.courierTracking).filter(fix =>
      fix?.courierId === courierId && now - fix.updatedAt.getTime() >= 0 &&
      now - fix.updatedAt.getTime() < FRESHNESS_MS &&
      readRoutePoint(fix)
    ).sort((a, b) => b!.updatedAt.getTime() - a!.updatedAt.getTime())[0];
    const origin = readRoutePoint(latest);
    if (!origin || !latest) return { status: "waiting-for-gps" as const };
    const stops = rows.map(row => ({ id: row.id, point: readRoutePoint(row.deliveryLocation) }));
    if (stops.some(stop => !stop.point)) return { status: "missing-destination" as const };
    const plan = await readSharedCourierPlan(routingKey(scope), origin,
      stops.map(stop => ({ id: stop.id, point: stop.point! })), true);
    if (Date.now() - latest.updatedAt.getTime() >= FRESHNESS_MS)
      return { status: "waiting-for-gps" as const };
    if (!plan) return { status: "no-road-route" as const };
    return {
      status: "ready" as const, origin, updatedAt: latest.updatedAt.toISOString(),
      geometry: plan.geometry, steps: plan.steps,
      totalDistanceMeters: plan.totalDistanceMeters,
      totalSeconds: plan.totalSeconds,
      stops: plan.stops.map(({ index, ...estimate }) => ({
        orderId: stops[index - 1]!.id, destination: stops[index - 1]!.point!, ...estimate,
      })),
    };
  }

  private static async readScoped(
    prisma: Pick<PrismaService, "customerOrder">,
    id: string,
    where: Prisma.CustomerOrderWhereInput,
    includeManeuvers = false,
    customerTenantId?: string,
  ): Promise<TrackingView> {
    const order = await prisma.customerOrder.findFirst({
      where: { id, ...where },
      select: {
        deliveryLocation: true,
        branchId: true,
        branch: { select: { latitude: true, longitude: true } },
        order: { select: { status: true, servedById: true, servedBy: { select: {
          branchId: true, status: true, phone: true,
          user: { select: { roles: { where: { role: { code: "COURIER" } }, select: { role: { select: { code: true } } } } } },
        } } } },
        courierTracking: {
          select: {
            courierId: true,
            latitude: true,
            longitude: true,
            accuracyMeters: true,
            updatedAt: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException("Delivery not found");
    if (
      order.order.status === OrderStatus.COMPLETED ||
      order.order.status === OrderStatus.CANCELLED
    ) {
      discardCustomerRoadEstimate(id);
      return { status: "ended", location: null };
    }
    const point = readRoutePoint(order.deliveryLocation);
    const scopedPilot = customerTenantId && order.branchId && order.order.status === OrderStatus.SERVED &&
      order.order.servedById && hasCourierNavigationPilot(order.branchId, order.order.servedById);
    const restaurant = customerTenantId && order.branch?.latitude != null && order.branch.longitude != null
      ? readRoutePoint({ latitude: Number(order.branch.latitude), longitude: Number(order.branch.longitude) }) : null;
    // Owner approved disclosure only to the owner of an unfinished delivery assigned
    // to this active branch courier. No phone in staff or terminal-order responses.
    let courierPhone: string | null = null;
    const employee = order.order.servedBy;
    if (customerTenantId && order.order.servedById && employee?.status === "ACTIVE" &&
        employee.branchId === order.branchId && employee.user?.roles.some(role => role.role.code === "COURIER") && employee.phone) {
      try { courierPhone = normalizeCustomerPhone(employee.phone); } catch { /* invalid number: show restaurant contact */ }
    }
    const target = { ...(restaurant ? { restaurant } : {}), ...(courierPhone ? { courierPhone } : {}), ...(point ? { destination: point } : {}), ...(scopedPilot ? { navigationPilot: true as const } : {}) };
    const value = order.courierTracking;
    if (
      order.order.status !== OrderStatus.SERVED ||
      !value ||
      value.courierId !== order.order.servedById
    ) {
      discardCustomerRoadEstimate(id);
      return { status: "waiting", location: null, ...target };
    }
    if (value.latitude === null || value.longitude === null) {
      discardCustomerRoadEstimate(id);
      return { status: "waiting", location: null, ...target };
    }
    if (Date.now() - value.updatedAt.getTime() >= FRESHNESS_MS) {
      discardCustomerRoadEstimate(id);
      return { status: "stale", location: null, lastFixAt: value.updatedAt.toISOString(), ...target };
    }
    const origin = { latitude: value.latitude, longitude: value.longitude };
    let route: CustomerRoadEstimate | undefined;
    let etaSeconds: number | undefined;
    if (point && !customerTenantId) route = (includeManeuvers ? staffRoadEstimate : customerRoadEstimate)(
      id, value.courierId, origin, point,
    );
    if (point && customerTenantId && (!order.branchId || !hasCourierNavigationPilot(order.branchId, value.courierId))) {
      route = customerRoadEstimate(id, value.courierId, origin, point);
    }
    if (point && !includeManeuvers && customerTenantId && order.branchId && process.env.MAZETTO_PRIVATE_OSRM_URL &&
        hasCourierNavigationPilot(order.branchId, value.courierId)) {
      const scope = { tenantId: customerTenantId, branchId: order.branchId, courierId: value.courierId };
      const assignments = await routeAssignments(prisma, scope);
      if (assignments.length === 1 && assignments[0]?.id === id) {
        route = customerRoadEstimate(id, value.courierId, origin, point);
      } else if (assignments.length > 1 && assignments.length <= MAX_COURIER_STOPS) {
        const stops = assignments.map(row => ({ id: row.id, point: readRoutePoint(row.deliveryLocation) }));
        if (stops.some(stop => stop.id === id) && stops.every(stop => stop.point)) {
          const plan = readSharedCourierPlan(routingKey(scope), origin,
            stops.map(stop => ({ id: stop.id, point: stop.point! })));
          const ownStop = plan?.stops.find(stop => stops[stop.index - 1]?.id === id);
          if (ownStop) {
            etaSeconds = ownStop.arrivalSeconds;
            // The multi-stop geometry reveals other customers' locations.
            // Only use the independently computed road to this customer's own pin if they are next.
            if (plan?.stops[0] === ownStop) route = customerRoadEstimate(id, value.courierId, origin, point);
          }
        }
      }
    }
    if (Date.now() - value.updatedAt.getTime() >= FRESHNESS_MS)
      return { status: "stale", location: null, lastFixAt: value.updatedAt.toISOString(), ...target };
    return {
      status: "active",
      ...target,
      ...(route ? { route } : {}),
      ...(etaSeconds !== undefined ? { etaSeconds } : {}),
      location: {
        latitude: value.latitude,
        longitude: value.longitude,
        ...(value.accuracyMeters !== null
          ? { accuracyMeters: value.accuracyMeters }
          : {}),
        updatedAt: value.updatedAt.toISOString(),
      },
    };
  }

  read(id: string, customerId: string, tenantId: string) {
    return CourierTrackingService.read(this.prisma, id, customerId, tenantId);
  }

  async eligibleOrders(
    user: AuthenticatedUser,
  ): Promise<{ orderIds: string[] }> {
    // An otherwise global role cannot discover tracking jobs without an
    // actual, active employee assignment at the same branch.
    if (!user.employeeId || !user.branchId) return { orderIds: [] };
    const scope = await resolveRestaurantScope(
      this.prisma,
      user,
      user.branchId,
    );
    const rows = await this.prisma.customerOrder.findMany({
      where: {
        type: "DELIVERY",
        branch: { id: user.branchId, tenantId: scope.tenantId },
        order: {
          type: "DELIVERY",
          status: OrderStatus.SERVED,
          branchId: user.branchId,
          tenantId: scope.tenantId,
          servedById: user.employeeId,
          servedBy: { branchId: user.branchId, status: "ACTIVE" },
        },
      },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    return { orderIds: rows.map(({ id }) => id) };
  }

  private async requireOpenCourierShift(tx: Prisma.TransactionClient, user: AuthenticatedUser, courierId: string) {
    if (!user.branchId) throw new NotFoundException("Active courier shift not found");
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "shifts"
      WHERE "employeeId" = ${courierId} AND "branchId" = ${user.branchId}
        AND status = 'OPEN' AND type = 'COURIER'
      LIMIT 1 FOR SHARE
    `;
    if (!rows.length) throw new ConflictException("Active courier shift required");
  }

  start(id: string, user: AuthenticatedUser, requireShift = false) {
    return this.withAssignedDelivery(id, user, async (tx, courierId) => {
      if (requireShift) await this.requireOpenCourierShift(tx, user, courierId);
      const sessionId = randomUUID();
      const data = {
        courierId,
        sessionId,
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        updatedAt: new Date(),
      };
      await tx.courierTracking.upsert({
        where: { customerOrderId: id },
        create: { customerOrderId: id, ...data },
        update: data,
      });
      discardCustomerRoadEstimate(id);
      return { sessionId };
    });
  }

  update(id: string, user: AuthenticatedUser, dto: UpdateCourierLocationDto, requireShift = false) {
    return this.withAssignedDelivery(id, user, async (tx, courierId) => {
      if (requireShift) await this.requireOpenCourierShift(tx, user, courierId);
      const now = new Date();
      const wrote = await tx.courierTracking.updateMany({
        where: {
          customerOrderId: id,
          courierId,
          sessionId: dto.sessionId,
          updatedAt: { gt: new Date(now.getTime() - SESSION_IDLE_MS) },
        },
        data: {
          latitude: dto.latitude,
          longitude: dto.longitude,
          accuracyMeters: dto.accuracyMeters ?? null,
          updatedAt: now,
        },
      });
      if (!wrote.count)
        throw new ConflictException("Location sharing session has ended");
      return { updatedAt: now.toISOString() };
    });
  }

  stop(id: string, user: AuthenticatedUser, sessionId?: string) {
    if (!sessionId || !UUID.test(sessionId))
      throw new BadRequestException("Valid tracking session required");
    return this.withAssignedDelivery(id, user, async (tx, courierId) => {
      const deleted = await tx.courierTracking.deleteMany({
        where: { customerOrderId: id, courierId, sessionId },
      });
      if (deleted.count) discardCustomerRoadEstimate(id);
      return { stopped: deleted.count > 0 };
    });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async discardExpiredTracking() {
    const now = Date.now();
    // Scrub stale points, but retain the consent session briefly so a
    // foreground courier can recover from a temporary outage without re-tapping.
    await this.prisma.courierTracking.updateMany({
      where: {
        updatedAt: { lte: new Date(now - FRESHNESS_MS) },
        latitude: { not: null },
      },
      data: { latitude: null, longitude: null, accuracyMeters: null },
    });
    await this.prisma.courierTracking.deleteMany({
      where: { updatedAt: { lte: new Date(now - SESSION_IDLE_MS) } },
    });
  }

  private async withAssignedDelivery<T>(
    id: string,
    user: AuthenticatedUser,
    operation: (tx: Prisma.TransactionClient, courierId: string) => Promise<T>,
  ): Promise<T> {
    const courierId = requireEmployee(user);
    const scope = await resolveRestaurantScope(this.prisma, user);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const matching = await tx.$queryRaw<{ id: string }[]>`
          SELECT o.id FROM "orders" o
          JOIN "customer_orders" c ON c."orderId" = o.id AND c."branchId" = o."branchId"
          JOIN "branches" b ON b.id = c."branchId"
          JOIN "employees" e ON e.id = o."servedById" AND e."branchId" = b.id
          WHERE c.id = ${id} AND b."tenantId" = ${scope.tenantId}
            AND o."tenantId" = ${scope.tenantId}
            AND (${scope.branchId ?? null}::text IS NULL OR b.id = ${scope.branchId ?? null})
            AND c.type = 'DELIVERY' AND o.type = 'DELIVERY'
            AND o.status = 'SERVED' AND o."servedById" = ${courierId} AND e.status = 'ACTIVE'
          FOR UPDATE OF o
        `;
        if (!matching.length)
          throw new NotFoundException("Active assigned delivery not found");
        return operation(tx, courierId);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Prisma errors may include mutation arguments in stack traces. Never
      // forward one to the global logger from a coordinate-writing endpoint.
      throw new ServiceUnavailableException(
        "Location sharing temporarily unavailable",
      );
    }
  }
}
