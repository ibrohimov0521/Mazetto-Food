import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import { PrismaService } from "../../prisma/prisma.service";

type Job = { campaignId: string; botUserId: string; attempts: number };
type Recipient = { chatId: string; body: string; mimeType: string | null; fileName: string | null; attachment: Uint8Array | null; telegramFileId: string | null };
type Media = "photo" | "video" | "document";
type TelegramFile = { file_id?: string };
type TelegramResult = {
  ok?: boolean;
  error_code?: number;
  parameters?: { retry_after?: number };
  result?: { photo?: TelegramFile[]; video?: TelegramFile; document?: TelegramFile };
};
const maxJobsPerPass = 24;
const minSendIntervalMs = 100;
const beforeConnectionFailure = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]);
const mediaMethods = { photo: "sendPhoto", video: "sendVideo", document: "sendDocument" } as const;

function uploadMedia(mimeType: string | null): Media {
  if (mimeType === "video/mp4") return "video";
  if (mimeType?.startsWith("image/")) return "photo";
  return "document";
}

function cachedMedia(value: string): { media: Media; id: string } {
  // Unprefixed IDs were uploaded as documents before photo and video support.
  if (value.startsWith("photo:")) return { media: "photo", id: value.slice(6) };
  if (value.startsWith("video:")) return { media: "video", id: value.slice(6) };
  return { media: "document", id: value };
}

export async function sendCampaignMessage(token: string, row: Recipient, request: typeof fetch = fetch) {
  const cached = row.telegramFileId ? cachedMedia(row.telegramFileId) : null;
  const media = row.fileName ? cached?.media ?? uploadMedia(row.mimeType) : null;
  const method = media ? mediaMethods[media] : "sendMessage";
  let body: BodyInit;
  let headers: HeadersInit | undefined;
  if (media && !cached) {
    if (!row.attachment || !row.fileName || !row.mimeType) return { state: "FAILED" } as const;
    const form = new FormData();
    form.set("chat_id", row.chatId);
    form.set("caption", row.body);
    form.set(media, new Blob([new Uint8Array(row.attachment)], { type: row.mimeType }), row.fileName);
    body = form;
  } else {
    headers = { "content-type": "application/json" };
    body = JSON.stringify(cached && media
      ? { chat_id: row.chatId, caption: row.body, [media]: cached.id }
      : { chat_id: row.chatId, text: row.body, link_preview_options: { is_disabled: true } });
  }
  try {
    const response = await request("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST", body, ...(headers ? { headers } : {}), redirect: "error",
      signal: AbortSignal.timeout(body instanceof FormData ? 25_000 : 12_000),
    });
    const info = await response.json().catch(() => null) as TelegramResult | null;
    if (response.ok && info?.ok === true) {
      const fileId = media === "photo"
        ? info.result?.photo?.at(-1)?.file_id
        : media ? info.result?.[media]?.file_id : undefined;
      if (typeof fileId !== "string" || !/^[\w-]{4,512}$/.test(fileId)) {
        return { state: "SENT", fileId: null } as const;
      }
      return { state: "SENT", fileId: media === "document" ? fileId : `${media}:${fileId}` } as const;
    }
    const code = info?.error_code ?? response.status;
    if (code === 429) {
      const retry = info?.parameters?.retry_after;
      const seconds = typeof retry === "number" && Number.isFinite(retry) ? Math.max(2, Math.min(86_400, Math.ceil(retry))) : 30;
      return { state: "PENDING", seconds } as const;
    }
    if (code === 403) return { state: "SKIPPED" } as const;
    return { state: code >= 400 && code < 500 ? "FAILED" : "UNCERTAIN" } as const;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
    if (typeof code === "string" && beforeConnectionFailure.has(code)) {
      return { state: "PENDING", seconds: 3 } as const;
    }
    // A response timeout may mean Telegram accepted the message.
    return { state: "UNCERTAIN" } as const;
  }
}

@Injectable()
export class TelegramCampaignWorker {
  private readonly logger = new Logger(TelegramCampaignWorker.name);
  private readonly workerId = randomUUID();
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  private async renewLease(tenantId: string) {
    const rows = await this.prisma.$queryRaw<{ tenantId: string }[]>`
      UPDATE "telegram_campaign_queue_controls"
      SET "workerLeaseUntil" = now() + interval '35 seconds', "updatedAt" = now()
      WHERE "tenantId" = ${tenantId} AND "workerLeaseOwner" = ${this.workerId}
        AND "isPaused" = FALSE AND ("notBefore" IS NULL OR "notBefore" <= now())
      RETURNING "tenantId"`;
    return rows.length > 0;
  }

  @Cron("*/2 * * * * *")
  async tick() {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || this.running) return;
    this.running = true;
    let tenantId: string | null = null;
    let ownsLease = false;
    try {
      tenantId = await resolveSoleActiveTenantId(this.prisma);
      const enabled = await this.prisma.tenantFeature.findUnique({
        where: { tenantId_code: { tenantId, code: "TELEGRAM_ORDERS" } },
        select: { isEnabled: true },
      });
      if (!enabled?.isEnabled) return;

      await this.prisma.$executeRaw`
        INSERT INTO "telegram_campaign_queue_controls" ("tenantId","updatedAt")
        VALUES (${tenantId},now()) ON CONFLICT ("tenantId") DO NOTHING`;
      const lease = await this.prisma.$queryRaw<{ tenantId: string }[]>`
        UPDATE "telegram_campaign_queue_controls"
        SET "workerLeaseOwner"=${this.workerId},
            "workerLeaseUntil"=now()+interval '35 seconds',
            "updatedAt"=now()
        WHERE "tenantId"=${tenantId}
          AND ("workerLeaseOwner" IS NULL OR "workerLeaseUntil" <= now() OR "workerLeaseOwner"=${this.workerId})
          AND "isPaused"=FALSE AND ("notBefore" IS NULL OR "notBefore" <= now())
        RETURNING "tenantId"`;
      if (!lease.length) return;
      ownsLease = true;

      await this.prisma.$executeRaw`
        UPDATE "telegram_campaign_deliveries" AS d
        SET "state"='UNCERTAIN',"leaseUntil"=NULL
        FROM "telegram_campaigns" p
        WHERE p."id"=d."campaignId" AND p."tenantId"=${tenantId}
          AND d."state"='PROCESSING' AND d."leaseUntil" <= now()`;

      let nextSendAt = 0;
      for (let n = 0; n < maxJobsPerPass; n += 1) {
        const sendWaitMs = nextSendAt - Date.now();
        if (sendWaitMs > 0) await delay(sendWaitMs);
        if (!await this.renewLease(tenantId)) break;
        const [job] = await this.prisma.$queryRaw<Job[]>`
          WITH picked AS (
            SELECT d."campaignId",d."botUserId" FROM "telegram_campaign_deliveries" d
            JOIN "telegram_campaigns" p ON p."id"=d."campaignId"
            JOIN "telegram_campaign_queue_controls" q ON q."tenantId"=p."tenantId"
            WHERE p."tenantId"=${tenantId} AND p."cancelledAt" IS NULL
              AND d."state"='PENDING' AND d."scheduledAt" <= now()
              AND q."workerLeaseOwner"=${this.workerId} AND q."workerLeaseUntil" > now()
              AND q."isPaused"=FALSE AND (q."notBefore" IS NULL OR q."notBefore" <= now())
            ORDER BY p."createdAt",p."id",d."scheduledAt",d."botUserId"
            FOR UPDATE OF d SKIP LOCKED LIMIT 1
          )
          UPDATE "telegram_campaign_deliveries" d
          SET "state"='PROCESSING',"attempts"=d."attempts"+1,"leaseUntil"=now()+interval '1 minute'
          FROM picked WHERE (d."campaignId",d."botUserId")=(picked."campaignId",picked."botUserId")
          RETURNING d."campaignId",d."botUserId",d."attempts"`;
        if (!job) break;
        const [row] = await this.prisma.$queryRaw<Recipient[]>`
          SELECT b."chatId",p."body",p."fileName",p."mimeType",p."telegramFileId",
            CASE WHEN p."telegramFileId" IS NULL THEN p."attachment" END AS "attachment"
          FROM "telegram_campaigns" p JOIN "telegram_bot_users" b ON b."tenantId"=p."tenantId"
          WHERE p."id"=${job.campaignId} AND p."tenantId"=${tenantId} AND p."cancelledAt" IS NULL
            AND b."id"=${job.botUserId} AND b."marketingOptIn" AND b."isBlocked" IS NOT TRUE
            AND b."chatId"=b."telegramUserId" AND b."chatId" ~ '^[1-9][0-9]{0,19}$'`;
        if (row) nextSendAt = Date.now() + minSendIntervalMs;
        const result = row ? await sendCampaignMessage(token, row) : { state: "SKIPPED" } as const;
        const retry = result.state === "PENDING";
        const retryAt = retry ? new Date(Date.now() + result.seconds * 1000) : new Date();
        const state = retry && job.attempts >= 6 ? "FAILED" : result.state;
        const fileId = result.state === "SENT" ? result.fileId : null;
        await this.prisma.$transaction(async tx => {
          const updated = await tx.$executeRaw`
            UPDATE "telegram_campaign_deliveries"
            SET "state"=${state},"leaseUntil"=NULL,
                "scheduledAt"=CASE WHEN ${retry} THEN ${retryAt} ELSE "scheduledAt" END
            WHERE "campaignId"=${job.campaignId} AND "botUserId"=${job.botUserId}
              AND "state"='PROCESSING' AND "attempts"=${job.attempts}`;
          if (retry && updated) {
            await tx.$executeRaw`
              UPDATE "telegram_campaign_queue_controls"
              SET "notBefore"=GREATEST(COALESCE("notBefore",${retryAt}),${retryAt}),"updatedAt"=now()
              WHERE "tenantId"=${tenantId} AND "workerLeaseOwner"=${this.workerId}`;
          }
          if (updated && fileId) {
            await tx.$executeRaw`UPDATE "telegram_campaigns" SET "telegramFileId"=${fileId},"attachment"=NULL
              WHERE "id"=${job.campaignId} AND "tenantId"=${tenantId} AND "telegramFileId" IS NULL`;
          }
        });
        if (retry) break;
      }
    } catch {
      this.logger.warn("Telegram campaign dispatch pass did not complete.");
    } finally {
      if (ownsLease && tenantId) {
        try {
          await this.prisma.$executeRaw`
            UPDATE "telegram_campaign_queue_controls"
            SET "workerLeaseOwner"=NULL,"workerLeaseUntil"=NULL,"updatedAt"=now()
            WHERE "tenantId"=${tenantId} AND "workerLeaseOwner"=${this.workerId}`;
        } catch {
          this.logger.warn("Telegram campaign worker lease release did not complete.");
        }
      }
      this.running = false;
    }
  }

  @Cron("0 10 4 * * *")
  async pruneAttachments() {
    try {
      await this.prisma.$executeRaw`UPDATE "telegram_campaigns" p SET "attachment"=NULL
        WHERE "attachment" IS NOT NULL AND NOT EXISTS (
          SELECT FROM "telegram_campaign_deliveries" d WHERE d."campaignId"=p."id"
          AND d."state" IN ('PENDING','PROCESSING')
        )`;
    } catch {
      this.logger.warn("Telegram campaign attachment cleanup did not complete.");
    }
  }
}
