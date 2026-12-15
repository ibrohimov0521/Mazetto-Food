import {
  BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable,
  NotFoundException, UnauthorizedException,
} from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { KitchenTicketStatus, OrderSource, OrderStatus, OrderType, Prisma } from "@prisma/client";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import { resolveBranchScope } from "../../common/auth/access-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import type { TvDevicePairDto, TvDevicePatchDto } from "./tv-devices.dto";

const PAIRING_TTL_MS = 5 * 60_000;
const MAX_PENDING_CODES = 64;
const MAX_BOARD_ROWS = 48;
const defaultSettings = { telegram: false, web: true, pos: true };
const defaultOrderTypes = [OrderType.DINE_IN, OrderType.TAKEAWAY];
const settingsSelect = { telegram: true, web: true, pos: true } satisfies Prisma.TvDisplaySettingsSelect;
const deviceSelect = {
  id: true, name: true, branchId: true, branch: { select: { name: true } },
  soundEnabled: true, lastSeenAt: true,
  displaySources: true, displayTypes: true, announceTypes: true,
} satisfies Prisma.TvDeviceSelect;
type AdminDevice = Prisma.TvDeviceGetPayload<{ select: typeof deviceSelect }>;

function mapDevice({ branch, ...device }: AdminDevice) {
  return { ...device, branchName: branch.name };
}

function hash(kind: "pair" | "device" | "derive" | "scope", text: string, encoding: "hex" | "base64url" = "hex") {
  return createHash("sha256").update("mazetto-tv:v1:" + kind + ":" + text).digest(encoding);
}

// Device secret depends on the original 256-bit TV secret, not its database hash.
// Deterministic derivation lets the TV retry claim after a lost HTTP response.
function makeDeviceToken(pairingToken: string) {
  return hash("derive", pairingToken, "base64url");
}

export function tvDisplayOrderFilter(
  tenantId: string,
  branchId: string,
  settings: { displaySources: OrderSource[]; displayTypes: OrderType[] },
): Prisma.OrderWhereInput {
  return {
    tenantId, branchId, type: { in: settings.displayTypes },
    source: { in: settings.displaySources },
  };
}

function legacySources(settings: typeof defaultSettings): OrderSource[] {
  return [
    ...(settings.telegram ? [OrderSource.TELEGRAM] : []),
    ...(settings.web ? [OrderSource.WEB] : []),
    ...(settings.pos ? [OrderSource.POS] : []),
  ];
}

export function tvAnnouncementPolicy(
  device: { soundEnabled: boolean; displayTypes: OrderType[]; announceTypes: OrderType[] },
) {
  const eligible = new Set(device.announceTypes);
  return {
    // Older APKs play on any newly displayed ready row. Mute a mixed policy
    // rather than allowing an old TV to announce a forbidden order type.
    legacySoundEnabled: device.soundEnabled && device.displayTypes.length > 0 &&
      device.displayTypes.every((type) => eligible.has(type)),
    announces: (type: OrderType) => device.soundEnabled && device.displayTypes.includes(type) && eligible.has(type),
  };
}

function normalizeDeviceName(name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new BadRequestException("Televizor nomini kiriting.");
  return trimmed;
}

@Injectable()
export class TvDevicesService {
  constructor(private readonly prisma: PrismaService) {}

  private async enabled(db: Prisma.TransactionClient, tenantId: string) {
    const feature = await db.tenantFeature.findFirst({
      where: { tenantId, code: "TV_DEVICE_DISPLAY", isEnabled: true, tenant: { status: "ACTIVE", features: { some: { code: "KITCHEN_DISPLAY", isEnabled: true } } } },
      select: { id: true },
    });
    return Boolean(feature);
  }

  private async requireEnabled(db: Prisma.TransactionClient, tenantId: string) {
    if (!(await this.enabled(db, tenantId))) {
      throw new ForbiddenException("Mazetto TV ushbu restoran uchun yoqilmagan.");
    }
  }

  @Cron("0 */15 * * * *")
  async cleanExpiredPairings() {
    await this.prisma.tvPairing.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  }

  async start(tenantId: string) {
    return this.prisma.$transaction(async (db) => {
      await this.requireEnabled(db, tenantId);
      // Limit DB growth per tenant even when a shop shares its IP with other branches.
      // This row lock spans both the count and insert on every backend replica.
      await db.$queryRaw`SELECT "id" FROM "restaurant_tenants" WHERE "id" = ${tenantId} FOR UPDATE`;
      const now = new Date();
      await db.tvPairing.deleteMany({ where: { tenantId, expiresAt: { lte: now } } });
      const pending = await db.tvPairing.count({ where: { tenantId, deviceId: null } });
      if (pending >= MAX_PENDING_CODES) throw new ConflictException("Faol ulanish kodlari ko'p. Birozdan so'ng urinib ko'ring.");
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = String(randomInt(1_000_000)).padStart(6, "0");
        const existing = await db.tvPairing.findUnique({
          where: { tenantId_code: { tenantId, code } }, select: { id: true },
        });
        if (existing) continue;
        const pairingToken = randomBytes(32).toString("base64url");
        const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
        await db.tvPairing.create({
          data: {
            tenantId, code, expiresAt,
            tokenHash: hash("pair", pairingToken),
            deviceTokenHash: hash("device", makeDeviceToken(pairingToken)),
          },
          select: { id: true },
        });
        return { code, pairingToken, expiresAt };
      }
      throw new ConflictException("Ulanish kodi vaqtincha tayyor emas.");
    });
  }

  async claim(tenantId: string, pairingToken: string) {
    await this.requireEnabled(this.prisma, tenantId);
    const pairing = await this.prisma.tvPairing.findFirst({
      where: { tenantId, tokenHash: hash("pair", pairingToken), expiresAt: { gt: new Date() } },
      select: { device: { select: { tenantId: true, revokedAt: true } } },
    });
    if (!pairing || (pairing.device && (pairing.device.tenantId !== tenantId || pairing.device.revokedAt))) {
      throw new GoneException("Ulanish kodi muddati tugagan.");
    }
    if (!pairing.device) return { status: "pending" as const };
    return { status: "paired" as const, deviceToken: makeDeviceToken(pairingToken) };
  }

  private async scope(actor: AuthenticatedUser) {
    // Public enrollment is pinned to a verified domain. Do not allow legacy
    // fallback/single-tenant globally scoped authentication to enroll a device.
    if (!actor.tenantId || !actor.membershipId) throw new ForbiddenException("Restoran hisobi talab qilinadi.");
    return resolveRestaurantScope(this.prisma, actor);
  }

  async list(actor: AuthenticatedUser) {
    const { tenantId, branchId } = await this.scope(actor);
    const devices = await this.prisma.tvDevice.findMany({
      where: { tenantId, ...(branchId ? { branchId } : {}), revokedAt: null },
      select: deviceSelect,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return { devices: devices.map(mapDevice) };
  }

  private async validateBranch(db: Prisma.TransactionClient, actor: AuthenticatedUser, tenantId: string, branchId: string) {
    resolveBranchScope(actor, branchId);
    const branch = await db.branch.findFirst({ where: { id: branchId, tenantId, isActive: true }, select: { id: true } });
    if (!branch) throw new NotFoundException("Faol filial topilmadi.");
  }

  async add(actor: AuthenticatedUser, dto: TvDevicePairDto) {
    const { tenantId } = await this.scope(actor);
    const name = normalizeDeviceName(dto.name);
    return this.prisma.$transaction(async (db) => {
      await this.requireEnabled(db, tenantId);
      await this.validateBranch(db, actor, tenantId, dto.branchId);
      // Lock the code until the transaction commits; retain it until expiry to avoid recycling it early.
      const [pairing] = await db.$queryRaw<Array<{ id: string; deviceTokenHash: string }>>`
        SELECT "id", "deviceTokenHash" FROM "tv_pairings"
        WHERE "tenantId" = ${tenantId} AND "code" = ${dto.code}
          AND "deviceId" IS NULL AND "expiresAt" > statement_timestamp()
        FOR UPDATE`;
      if (!pairing) throw new BadRequestException("Kod yaroqsiz yoki muddati tugagan.");
      const legacy = dto.displaySources === undefined
        ? await db.tvDisplaySettings.findUnique({ where: { tenantId }, select: settingsSelect })
        : null;
      const device = await db.tvDevice.create({
        data: {
          tenantId, branchId: dto.branchId, name, soundEnabled: dto.soundEnabled ?? true,
          tokenHash: pairing.deviceTokenHash,
          displaySources: dto.displaySources ?? legacySources(legacy ?? defaultSettings),
          displayTypes: dto.displayTypes ?? defaultOrderTypes,
          announceTypes: dto.announceTypes ?? defaultOrderTypes,
        },
        select: deviceSelect,
      });
      await db.tvPairing.update({ where: { id: pairing.id }, data: { deviceId: device.id }, select: { id: true } });
      await db.auditLog.create({ data: {
        tenantId, userId: actor.id, entity: "TV_DEVICE", entityId: device.id,
        action: "TV_DEVICE_PAIRED", metadata: { branchId: device.branchId },
      }, select: { id: true } });
      return mapDevice(device);
    });
  }

  private async lockAdminDevice(db: Prisma.TransactionClient, tenantId: string, branchId: string | undefined, id: string) {
    const rows = await db.$queryRaw<Array<{ id: string; branchId: string }>>`
      SELECT "id", "branchId" FROM "tv_devices"
      WHERE "id" = ${id} AND "tenantId" = ${tenantId} AND "revokedAt" IS NULL
      ${branchId ? Prisma.sql`AND "branchId" = ${branchId}` : Prisma.empty} FOR UPDATE`;
    if (!rows[0]) throw new NotFoundException("Televizor topilmadi.");
    return rows[0];
  }

  async update(actor: AuthenticatedUser, id: string, dto: TvDevicePatchDto) {
    const { tenantId, branchId } = await this.scope(actor);
    return this.prisma.$transaction(async (db) => {
      const current = await this.lockAdminDevice(db, tenantId, branchId, id);
      if (dto.branchId !== undefined) await this.validateBranch(db, actor, tenantId, dto.branchId);
      const device = await db.tvDevice.update({
        where: { id },
        data: {
          ...(dto.name === undefined ? {} : { name: normalizeDeviceName(dto.name) }),
          ...(dto.branchId === undefined ? {} : { branchId: dto.branchId }),
          ...(dto.soundEnabled === undefined ? {} : { soundEnabled: dto.soundEnabled }),
          ...(dto.displaySources === undefined ? {} : { displaySources: dto.displaySources }),
          ...(dto.displayTypes === undefined ? {} : { displayTypes: dto.displayTypes }),
          ...(dto.announceTypes === undefined ? {} : { announceTypes: dto.announceTypes }),
        },
        select: deviceSelect,
      });
      await db.auditLog.create({ data: {
        tenantId, userId: actor.id, entity: "TV_DEVICE", entityId: device.id, action: "TV_DEVICE_UPDATED",
        metadata: {
          previousBranchId: current.branchId, branchId: device.branchId, soundEnabled: device.soundEnabled,
          displaySources: device.displaySources, displayTypes: device.displayTypes, announceTypes: device.announceTypes,
        },
      }, select: { id: true } });
      return mapDevice(device);
    });
  }

  async revoke(actor: AuthenticatedUser, id: string) {
    const { tenantId, branchId } = await this.scope(actor);
    return this.prisma.$transaction(async (db) => {
      const current = await this.lockAdminDevice(db, tenantId, branchId, id);
      await db.tvDevice.update({ where: { id }, data: { revokedAt: new Date() }, select: { id: true } });
      await db.auditLog.create({ data: {
        tenantId, userId: actor.id, entity: "TV_DEVICE", entityId: id,
        action: "TV_DEVICE_REVOKED", metadata: { branchId: current.branchId },
      }, select: { id: true } });
      return { revoked: true };
    });
  }

  async settings(actor: AuthenticatedUser) {
    const { tenantId } = await this.scope(actor);
    await this.requireEnabled(this.prisma, tenantId);
    return (await this.prisma.tvDisplaySettings.findUnique({ where: { tenantId }, select: settingsSelect })) ?? defaultSettings;
  }

  async board(tenantId: string, authorization?: string) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? "");
    const token = match?.[1];
    if (!token) throw new UnauthorizedException("Televizor ulanishi talab qilinadi.");
    const snapshot = await this.prisma.$transaction(async (db) => {
      const device = await db.tvDevice.findFirst({
        where: { tenantId, tokenHash: hash("device", token), revokedAt: null },
        select: {
          id: true, branchId: true, soundEnabled: true, lastSeenAt: true,
          displaySources: true, displayTypes: true, announceTypes: true,
          branch: { select: { isActive: true } },
        },
      });
      if (!device) throw new UnauthorizedException("Televizor ulanishi bekor qilingan.");
      if (!device.branch.isActive) throw new ForbiddenException("Filial vaqtincha faol emas.");
      await this.requireEnabled(db, tenantId);
      const where = tvDisplayOrderFilter(tenantId, device.branchId, device);
      const policy = tvAnnouncementPolicy(device);
      const select = { id: true, orderNumber: true, displayOrderNumber: true, type: true } satisfies Prisma.OrderSelect;
      // An online order is CONFIRMED at checkout before any cook accepts it.
      // Only a real active kitchen ticket belongs in the preparing TV lane.
      const preparingWhere = {
        ...where,
        OR: [
          { status: OrderStatus.PREPARING, kitchenTickets: { some: { status: KitchenTicketStatus.COOKING } } },
          {
            status: OrderStatus.CONFIRMED,
            AND: [
              { OR: [
                { kitchenTickets: { some: { status: KitchenTicketStatus.ACCEPTED } } },
                { source: OrderSource.POS, kitchenTickets: { some: { status: KitchenTicketStatus.NEW } } },
              ] },
            ],
          },
        ],
      } satisfies Prisma.OrderWhereInput;
      const [preparing, ready] = await Promise.all([
        db.order.findMany({
          where: preparingWhere,
          select, take: MAX_BOARD_ROWS, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        db.order.findMany({
          where: { ...where, status: OrderStatus.READY },
          select: {
            ...select,
            kitchenTickets: {
              where: { status: { not: KitchenTicketStatus.CANCELLED } },
              select: { status: true },
            },
          },
          take: MAX_BOARD_ROWS, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        }),
      ]);
      // Only a full queue needs a second bounded lookup. Keep the waiting
      // orders in FIFO order but reserve the last slot for the newest order,
      // which the TV pins. The wire payload stays within the same row cap.
      if (preparing.length === MAX_BOARD_ROWS) {
        const newest = await db.order.findMany({
          where: preparingWhere,
          select, take: 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        const latest = newest[0];
        if (latest && latest.id !== preparing[preparing.length - 1]?.id) {
          preparing[preparing.length - 1] = latest;
        }
      }
      const visibleNumber = ({ id, orderNumber, displayOrderNumber, type }: (typeof preparing)[number]) => {
        const number = displayOrderNumber || orderNumber;
        // Offline POS saves a terminal-qualified number to keep sync identity
        // unique. Send only its numeric label to the board and voice parser.
        const shortNumber = /^([1-9]\d*)-DC[A-Z0-9]{24}$/.exec(number)?.[1] ?? number;
        return {
          id, number: shortNumber,
          ...(type === OrderType.DELIVERY ? { delivery: true as const } : {}),
        };
      };
      return {
        device,
        board: {
          preparing: preparing.map(visibleNumber),
          ready: ready.map((order) => {
            // KDS hands a delivery to the courier before they depart. The order
            // stays READY in that interval, but the in-store TV must stop calling it.
            const handedToCourier = order.type === OrderType.DELIVERY &&
              order.kitchenTickets.length > 0 &&
              order.kitchenTickets.every((ticket) => ticket.status === KitchenTicketStatus.COMPLETED);
            return {
              ...visibleNumber(order),
              announce: !handedToCourier && policy.announces(order.type),
            };
          }),
          soundEnabled: policy.legacySoundEnabled,
          selectiveSound: true,
          scopeVersion: hash("scope", JSON.stringify([device.branchId, [...device.displaySources].sort(), [...device.displayTypes].sort()])),
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    // Heartbeat write is at most once per minute and does not block consistent board snapshots.
    const minuteAgo = new Date(Date.now() - 60_000);
    if (!snapshot.device.lastSeenAt || snapshot.device.lastSeenAt < minuteAgo) {
      await this.prisma.tvDevice.updateMany({
        where: { id: snapshot.device.id, tenantId, revokedAt: null, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: minuteAgo } }] },
        data: { lastSeenAt: new Date() },
      });
    }
    return snapshot.board;
  }
}
