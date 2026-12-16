import { Injectable } from "@nestjs/common";
import { EventEmitter } from "node:events";
import type { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class StaffSessionEvents extends EventEmitter {}

export function activeStaffSessionWhere(
  sessionId: string,
  userId: string,
  membershipId?: string,
) {
  return {
    id: sessionId,
    userId,
    membershipId: membershipId ?? null,
    revokedAt: null,
    expiresAt: { gt: new Date() },
    refreshTokenHash: { startsWith: "v2:" },
  };
}

export async function hasActiveStaffSession(
  prisma: PrismaService,
  sessionId: unknown,
  userId: string,
  membershipId?: string,
): Promise<boolean> {
  if (typeof sessionId !== "string" || sessionId.length === 0) return false;
  return Boolean(await prisma.session.findFirst({
    where: activeStaffSessionWhere(sessionId, userId, membershipId),
    select: { id: true },
  }));
}
