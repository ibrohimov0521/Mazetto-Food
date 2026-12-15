import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { hasPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveBranchScope } from "../../common/auth/access-scope";
import { resolveRestaurantTenantId, resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { writeAuditLog } from "../audit/audit-write";
import { PrismaService } from "../../prisma/prisma.service";

export const CAMPAIGN_FILE_MAX = 5 * 1024 * 1024;
export const CAMPAIGN_VIDEO_MAX = 8 * 1024 * 1024;
export const CAMPAIGN_MAX_RECIPIENTS = 25_000;
export const CAMPAIGN_FILE_TYPES = /^(application\/pdf|image\/(jpeg|png|webp)|video\/mp4)$/;
const fileSuffix: Record<string, string> = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "video/mp4": ".mp4" };
const audienceFilters = {
  q: z.string().trim().max(96).default(""),
  profile: z.enum(["all", "linked", "unlinked"]).default("all"),
};
// The tracking migration backfilled linked users with tg_ plus an MD5 hash.
const recipientId = z.string().regex(/^(?:[a-z0-9]{8,45}|tg_[a-f0-9]{32})$/i);
const selectionSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("ALL") }),
  z.strictObject({ mode: z.literal("FILTERED"), ...audienceFilters }),
  z.strictObject({
    mode: z.literal("SELECTED"),
    ids: z.array(recipientId).min(1).max(CAMPAIGN_MAX_RECIPIENTS),
  }),
]);
export type CampaignSelection = z.infer<typeof selectionSchema>;
const listSchema = z.object({
  ...audienceFilters,
  scope: z.enum(["registered", "eligible"]).default("eligible"),
  consent: z.enum(["ALL", "YES", "NO"]).default("ALL"),
  sort: z.enum(["recent", "older", "name"]).default("recent"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const queueControlSchema = z.strictObject({ paused: z.boolean() });
const campaignIdSchema = z.uuid();
const requestSchema = z.strictObject({
  requestId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  selection: z.string().max(1_250_000),
  body: z.string().max(4096).default(""),
});
const privateRegistration = Prisma.sql`b."telegramUserId" = b."chatId"
  AND b."chatId" ~ '^[1-9][0-9]{0,19}$'`;
const eligibility = Prisma.sql`b."marketingOptIn" = TRUE AND b."isBlocked" IS NOT TRUE
  AND ${privateRegistration}`;
const customerJoin = Prisma.sql`LEFT JOIN "customers" c
  ON c."tenantId" = b."tenantId" AND c."telegramUserId" = b."telegramUserId"`;
const recipientName = Prisma.sql`coalesce(c."name", b."displayName")`;
type AudienceRow = {
  id: string; name: string | null; linked: boolean; lastSeenAt: Date;
  username: string | null; phone: string | null; eligible: boolean;
  ineligibilityReason: "BOT_BLOCKED" | "MARKETING_DISABLED" | null;
};

function filterAudience(q: string, profile: z.infer<typeof audienceFilters.profile>, canReadPhone: boolean) {
  const phone = canReadPhone ? Prisma.sql`OR strpos(coalesce(c."phone", ''), ${q}) > 0` : Prisma.empty;
  return Prisma.sql`AND (${profile} = 'all' OR (c."id" IS NOT NULL) = (${profile} = 'linked'))
    AND (${q} = ''
      OR strpos(lower(coalesce(${recipientName},'')), lower(${q})) > 0
      OR strpos(lower(coalesce(b."username",'')), lower(${q.replace(/^@(?=.)/, "")})) > 0
      OR strpos(lower(b."id"), lower(${q})) > 0 ${phone})`;
}
type Db = Prisma.TransactionClient;

function checked<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException("Yuborish ma’lumotlarini tekshiring.");
  return result.data;
}
function sha(body: string | Buffer) {
  return createHash("sha256").update(body).digest("hex");
}
export function campaignContent(text: string, file?: Express.Multer.File) {
  const body = text.trim();
  const max = file ? 1024 : 4096;
  if ((!body && !file) || body.length > max) throw new BadRequestException("Xabar matni bo‘sh yoki juda uzun.");
  if (!file) return { body, attachment: null, mimeType: null, fileName: null };
  const suffix = fileSuffix[file.mimetype];
  const maxBytes = file.mimetype === "video/mp4" ? CAMPAIGN_VIDEO_MAX : CAMPAIGN_FILE_MAX;
  if (!suffix || file.buffer.length < 1 || file.buffer.length > maxBytes) {
    throw new BadRequestException("5 MB gacha PDF, JPG, PNG, WebP yoki 8 MB gacha MP4 yuklang.");
  }
  const base = file.originalname.split(/[\\/]/).at(-1)?.replace(/\.[^.]*$/, "") ?? "";
  const safe = base.replace(/[^\p{L}\p{N}. _-]+/gu, "_").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80);
  return { body, attachment: file.buffer, mimeType: file.mimetype, fileName: (safe || "mazetto") + suffix };
}
async function prepareCampaignAttachment(content: ReturnType<typeof campaignContent>) {
  if (!content.attachment || !content.mimeType.startsWith("image/")) return content;

  // Telegram limits the height of tall chat previews. Keep the whole photo inside a square.
  const background = "#102126";
  try {
    const attachment = await sharp(content.attachment, { limitInputPixels: 32_000_000 })
      .autoOrient()
      .flatten({ background })
      .resize(1032, 1032, { fit: "contain", background })
      .extend({ top: 24, right: 24, bottom: 24, left: 24, background })
      .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
      .toBuffer();
    return { ...content, attachment, mimeType: "image/jpeg", fileName: content.fileName.replace(/\.[^.]+$/, ".jpg") };
  } catch {
    throw new BadRequestException("Rasmni tayyorlab bo‘lmadi. JPG, PNG yoki WebP rasmni qayta yuboring.");
  }
}
export function audienceDigest(tenantId: string, selection: CampaignSelection, ids: string[]) {
  const filter = selection.mode === "FILTERED" ? [selection.q, selection.profile] : null;
  return sha(JSON.stringify([tenantId, selection.mode, [...ids].sort(), ...(filter ? [filter] : [])]));
}

@Injectable()
export class TelegramCampaignService {
  constructor(private readonly prisma: PrismaService) {}

  private async tenant(user: AuthenticatedUser) {
    if (resolveBranchScope(user)) throw new ForbiddenException("Bu bo‘lim faqat umumiy boshqaruv uchun.");
    const tenant = await resolveRestaurantTenantId(this.prisma, user);
    if (tenant !== await resolveSoleActiveTenantId(this.prisma)) throw new ForbiddenException();
    return tenant;
  }

  async list(user: AuthenticatedUser, raw: unknown, size = 40) {
    const tenantId = await this.tenant(user);
    const { q, profile, sort, page, scope, consent } = checked(listSchema, raw);
    const canReadPhone = typeof raw === "object" && raw !== null && "scope" in raw &&
      hasPermission(user, PERMISSIONS.CUSTOMER_VIEW);
    const phone = canReadPhone ? Prisma.sql`c."phone"` : Prisma.sql`NULL::text`;
    const order = sort === "name" ? Prisma.sql`${recipientName} ASC NULLS LAST, b."id" ASC`
      : sort === "older" ? Prisma.sql`b."lastSeenAt" ASC, b."id" ASC`
        : Prisma.sql`b."lastSeenAt" DESC, b."id" ASC`;
    const base = Prisma.sql`FROM "telegram_bot_users" b ${customerJoin}
      WHERE b."tenantId" = ${tenantId} AND ${privateRegistration}
        AND (${scope} <> 'eligible' OR (${eligibility}))
        AND (${consent} = 'ALL' OR b."marketingOptIn" = (${consent} = 'YES'))
        ${filterAudience(q, profile, canReadPhone)}`;
    const [rows, totals, all] = await Promise.all([
      this.prisma.$queryRaw<AudienceRow[]>`
        SELECT b."id", ${recipientName} AS "name", c."id" IS NOT NULL AS "linked",
          b."lastSeenAt", b."username", ${phone} AS "phone", (${eligibility}) AS "eligible",
          CASE
            WHEN b."isBlocked" IS TRUE THEN 'BOT_BLOCKED'
            WHEN b."marketingOptIn" IS NOT TRUE THEN 'MARKETING_DISABLED'
            ELSE NULL
          END AS "ineligibilityReason"
        ${base} ORDER BY ${order} LIMIT ${size} OFFSET ${(page - 1) * size}`,
      this.prisma.$queryRaw<[{ count: number; eligibleCount: number }]>`
        SELECT count(*)::int AS "count", (count(*) FILTER (WHERE ${eligibility}))::int AS "eligibleCount" ${base}`,
      this.prisma.$queryRaw<[{ count: number }]>`SELECT count(*)::int AS count FROM "telegram_bot_users" b
        WHERE b."tenantId" = ${tenantId} AND ${eligibility}`,
    ]);
    return { rows, total: totals[0].count, eligibleCount: totals[0].eligibleCount, eligibleTotal: all[0].count, size, page };
  }

  private async snapshot(db: Db, tenantId: string, selection: CampaignSelection, canReadPhone: boolean) {
    const only = selection.mode === "SELECTED"
      ? Prisma.sql`AND b."id" IN (${Prisma.join([...new Set(selection.ids)])})`
      : selection.mode === "FILTERED"
        ? filterAudience(selection.q, selection.profile, canReadPhone)
        : Prisma.empty;
    const join = selection.mode === "FILTERED" ? customerJoin : Prisma.empty;
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT b."id" FROM "telegram_bot_users" b ${join} WHERE b."tenantId" = ${tenantId} AND ${eligibility}
      ${only} ORDER BY b."id" LIMIT ${CAMPAIGN_MAX_RECIPIENTS + 1}`;
    if (rows.length > CAMPAIGN_MAX_RECIPIENTS) throw new BadRequestException("Bir xabar uchun 25 000 tagacha obunachi tanlang.");
    if (!rows.length || (selection.mode === "SELECTED" && rows.length !== new Set(selection.ids).size)) {
      throw new ConflictException("Qabul qiluvchilar o‘zgargan. Ro‘yxatni yangilab, qayta tanlang.");
    }
    const ids = rows.map(row => row.id);
    return { ids, count: ids.length, digest: audienceDigest(tenantId, selection, ids) };
  }

  async preview(user: AuthenticatedUser, raw: unknown) {
    const tenantId = await this.tenant(user);
    const { count, digest } = await this.snapshot(this.prisma, tenantId, checked(selectionSchema, raw), hasPermission(user, PERMISSIONS.CUSTOMER_VIEW));
    return { count, digest };
  }

  async create(user: AuthenticatedUser, raw: unknown, file?: Express.Multer.File) {
    const tenantId = await this.tenant(user);
    if (!process.env.TELEGRAM_BOT_TOKEN) throw new ServiceUnavailableException("Mijoz boti sozlanmagan.");
    const input = checked(requestSchema, raw);
    let selection: CampaignSelection;
    try {
      selection = checked(selectionSchema, JSON.parse(input.selection));
    } catch {
      throw new BadRequestException("Qabul qiluvchilarni tekshiring.");
    }
    const original = campaignContent(input.body, file);
    const fingerprint = sha(JSON.stringify([
      user.id, input.digest, original.body, original.fileName, original.mimeType,
      original.attachment ? sha(original.attachment) : null,
    ]));
    const existing = () => this.prisma.$queryRaw<{ id: string; fingerprint: string }[]>`
      SELECT "id", "fingerprint" FROM "telegram_campaigns" WHERE "tenantId" = ${tenantId} AND "requestId" = ${input.requestId}`;
    function same(row: { id: string; fingerprint: string }) {
      if (row.fingerprint !== fingerprint) throw new ConflictException("Xabar o‘zgargan. Qayta ko‘rib chiqing.");
      return { id: row.id };
    }
    const [prior] = await existing();
    if (prior) return same(prior);
    const content = await prepareCampaignAttachment(original);
    const result = await this.prisma.$transaction(async tx => {
      const audience = await this.snapshot(tx, tenantId, selection, hasPermission(user, PERMISSIONS.CUSTOMER_VIEW));
      if (audience.digest !== input.digest) throw new ConflictException("Ro‘yxat o‘zgargan. Qayta ko‘rib chiqing.");
      const id = randomUUID();
      const inserted = await tx.$executeRaw`INSERT INTO "telegram_campaigns"
        ("id","tenantId","createdById","requestId","fingerprint","body","attachment","fileName","mimeType")
        VALUES (${id},${tenantId},${user.id},${input.requestId},${fingerprint},${content.body},${content.attachment},${content.fileName},${content.mimeType})
        ON CONFLICT ("tenantId","requestId") DO NOTHING`;
      if (!inserted) return null;
      await tx.$executeRaw`INSERT INTO "telegram_campaign_deliveries" ("campaignId","botUserId")
        SELECT ${id}, item.id FROM unnest(ARRAY[${Prisma.join(audience.ids)}]::text[]) AS item(id)`;
      return { id };
    });
    if (result) return result;
    const [race] = await existing();
    if (race) return same(race);
    throw new ConflictException("Xabar saqlanmadi. Qayta urinib ko‘ring.");
  }

  async queueStatus(user: AuthenticatedUser) {
    const tenantId = await this.tenant(user);
    const [control, counts] = await Promise.all([
      this.prisma.telegramCampaignQueueControl.findUnique({
        where: { tenantId },
        select: { isPaused: true, notBefore: true, updatedAt: true },
      }),
      this.prisma.$queryRaw<[{
        pending: number;
        processing: number;
        sent: number;
        failed: number;
        skipped: number;
        cancelled: number;
        uncertain: number;
      }]>`
        SELECT
          count(*) FILTER (WHERE d."state"='PENDING')::int AS "pending",
          count(*) FILTER (WHERE d."state"='PROCESSING')::int AS "processing",
          count(*) FILTER (WHERE d."state"='SENT')::int AS "sent",
          count(*) FILTER (WHERE d."state"='FAILED')::int AS "failed",
          count(*) FILTER (WHERE d."state"='SKIPPED')::int AS "skipped",
          count(*) FILTER (WHERE d."state"='CANCELLED')::int AS "cancelled",
          count(*) FILTER (WHERE d."state"='UNCERTAIN')::int AS "uncertain"
        FROM "telegram_campaign_deliveries" d
        JOIN "telegram_campaigns" p ON p."id"=d."campaignId"
        WHERE p."tenantId"=${tenantId}`,
    ]);
    return {
      paused: control?.isPaused ?? false,
      cooldownUntil: control?.notBefore?.toISOString() ?? null,
      updatedAt: control?.updatedAt.toISOString() ?? null,
      ...counts[0],
    };
  }

  async setQueuePaused(user: AuthenticatedUser, raw: unknown) {
    const tenantId = await this.tenant(user);
    const { paused } = checked(queueControlSchema, raw);
    return this.prisma.$transaction(async tx => {
      const current = await tx.telegramCampaignQueueControl.findUnique({
        where: { tenantId },
        select: { isPaused: true },
      });
      if ((current?.isPaused ?? false) === paused) return { paused, changed: false };
      const now = new Date();
      const control = await tx.telegramCampaignQueueControl.upsert({
        where: { tenantId },
        create: {
          tenantId,
          isPaused: paused,
          pausedAt: paused ? now : null,
          pausedById: paused ? user.id : null,
        },
        update: {
          isPaused: paused,
          pausedAt: paused ? now : null,
          pausedById: paused ? user.id : null,
        },
        select: { isPaused: true, updatedAt: true },
      });
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: paused ? "TELEGRAM_CAMPAIGN_QUEUE_PAUSED" : "TELEGRAM_CAMPAIGN_QUEUE_RESUMED",
        entity: "TelegramCampaignQueue",
        entityId: tenantId,
        metadata: { previousPaused: current?.isPaused ?? false, paused },
      });
      return { paused: control.isPaused, changed: true, updatedAt: control.updatedAt.toISOString() };
    });
  }

  async cancel(user: AuthenticatedUser, rawId: unknown) {
    const tenantId = await this.tenant(user);
    const campaignId = checked(campaignIdSchema, rawId);
    return this.prisma.$transaction(async tx => {
      const campaign = await tx.telegramCampaign.findFirst({
        where: { id: campaignId, tenantId },
        select: { id: true, cancelledAt: true },
      });
      if (!campaign) throw new NotFoundException("Reklama kampaniyasi topilmadi.");
      if (campaign.cancelledAt) return { cancelled: true, alreadyCancelled: true, pendingCancelled: 0, inFlight: 0 };
      const [counts] = await tx.$queryRaw<[{ pending: number; inFlight: number }]>`
        SELECT
          count(*) FILTER (WHERE "state"='PENDING')::int AS "pending",
          count(*) FILTER (WHERE "state"='PROCESSING')::int AS "inFlight"
        FROM "telegram_campaign_deliveries" WHERE "campaignId"=${campaignId}`;
      if (counts.pending === 0 && counts.inFlight === 0) {
        throw new ConflictException("Bu kampaniyada bekor qilinadigan xabar qolmagan.");
      }
      const updated = await tx.telegramCampaign.updateMany({
        where: { id: campaignId, tenantId, cancelledAt: null },
        data: { cancelledAt: new Date() },
      });
      if (!updated.count) return { cancelled: true, alreadyCancelled: true, pendingCancelled: 0, inFlight: 0 };
      const cancelled = await tx.$executeRaw`
        UPDATE "telegram_campaign_deliveries" SET "state"='CANCELLED',"leaseUntil"=NULL
        WHERE "campaignId"=${campaignId} AND "state"='PENDING'`;
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "TELEGRAM_CAMPAIGN_CANCELLED",
        entity: "TelegramCampaign",
        entityId: campaignId,
        metadata: { pendingCancelled: cancelled, inFlight: counts.inFlight },
      });
      return { cancelled: true, alreadyCancelled: false, pendingCancelled: cancelled, inFlight: counts.inFlight };
    });
  }

  async history(user: AuthenticatedUser) {
    const tenantId = await this.tenant(user);
    return this.prisma.$queryRaw`
      WITH recent AS (
        SELECT "id","createdAt","body","fileName","cancelledAt" FROM "telegram_campaigns"
        WHERE "tenantId" = ${tenantId} ORDER BY "createdAt" DESC, "id" DESC LIMIT 20
      )
      SELECT p."id",p."createdAt",left(p."body",100) AS "summary",p."fileName",p."cancelledAt",
        count(d."botUserId")::int AS "total",
        (count(*) FILTER (WHERE d."state" = 'SENT'))::int AS "sent",
        (count(*) FILTER (WHERE d."state" = 'PENDING'))::int AS "pending",
        (count(*) FILTER (WHERE d."state" = 'PROCESSING'))::int AS "processing",
        (count(*) FILTER (WHERE d."state" = 'FAILED'))::int AS "failed",
        (count(*) FILTER (WHERE d."state" = 'SKIPPED'))::int AS "skipped",
        (count(*) FILTER (WHERE d."state" = 'CANCELLED'))::int AS "cancelled",
        (count(*) FILTER (WHERE d."state" = 'UNCERTAIN'))::int AS "uncertain"
      FROM recent p LEFT JOIN "telegram_campaign_deliveries" d ON d."campaignId" = p."id"
      GROUP BY p."id",p."createdAt",p."body",p."fileName",p."cancelledAt"
      ORDER BY p."createdAt" DESC, p."id" DESC`;
  }

}
