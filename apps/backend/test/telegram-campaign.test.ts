import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { audienceDigest, campaignContent, CAMPAIGN_VIDEO_MAX, TelegramCampaignService } from "../src/modules/telegram/telegram-campaign.service";
import { sendCampaignMessage } from "../src/modules/telegram/telegram-campaign.worker";

const base = { chatId: "100000001", body: "Aksiya", attachment: null, fileName: null, mimeType: null, telegramFileId: null };

test("confirmation fingerprint binds exact audience, tenant and mode but not order", () => {
  const a = ["abc123456", "def123456"];
  const s = { mode: "SELECTED" as const, ids: a };
  assert.equal(audienceDigest("tenant-a", s, a), audienceDigest("tenant-a", s, [...a].reverse()));
  assert.notEqual(audienceDigest("tenant-a", s, a), audienceDigest("tenant-b", s, a));
  assert.notEqual(audienceDigest("tenant-a", s, a), audienceDigest("tenant-a", { mode: "ALL" }, a));
  assert.notEqual(audienceDigest("tenant-a", s, a), audienceDigest("tenant-a", s, ["abc123456", "xyz123456"]));
});

test("text and attachments use Telegram limits and restrict file types", () => {
  assert.throws(() => campaignContent("   "));
  assert.equal(campaignContent("x".repeat(4096)).body.length, 4096);
  assert.throws(() => campaignContent("x".repeat(4097)));
  const file = { buffer: Buffer.from("%PDF-1.5\n"), originalname: "..\\offer.exe", mimetype: "application/pdf" } as Express.Multer.File;
  assert.equal(campaignContent("", file).fileName, "offer.pdf");
  assert.equal(campaignContent("x".repeat(1024), file).body.length, 1024);
  assert.throws(() => campaignContent("x".repeat(1025), file));
  assert.throws(() => campaignContent("Aksiya", { ...file, mimetype: "application/x-msdownload" }));
  const video = { ...file, originalname: "offer.mp4", mimetype: "video/mp4", buffer: Buffer.alloc(CAMPAIGN_VIDEO_MAX) };
  assert.equal(campaignContent("", video).fileName, "offer.mp4");
  assert.throws(() => campaignContent("", { ...video, buffer: Buffer.alloc(CAMPAIGN_VIDEO_MAX + 1) }));
  assert.throws(() => campaignContent("", { ...file, buffer: video.buffer }));
});

test("text and attachment captions contain only the campaign body, including when reusing a file", async () => {
  const sent: typeof fetch = async (url, init) => {
    assert.match(String(url), /sendMessage$/);
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.text, base.body);
    assert.equal(payload.chat_id, base.chatId);
    assert.equal(payload.parse_mode, undefined);
    return Response.json({ ok: true });
  };
  assert.equal((await sendCampaignMessage("mock", base, sent)).state, "SENT");

  const attached = { ...base, attachment: new Uint8Array([1, 2]), fileName: "offer.pdf", mimeType: "application/pdf" };
  const first: typeof fetch = async (url, init) => {
    assert.match(String(url), /sendDocument$/);
    assert.ok(init?.body instanceof FormData);
    assert.equal(init.body.get("caption"), base.body);
    assert.equal((init.body.get("document") as File).name, "offer.pdf");
    return Response.json({ ok: true, result: { document: { file_id: "abc_123" } } });
  };
  assert.deepEqual(await sendCampaignMessage("mock", attached, first), { state: "SENT", fileId: "abc_123" });
  const cached: typeof fetch = async (url, init) => {
    assert.match(String(url), /sendDocument$/);
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.document, "abc_123");
    assert.equal(payload.caption, base.body);
    return Response.json({ ok: true });
  };
  assert.equal((await sendCampaignMessage("mock", { ...attached, attachment: null, telegramFileId: "abc_123" }, cached)).state, "SENT");
  const fileOnly: typeof fetch = async (_url, init) => {
    assert.ok(init?.body instanceof FormData);
    assert.equal(init.body.get("caption"), "");
    return Response.json({ ok: true });
  };
  assert.equal((await sendCampaignMessage("mock", { ...attached, body: "" }, fileOnly)).state, "SENT");
});

test("images and MP4 videos use native Telegram media, including cached files", async () => {
  for (const { media, mimeType, method, result, id } of [
    { media: "photo", mimeType: "image/png", method: "sendPhoto", result: { photo: [{ file_id: "small_photo" }, { file_id: "full_photo" }] }, id: "full_photo" },
    { media: "video", mimeType: "video/mp4", method: "sendVideo", result: { video: { file_id: "offer_video" } }, id: "offer_video" },
  ]) {
    const fileName = "offer." + mimeType.split("/")[1];
    const row = { ...base, fileName, mimeType, attachment: new Uint8Array([1, 2]) };
    const uploaded = await sendCampaignMessage("mock", row, async (url, init) => {
      assert.ok(String(url).endsWith("/" + method));
      assert.ok(init?.body instanceof FormData);
      assert.equal(init.body.get("caption"), base.body);
      assert.equal((init.body.get(media) as File).name, fileName);
      assert.equal((init.body.get(media) as File).type, mimeType);
      return Response.json({ ok: true, result });
    });
    assert.deepEqual(uploaded, { state: "SENT", fileId: media + ":" + id });
    const reused = await sendCampaignMessage("mock", { ...row, attachment: null, telegramFileId: media + ":" + id },
      async (url, init) => {
        assert.ok(String(url).endsWith("/" + method));
        const payload = JSON.parse(String(init?.body));
        assert.equal(payload[media], id);
        assert.equal(payload.caption, base.body);
        return Response.json({ ok: true, result });
      });
    assert.equal(reused.state, "SENT");
  }
});

test("images already cached as Telegram documents keep their original file type", async () => {
  const row = { ...base, mimeType: "image/png", fileName: "offer.png", telegramFileId: "legacy_file" };
  const result = await sendCampaignMessage("mock", row, async (url, init) => {
    assert.match(String(url), /sendDocument$/);
    assert.equal(JSON.parse(String(init?.body)).document, "legacy_file");
    return Response.json({ ok: true });
  });
  assert.equal(result.state, "SENT");
});

test("rate limits and connection failures retry while denied and ambiguous deliveries do not", async () => {
  const limited: typeof fetch = async () => Response.json({ ok: false, error_code: 429, parameters: { retry_after: 19 } }, { status: 429 });
  const blocked: typeof fetch = async () => Response.json({ ok: false, error_code: 403 }, { status: 403 });
  const failed: typeof fetch = async () => { throw new Error("timeout"); };
  const connectFailed: typeof fetch = async () => {
    throw new TypeError("fetch failed", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
  };
  assert.deepEqual(await sendCampaignMessage("mock", base, limited), { state: "PENDING", seconds: 19 });
  assert.deepEqual(await sendCampaignMessage("mock", base, blocked), { state: "SKIPPED" });
  assert.deepEqual(await sendCampaignMessage("mock", base, failed), { state: "UNCERTAIN" });
  assert.deepEqual(await sendCampaignMessage("mock", base, connectFailed), { state: "PENDING", seconds: 3 });
});

const manager = { id: "owner", branchId: null, roles: ["SUPER_ADMIN"], permissions: ["HOMEPAGE_MANAGE"] };
function audienceFixture() {
  const queries: Prisma.Sql[] = [];
  const service = new TelegramCampaignService({
    restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = Prisma.sql(strings, ...values);
      queries.push(query);
      if (query.sql.includes('AS "eligibleCount"')) return [{ count: 48, eligibleCount: 1 }];
      if (query.sql.includes("count(*)")) return [{ count: 1 }];
      return [{ id: "eligible-id" }];
    },
  } as never);
  return { service, queries };
}

test("registered preview can list all profiles but requires customer permission for phone", async () => {
  const { service, queries } = audienceFixture();
  const preview = await service.list(manager as never, { scope: "registered", q: "@ali", consent: "NO" });
  assert.equal(preview.total, 48);
  assert.equal(preview.eligibleCount, 1);
  assert.equal(preview.eligibleTotal, 1);
  const query = queries[0];
  assert.ok(query);
  assert.match(query.sql, /NULL::text AS "phone"/);
  assert.match(query.sql, /WHEN b\."isBlocked" IS TRUE THEN 'BOT_BLOCKED'/);
  assert.match(query.sql, /WHEN b\."marketingOptIn" IS NOT TRUE THEN 'MARKETING_DISABLED'/);
  assert.doesNotMatch(query.sql, /c\."phone"/);
  assert.match(query.sql, /b\."tenantId" = \?/);
  assert.ok(query.values.includes("registered"));
  assert.ok(query.values.includes("ali"));
  assert.ok(query.values.includes("NO"));
});

test("filtered preview still enforces consent and ignores pagination; a direct noneligible selection conflicts", async () => {
  const { service, queries } = audienceFixture();
  const result = await service.preview(manager as never, { mode: "FILTERED", q: "Ali", profile: "linked" });
  assert.equal(result.count, 1);
  const query = queries[0];
  assert.ok(query);
  assert.match(query.sql, /b\."marketingOptIn" = TRUE AND b\."isBlocked" IS NOT TRUE/);
  assert.match(query.sql, /LEFT JOIN "customers"/);
  assert.doesNotMatch(query.sql, /OFFSET/);
  assert.ok(query.values.includes("linked"));
  assert.notEqual(audienceDigest("tenant-a", { mode: "FILTERED", q: "Ali", profile: "all" }, []),
    audienceDigest("tenant-a", { mode: "FILTERED", q: "Ali", profile: "linked" }, []));
  await assert.rejects(service.preview(manager as never, { mode: "SELECTED", ids: ["abc123456", "def123456"] }), /qayta tanlang/);
});

test("manually selecting a migrated Telegram user includes the stored ID in the audience", async () => {
  const migratedId = "tg_0123456789abcdef0123456789abcdef";
  const { service, queries } = audienceFixture();
  const selection = { mode: "SELECTED", ids: [migratedId] } as const;
  const result = await service.preview(manager as never, selection);
  assert.equal(result.count, 1);
  assert.ok(queries[0]?.values.includes(migratedId));
  await assert.rejects(
    service.preview(manager as never, { mode: "SELECTED", ids: ["unknown_id"] }),
    /Yuborish ma’lumotlarini tekshiring/,
  );
});

test("new campaign photos keep both edges in the inline Telegram upload", async () => {
  const actor = manager as never;
  const selection = { mode: "ALL" as const };
  const recipientId = "eligible-id";
  const transactions: unknown[][] = [];
  const service = new TelegramCampaignService({
    restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] },
    $queryRaw: async () => [],
    $transaction: async (run: (tx: unknown) => unknown) => run({
      $queryRaw: async () => [{ id: recipientId }],
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        if (strings.join("").includes('INSERT INTO "telegram_campaigns"')) transactions.push(values);
        return 1;
      },
    }),
  } as never);
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "mock";
  try {
    for (const [width, height] of [[1024, 1280], [1280, 1024]] as const) {
      const portrait = height > width;
      const edgeWidth = portrait ? width : 12;
      const edgeHeight = portrait ? 12 : height;
      const buffer = await sharp({ create: { width, height, channels: 3, background: "#aaa" } })
        .composite([
          { input: { create: { width: edgeWidth, height: edgeHeight, channels: 3, background: "#f00" } }, top: 0, left: 0 },
          { input: { create: { width: edgeWidth, height: edgeHeight, channels: 3, background: "#00f" } }, top: height - edgeHeight, left: width - edgeWidth },
        ])
        .png()
        .toBuffer();
      const request = {
        requestId: randomUUID(),
        digest: audienceDigest("tenant-a", selection, [recipientId]),
        selection: JSON.stringify(selection),
        body: "Aksiya",
      };
      await service.create(actor, request, { buffer, mimetype: "image/png", originalname: "offer.png" } as Express.Multer.File);
      const campaign = transactions.at(-1);
      assert.ok(campaign);
      const [, , , , , caption, attachment, fileName, mimeType] = campaign;
      assert.ok(Buffer.isBuffer(attachment));
      assert.equal(fileName, "offer.jpg");
      assert.equal(mimeType, "image/jpeg");
      const delivery = await sendCampaignMessage("mock", {
        ...base, body: String(caption), attachment, fileName, mimeType,
      }, async (url, init) => {
        assert.match(String(url), /sendPhoto$/);
        assert.ok(init?.body instanceof FormData);
        assert.equal(init.body.get("caption"), "Aksiya");
        const photo = init.body.get("photo");
        assert.ok(photo instanceof File);
        const { data, info } = await sharp(Buffer.from(await photo.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
        assert.equal(info.width, 1080);
        assert.equal(info.height, 1080);
        const channel = (x: number, y: number, offset: number) => data.readUInt8((y * info.width + x) * info.channels + offset);
        assert.ok((portrait ? channel(540, 28, 0) : channel(28, 540, 0)) > 200, "Leading edge is preserved");
        assert.ok((portrait ? channel(540, 1051, 2) : channel(1051, 540, 2)) > 200, "Trailing edge is preserved");
        assert.ok(channel(0, 0, 0) < 35, "Outer edge is padding");
        return Response.json({ ok: true, result: { photo: [{ file_id: "fitted_photo" }] } });
      });
      assert.deepEqual(delivery, { state: "SENT", fileId: "photo:fitted_photo" });
    }
    const request = {
      requestId: randomUUID(),
      digest: audienceDigest("tenant-a", selection, [recipientId]),
      selection: JSON.stringify(selection),
    };
    await assert.rejects(service.create(actor, request, {
      buffer: Buffer.from("invalid"),
      mimetype: "image/png",
      originalname: "offer.png",
    } as Express.Multer.File), /Rasmni tayyorlab bo/);
    assert.equal(transactions.length, 2);
  } finally {
    if (previousToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previousToken;
  }
});
