import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { compare } from "bcryptjs";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { activeStaffSessionWhere, StaffSessionEvents } from "../../common/auth/staff-session";
import { PrismaService } from "../../prisma/prisma.service";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import {
  hasOnlyPlatformRoles,
  hasRestaurantGlobalScope,
} from "../../common/auth/access-scope";
import { TenantRequestContextService } from "../../common/tenant/tenant-request-context.service";
import { TenantMembershipAuthService } from "./tenant-membership-auth.service";
import {
  getJwtAccessExpiresIn,
  getJwtAccessSecret,
  getJwtRefreshExpiresIn,
  getJwtRefreshSecret,
} from "../../config/auth.config";
import { normalizeCustomerPhone } from "../customers/customer-phone";
import type {
  AuthResponse,
  AuthTokens,
  RefreshTokenPayload,
} from "./auth.types";
import type { LoginDto } from "./dto/login.dto";
import { LoginThrottleService } from "./login-throttle.service";

type UserWithAuthRelations = {
  id: string;
  email: string | null;
  phone: string | null;
  credentialVersion: number;
  employee: {
    id: string;
    branchId: string;
    branch: { tenantId: string };
  } | null;
  roles: {
    role: {
      code: string;
      isBranchScoped: boolean;
      permissions: { permission: { code: string } }[];
    };
  }[];
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly loginThrottle: LoginThrottleService,
    private readonly tenantMembershipAuth: TenantMembershipAuthService,
    private readonly tenantRequestContext: TenantRequestContextService,
    @Optional() private readonly sessionEvents?: StaffSessionEvents,
  ) {}

  async login(
    dto: LoginDto,
    clientAddress = "unknown",
    rawHost?: string,
    forwardedHost?: string,
    userAgent?: string,
  ): Promise<AuthResponse> {
    const tenantContext = await this.tenantRequestContext.resolve(
      rawHost,
      forwardedHost,
    );
    if (tenantContext.kind === "BLOCKED") {
      throw new ForbiddenException(
        "Bu domen faol va tasdiqlangan restoranga tegishli emas.",
      );
    }
    const identifier = this.normalizeIdentifier(dto.identifier);
    const throttleTenantId =
      tenantContext.kind === "TRUSTED" ? tenantContext.tenantId : undefined;

    await this.loginThrottle.assertAllowed(
      identifier,
      clientAddress,
      throttleTenantId,
    );

    const userRecord = await this.prisma.user.findFirst({
      where: {
        isActive: true,
        OR: [{ email: identifier }, { phone: identifier }],
      },
      include: this.userAuthInclude(),
    });

    if (!userRecord?.passwordHash) {
      await this.loginThrottle.registerFailure(
        identifier,
        clientAddress,
        throttleTenantId,
      );
      throw new UnauthorizedException("Invalid credentials");
    }

    const passwordMatches = await compare(
      dto.password,
      userRecord.passwordHash,
    );

    if (!passwordMatches) {
      await this.loginThrottle.registerFailure(
        identifier,
        clientAddress,
        throttleTenantId,
      );
      throw new UnauthorizedException("Invalid credentials");
    }

    const user =
      tenantContext.kind === "TRUSTED"
        ? await this.tenantMembershipAuth.resolve(
            userRecord.id,
            tenantContext.tenantId,
          )
        : this.toAuthenticatedUser(userRecord);
    if (!user) {
      await this.loginThrottle.registerFailure(
        identifier,
        clientAddress,
        throttleTenantId,
      );
      throw new UnauthorizedException("Invalid credentials");
    }

    if (
      tenantContext.kind === "UNREGISTERED" &&
      !hasOnlyPlatformRoles(user.roles)
    ) {
      throw new ForbiddenException(
        "Restoran xodimlari faqat tasdiqlangan restoran domenidan kirishi mumkin.",
      );
    }
    await this.loginThrottle.clear(identifier, clientAddress);

    const sessionId = randomUUID();
    const { tokens, refreshTokenHash } = await this.signSessionTokens(user, sessionId);
    const revokedSessionId = await this.prisma.$transaction(async (tx) => {
      // Updating this one user row serializes successful logins across replicas.
      const locked = await tx.user.updateMany({
        where: { id: userRecord.id, isActive: true, credentialVersion: userRecord.credentialVersion },
        data: { lastLoginAt: new Date() },
      });
      if (locked.count !== 1) throw new UnauthorizedException("Credentials changed; sign in again");
      const active = await tx.session.findFirst({
        where: {
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          refreshTokenHash: { startsWith: "v2:" },
        },
        select: { id: true, deviceLabel: true, createdAt: true },
      });
      if (active) {
        const scope = [user.id, user.tenantId ?? null, user.membershipId ?? null, userRecord.credentialVersion, active.id];
        const offered = dto.sessionTakeoverToken?.split(".");
        const expiry = Number(offered?.[0]);
        const now = Math.floor(Date.now() / 1000);
        const expected = takeoverSignature(scope, expiry);
        const supplied = offered?.[1] ?? "";
        if (!Number.isSafeInteger(expiry) || expiry <= now || expiry > now + 300 ||
            !/^[a-f0-9]{64}$/.test(supplied) ||
            !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
          const expires = now + 300;
          throw new ConflictException({
            error: "STAFF_SESSION_ALREADY_ACTIVE",
            message: "Bu hisob boshqa qurilmada ochiq. Yangi qurilmadan kirishni tasdiqlang yoki avval eski qurilmadan chiqing.",
            details: {
              sessionTakeoverToken: expires + "." + takeoverSignature(scope, expires),
              deviceLabel: active.deviceLabel,
              signedInAt: active.createdAt.toISOString(),
            },
          });
        }
        await tx.session.update({
          where: { id: active.id },
          data: { revokedAt: new Date() },
        });
      }
      await tx.session.create({
        data: {
          id: sessionId,
          userId: user.id,
          membershipId: user.membershipId ?? null,
          deviceLabel: classifyStaffDevice(userAgent),
          refreshTokenHash,
          expiresAt: this.getRefreshExpiresAt(),
        },
      });
      return active?.id;
    });
    if (revokedSessionId) this.sessionEvents?.emit("revokedSession", revokedSessionId);
    return { user, tokens };
  }

  async refresh(
    refreshToken: string,
    rawHost?: string,
    forwardedHost?: string,
  ): Promise<AuthResponse> {
    const tenantContext = await this.tenantRequestContext.resolve(
      rawHost,
      forwardedHost,
    );
    if (tenantContext.kind === "BLOCKED") {
      throw new ForbiddenException(
        "Bu domen faol va tasdiqlangan restoranga tegishli emas.",
      );
    }
    const payload = await this.verifyRefreshToken(refreshToken);
    const session = await this.prisma.session.findFirst({
      where: activeStaffSessionWhere(payload.sessionId, payload.id, payload.membershipId),
    });

    if (!session) {
      throw new UnauthorizedException("Invalid or expired refresh token");
    }

    const hasTenantBinding = Boolean(payload.tenantId && payload.membershipId);
    if (Boolean(payload.tenantId) !== Boolean(payload.membershipId)) {
      throw new UnauthorizedException("Invalid tenant-bound refresh token");
    }
    if (hasTenantBinding) {
      if (
        tenantContext.kind !== "TRUSTED" ||
        tenantContext.tenantId !== payload.tenantId ||
        session.membershipId !== payload.membershipId
      ) {
        throw new ForbiddenException(
          "Refresh token boshqa restoran yoki domen uchun berilgan.",
        );
      }
    } else if (tenantContext.kind === "TRUSTED" || session.membershipId) {
      throw new ForbiddenException(
        "Bu domen uchun qayta kirish talab qilinadi.",
      );
    }

    const presented = Buffer.from(this.digestToken(refreshToken));
    const expected = Buffer.from(session.refreshTokenHash);
    if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) {
      // A stale refresh from another tab must not revoke a fresh rotation.
      throw new UnauthorizedException("Invalid refresh token");
    }

    const userRecord = await this.prisma.user.findUnique({
      where: { id: payload.id },
      include: this.userAuthInclude(),
    });

    if (!userRecord?.isActive) {
      throw new UnauthorizedException("User is not active");
    }

    const user = hasTenantBinding
      ? await this.tenantMembershipAuth.resolve(
          userRecord.id,
          payload.tenantId!,
          payload.membershipId!,
        )
      : this.toAuthenticatedUser(userRecord);
    if (!user)
      throw new UnauthorizedException("Tenant membership is no longer active");
    if (
      tenantContext.kind === "UNREGISTERED" &&
      !hasOnlyPlatformRoles(user.roles)
    ) {
      throw new ForbiddenException(
        "Restoran xodimlari faqat tasdiqlangan restoran domenidan kirishi mumkin.",
      );
    }

    if ((payload.credentialVersion ?? 0) !== (user.credentialVersion ?? 0)) {
      throw new UnauthorizedException("Credentials changed; sign in again");
    }
    const signed = await this.signSessionTokens(user, session.id);
    const updated = await this.prisma.session.updateMany({
      where: {
        ...activeStaffSessionWhere(session.id, user.id, user.membershipId),
        refreshTokenHash: session.refreshTokenHash,
      },
      data: { refreshTokenHash: signed.refreshTokenHash, expiresAt: this.getRefreshExpiresAt() },
    });
    if (updated.count !== 1) throw new UnauthorizedException("Session is no longer active");
    return { user, tokens: signed.tokens };
  }

  async logout(refreshToken: string): Promise<{ revoked: boolean }> {
    let payload: RefreshTokenPayload;

    try {
      payload = await this.verifyRefreshToken(refreshToken);
    } catch {
      return { revoked: false };
    }

    const result = await this.prisma.session.updateMany({
      where: {
        id: payload.sessionId,
        userId: payload.id,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (result.count) this.sessionEvents?.emit("revokedSession", payload.sessionId);
    return { revoked: result.count > 0 };
  }

  private digestToken(token: string): string {
    return "v2:" + createHash("sha256").update(token).digest("hex");
  }

  private async signSessionTokens(user: AuthenticatedUser, sessionId: string) {
    const accessPayload = { ...user, sessionId };
    const refreshPayload: RefreshTokenPayload = {
      ...accessPayload,
      tokenUse: "refresh",
    };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: getJwtAccessSecret(),
        expiresIn: getJwtAccessExpiresIn(),
        jwtid: randomUUID(),
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: getJwtRefreshSecret(),
        expiresIn: getJwtRefreshExpiresIn(),
        jwtid: randomUUID(),
      }),
    ]);
    const tokens: AuthTokens = { accessToken, refreshToken, tokenType: "Bearer" };
    return { tokens, refreshTokenHash: this.digestToken(refreshToken) };
  }

  private async verifyRefreshToken(
    refreshToken: string,
  ): Promise<RefreshTokenPayload> {
    try {
      const payload = await this.jwtService.verifyAsync<RefreshTokenPayload>(
        refreshToken,
        {
          secret: getJwtRefreshSecret(),
        },
      );

      if (payload.tokenUse !== "refresh" || !payload.sessionId || !payload.id) {
        throw new UnauthorizedException("Invalid refresh token");
      }

      return payload;
    } catch {
      throw new UnauthorizedException("Invalid or expired refresh token");
    }
  }

  private toAuthenticatedUser(user: UserWithAuthRelations): AuthenticatedUser {
    return {
      id: user.id,
      ...(user.email ? { email: user.email } : {}),
      ...(user.phone ? { phone: user.phone } : {}),
      credentialVersion: user.credentialVersion,
      ...(user.employee
        ? { employeeId: user.employee.id, branchId: user.employee.branchId }
        : {}),
      isGlobalScope: hasRestaurantGlobalScope(
        user.roles.map(({ role }) => role),
      ),
      roles: user.roles.map((userRole) => userRole.role.code),
      permissions: user.roles.flatMap((userRole) =>
        userRole.role.permissions.map(
          (rolePermission) => rolePermission.permission.code,
        ),
      ),
    };
  }

  private userAuthInclude() {
    return {
      employee: {
        select: {
          id: true,
          branchId: true,
          branch: { select: { tenantId: true } },
        },
      },
      roles: {
        where: {
          role: {
            isActive: true,
          },
        },
        include: {
          role: {
            include: {
              permissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
        },
      },
    } as const;
  }

  private normalizeIdentifier(value: string): string {
    const trimmed = value.trim();

    if (trimmed.includes("@")) {
      return trimmed.toLowerCase();
    }

    try {
      return normalizeCustomerPhone(trimmed);
    } catch {
      return trimmed;
    }
  }

  private getRefreshExpiresAt(): Date {
    return new Date(Date.now() + getJwtRefreshExpiresIn() * 1000);
  }
}


function takeoverSignature(scope: (string | number | null)[], expiry: number): string {
  return createHmac("sha256", getJwtRefreshSecret())
    .update(JSON.stringify(["mazetto.staff.session-takeover.v1", scope, expiry]))
    .digest("hex");
}

function classifyStaffDevice(agent = ""): string {
  if (agent.includes("MAZETTO-Desktop/")) return "Mazetto Desktop (Windows)";
  if (agent.includes("MazettoStaffAndroid/")) return "Mazetto Staff (Android)";
  if (/Android/i.test(agent)) return "Android brauzeri";
  if (/iPhone|iPad/i.test(agent)) return "iPhone/iPad brauzeri";
  if (/Windows/i.test(agent)) return "Windows brauzeri";
  if (/Macintosh/i.test(agent)) return "Mac brauzeri";
  if (/Linux/i.test(agent)) return "Linux brauzeri";
  return "Boshqa qurilma";
}
