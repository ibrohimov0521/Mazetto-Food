import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { resolveBranchScope } from "../../common/auth/access-scope";
import { resolveRestaurantTenantId, resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";

export const CAMPAIGN_FILE_MAX = 5 * 1024 * 1024;
export const CAMPAIGN_MAX_RECIPIENTS = 25_000;
export const CAMPAIGN_FILE_TYPES = /^(application\/pdf|image\/(jpeg|png|webp))$/;
export const UNSUBSCRIBE_LINE = "\n\nReklamani to‘xtatish: /reklama_off";
const fileSuffix: Record<string, string> = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const selectionSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("ALL") }),
  z.strictObject({ mode: z.literal("SELECTED"), ids: z.array(z.string().regex(/^[a-z0-9]{8,45}$/i)).min(1).max(CAMPAIGN_MAX_RECIPIENTS) }),
]);
type Selection = z.infer<typeof selectionSchema>;
const listSchema = z.object({
  q: z.string().trim().max(96).default(""),
  profile: z.enum(["all", "linked", "unlinked"]).default("all"),
  sort: z.enum(["recent", "older", "name"]).default("recent"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const requestSchema = z.strictObject({
  requestId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  selection: z.string().max(1_250_000),
  body: z.string().max(4096).default(""),
});
const eligibility = Prisma.sql`b."marketingOptIn" = TRUE AND b."isBlocked" IS NOT TRUE
  AND b."telegramUserId" = b."chatId" AND b."chatId" ~ '^[1-9][0-9]{0,19}$'`;
type AudienceRow = { id: string; name: string | null; linked: boolean; lastSeenAt: Date };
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
  const max = (file ? 1024 : 4096) - UNSUBSCRIBE_LINE.length;
  if ((!body && !file) || body.length > max) throw new BadRequestException("Xabar matni bo‘sh yoki juda uzun.");
  if (!file) return { body, attachment: null, mimeType: null, fileName: null };
  const suffix = fileSuffix[file.mimetype];
  if (!suffix || file.buffer.length < 1 || file.buffer.length > CAMPAIGN_FILE_MAX) {
    throw new BadRequestException("5 MB gacha PDF, JPG, PNG yoki WebP fayl yuklang.");
  }
  const base = file.originalname.split(/[\\/]/).at(-1)?.replace(/\.[^.]*$/, "") ?? "";
  const safe = base.replace(/[^\p{L}\p{N}. _-]+/gu, "_").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80);
  return { body, attachment: file.buffer, mimeType: file.mimetype, fileName: (safe || "mazetto") + suffix };
}
export function audienceDigest(tenantId: string, selection: Selection, ids: string[]) {
  return sha(JSON.stringify([tenantId, selection.mode, [...ids].sort()]));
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

  async list(user: AuthenticatedUser, raw: unknown) {
    const tenantId = await this.tenant(user);
    const { q, profile, sort, page } = checked(listSchema, raw);
    const size = 40;
    const order = sort === "name" ? Prisma.sql`c."name" ASC NULLS LAST, b."id" ASC`
      : sort === "older" ? Prisma.sql`b."lastSeenAt" ASC, b."id" ASC`
        : Prisma.sql`b."lastSeenAt" DESC, b."id" ASC`;
    const base = Prisma.sql`FROM "telegram_bot_users" b
      LEFT JOIN "customers" c ON c."tenantId" = b."tenantId" AND c."telegramUserId" = b."telegramUserId"
      WHERE b."tenantId" = ${tenantId} AND ${eligibility}
        AND (${profile} = 'all' OR (c."id" IS NOT NULL) = (${profile} = 'linked'))
        AND (${q} = '' OR strpos(lower(coalesce(c."name",'')), lower(${q})) > 0 OR strpos(lower(b."id"), lower(${q})) > 0)`;
    const [rows, totals, all] = await Promise.all([
      this.prisma.$queryRaw<AudienceRow[]>`SELECT b."id", c."name", c."id" IS NOT NULL AS "linked", b."lastSeenAt"
        ${base} ORDER BY ${order} LIMIT ${size} OFFSET ${(page - 1) * size}`,
      this.prisma.$queryRaw<[{ count: number }]>`SELECT count(*)::int AS count ${base}`,
      this.prisma.$queryRaw<[{ count: number }]>`SELECT count(*)::int AS count FROM "telegram_bot_users" b
        WHERE b."tenantId" = ${tenantId} AND ${eligibility}`,
    ]);
    return { rows, total: totals[0].count, eligibleTotal: all[0].count, size, page };
  }

  private async snapshot(db: Db, tenantId: string, selection: Selection) {
    const only = selection.mode === "SELECTED"
      ? Prisma.sql`AND b."id" IN (${Prisma.join([...new Set(selection.ids)])})` : Prisma.empty;
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT b."id" FROM "telegram_bot_users" b WHERE b."tenantId" = ${tenantId} AND ${eligibility}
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
    const { count, digest } = await this.snapshot(this.prisma, tenantId, checked(selectionSchema, raw));
    return { count, digest };
  }

  async create(user: AuthenticatedUser, raw: unknown, file?: Express.Multer.File) {
    const tenantId = await this.tenant(user);
    if (!process.env.TELEGRAM_BOT_TOKEN) throw new ServiceUnavailableException("Mijoz boti sozlanmagan.");
    const input = checked(requestSchema, raw);
    let selection: Selection;
    try {
      selection = checked(selectionSchema, JSON.parse(input.selection));
    } catch {
      throw new BadRequestException("Qabul qiluvchilarni tekshiring.");
    }
    const content = campaignContent(input.body, file);
    const fingerprint = sha(JSON.stringify([
      user.id, input.digest, content.body, content.fileName, content.mimeType,
      content.attachment ? sha(content.attachment) : null,
    ]));
    const existing = () => this.prisma.$queryRaw<{ id: string; fingerprint: string }[]>`
      SELECT "id", "fingerprint" FROM "telegram_campaigns" WHERE "tenantId" = ${tenantId} AND "requestId" = ${input.requestId}`;
    function same(row: { id: string; fingerprint: string }) {
      if (row.fingerprint !== fingerprint) throw new ConflictException("Xabar o‘zgargan. Qayta ko‘rib chiqing.");
      return { id: row.id };
    }
    const [prior] = await existing();
    if (prior) return same(prior);
    const result = await this.prisma.$transaction(async tx => {
      const audience = await this.snapshot(tx, tenantId, selection);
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

  async history(user: AuthenticatedUser) {
    const tenantId = await this.tenant(user);
    return this.prisma.$queryRaw`
      WITH recent AS (
        SELECT "id","createdAt","body","fileName" FROM "telegram_campaigns"
        WHERE "tenantId" = ${tenantId} ORDER BY "createdAt" DESC, "id" DESC LIMIT 20
      )
      SELECT p."id",p."createdAt",left(p."body",100) AS "summary",p."fileName",
        count(d."botUserId")::int AS "total",
        (count(*) FILTER (WHERE d."state" = 'SENT'))::int AS "sent",
        (count(*) FILTER (WHERE d."state" IN ('PENDING','PROCESSING')))::int AS "pending",
        (count(*) FILTER (WHERE d."state" IN ('FAILED','SKIPPED')))::int AS "failed",
        (count(*) FILTER (WHERE d."state" = 'UNCERTAIN'))::int AS "uncertain"
      FROM recent p LEFT JOIN "telegram_campaign_deliveries" d ON d."campaignId" = p."id"
      GROUP BY p."id",p."createdAt",p."body",p."fileName" ORDER BY p."createdAt" DESC, p."id" DESC`;
  }

}
