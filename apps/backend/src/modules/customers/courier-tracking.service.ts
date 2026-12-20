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
import { requireEmployee } from "./customer-shared";
import type { UpdateCourierLocationDto } from "./dto/courier-tracking.dto";
import {
  customerRoadEstimate,
  discardCustomerRoadEstimate,
  readRoutePoint,
  staffRoadEstimate,
  type CustomerRoadEstimate,
  type RoutePoint,
} from "./courier-navigation";

const FRESHNESS_MS = 30_000;
const SESSION_IDLE_MS = 30 * 60_000;
const UUID =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

type TrackingView =
  | { status: "waiting"; location: null; destination?: RoutePoint }
  | { status: "stale"; location: null; destination?: RoutePoint; lastFixAt: string }
  | { status: "ended"; location: null }
  | {
      status: "active";
      destination?: RoutePoint;
      route?: CustomerRoadEstimate;
      location: {
        latitude: number;
        longitude: number;
        accuracyMeters?: number;
        updatedAt: string;
      };
    };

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
    });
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

  private static async readScoped(
    prisma: Pick<PrismaService, "customerOrder">,
    id: string,
    where: Prisma.CustomerOrderWhereInput,
    includeManeuvers = false,
  ): Promise<TrackingView> {
    const order = await prisma.customerOrder.findFirst({
      where: { id, ...where },
      select: {
        deliveryLocation: true,
        order: { select: { status: true, servedById: true } },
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
    const target = point ? { destination: point } : {};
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
    const route = point
      ? (includeManeuvers ? staffRoadEstimate : customerRoadEstimate)(
          id,
          value.courierId,
          { latitude: value.latitude, longitude: value.longitude },
          point,
        )
      : undefined;
    return {
      status: "active",
      ...target,
      ...(route ? { route } : {}),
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
