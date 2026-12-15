import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../src/prisma/prisma.service";
import { TelegramCampaignService } from "../src/modules/telegram/telegram-campaign.service";
import { TelegramCampaignWorker } from "../src/modules/telegram/telegram-campaign.worker";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(url.hostname === "127.0.0.1" && url.pathname === "/mazetto_campaign_qa",
    "Use an isolated local mazetto_campaign_qa database with all migrations applied.");
  process.env.TELEGRAM_BOT_TOKEN = "mock";
  const prisma = new PrismaService();
  const service = new TelegramCampaignService(prisma);
  const worker = new TelegramCampaignWorker(prisma);
  const tenant = "tenant_mazetto_food";
  const a = "qa_audience_alpha", b = "qa_audience_bravo", c = "qa_audience_charlie", d = "qa_audience_delta";
  const alpha = "tg_0123456789abcdef0123456789abcdef";
  const bravo = "qaAudienceBravo", defaultUser = "qaAudienceDefault";
  const actor: AuthenticatedUser = { id: "qa_operator", roles: ["SUPER_ADMIN"], permissions: ["HOMEPAGE_MANAGE"], isGlobalScope: true };
  const original = globalThis.fetch;
  const recipients: string[] = [];
  globalThis.fetch = async (target, init) => {
    assert.equal(String(target), "https://api.telegram.org/botmock/sendDocument");
    if (init?.body instanceof FormData) recipients.push(String(init.body.get("chat_id")));
    else recipients.push(JSON.parse(String(init?.body)).chat_id);
    return Response.json({ ok: true, result: { document: { file_id: "qa_test_123" } } });
  };
  try {
    await prisma.$executeRaw`
      INSERT INTO "telegram_bot_users" ("id","tenantId","telegramUserId","chatId","marketingOptIn","isBlocked","updatedAt")
      VALUES (${alpha},${tenant},'951002991','951002991',true,false,now()),
        (${bravo},${tenant},'951002992','951002992',true,false,now()),
        (${c},${tenant},'951002993','951002993',false,false,now()),
        (${d},${tenant},'951002994','951002994',true,true,now())`;
    await prisma.$executeRaw`
      INSERT INTO "customers" ("id","tenantId","name","phone","telegramUserId","updatedAt")
      VALUES (${a},${tenant},'Madina QA','998000990001','951002991',now()),
        (${b},${tenant},'Aziza QA','998000990002','951002992',now())`;
    const rows = await service.list(actor, { sort: "name" });
    assert.deepEqual(rows.rows.map(row => row.name), ["Aziza QA", "Madina QA"]);
    assert.equal(rows.eligibleTotal, 2);
    assert.equal((await service.list(actor, { q: "maDina", profile: "linked" })).total, 1);
    assert.equal((await service.list(actor, { profile: "unlinked" })).total, 0);
    assert.ok(!JSON.stringify(rows).includes("95100299"));
    await assert.rejects(service.list({ ...actor, isGlobalScope: false, branchId: "local-only" }, {}));
    await assert.rejects(service.preview(actor, { mode: "SELECTED", ids: ["wrong000000"] }));
    assert.equal((await service.preview(actor, { mode: "ALL" })).count, 2);
    const selection = { mode: "SELECTED", ids: [alpha, bravo] };
    const preview = await service.preview(actor, selection);
    assert.equal(preview.count, 2);
    await prisma.$executeRaw`UPDATE "telegram_bot_users" SET "marketingOptIn" = false WHERE "id" = ${bravo}`;
    const input = { requestId: randomUUID(), digest: preview.digest, body: "Test aksiya", selection: JSON.stringify(selection) };
    await assert.rejects(service.create(actor, input));
    await prisma.$executeRaw`UPDATE "telegram_bot_users" SET "marketingOptIn" = true WHERE "id" = ${bravo}`;
    const file = { buffer: Buffer.from("%PDF-1.5\nlocal file"), mimetype: "application/pdf", originalname: "offer.pdf" } as Express.Multer.File;
    await prisma.$executeRaw`INSERT INTO "telegram_bot_users" ("id","tenantId","telegramUserId","chatId","isBlocked","updatedAt")
      VALUES (${defaultUser},${tenant},'951002995','951002995',false,now())`;
    const [defaultRow] = await prisma.$queryRaw<{ marketingOptIn: boolean }[]>`
      SELECT "marketingOptIn" FROM "telegram_bot_users" WHERE "id"=${defaultUser}`;
    assert.equal(defaultRow?.marketingOptIn, true, "a new private bot user is campaign-eligible after starting the bot");
    const first = await service.create(actor, input, file);
    const again = await service.create(actor, input, file);
    assert.equal(first.id, again.id);
    await assert.rejects(service.create(actor, { ...input, body: "different" }, file));
    await prisma.$executeRaw`UPDATE "telegram_bot_users" SET "marketingOptIn" = false WHERE "id" = ${bravo}`;
    await Promise.all([worker.tick(), new TelegramCampaignWorker(prisma).tick()]);
    assert.deepEqual(recipients, ["951002991"], "Workers do not double-send or contact users who revoked consent");
    const history = await service.history(actor) as Array<{ id: string; total: number; sent: number; skipped: number; uncertain: number }>;
    assert.equal(history[0]?.id, first.id);
    assert.equal(history[0]?.total, 2);
    assert.equal(history[0]?.sent, 1);
    assert.equal(history[0]?.skipped, 1);
    assert.equal(history[0]?.uncertain, 0);
    console.log("PostgreSQL: scope, search/sort/filter, start-based audience, migrated recipient IDs, opt-out, frozen audience, idempotency, concurrent workers, attachment, and status passed.");
  } finally {
    globalThis.fetch = original;
    await prisma.$executeRaw`DELETE FROM "telegram_campaigns" WHERE "createdById"='qa_operator' AND "tenantId"=${tenant}`;
    await prisma.$executeRaw`DELETE FROM "customers" WHERE "id" IN (${a},${b})`;
    await prisma.$executeRaw`DELETE FROM "telegram_bot_users" WHERE "id" IN (${alpha},${bravo},${c},${d},${defaultUser})`;
    await prisma.$disconnect();
  }
}
void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
