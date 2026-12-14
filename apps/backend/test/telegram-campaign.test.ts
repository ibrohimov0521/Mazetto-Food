import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { audienceDigest, campaignContent, UNSUBSCRIBE_LINE } from "../src/modules/telegram/telegram-campaign.service";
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

test("text and file limits leave room for unsubscribe, restrict file types and neutralize path-like names", () => {
  assert.throws(() => campaignContent("   "));
  assert.throws(() => campaignContent("x".repeat(4096)));
  const file = { buffer: Buffer.from("%PDF-1.5\n"), originalname: "..\\offer.exe", mimetype: "application/pdf" } as Express.Multer.File;
  assert.equal(campaignContent("", file).fileName, "offer.pdf");
  assert.throws(() => campaignContent("x".repeat(1024), file));
  assert.throws(() => campaignContent("Aksiya", { ...file, mimetype: "application/x-msdownload" }));
});

test("plain text and multipart attachments get independent Telegram methods; reuse returned file ids", async () => {
  const sent: typeof fetch = async (url, init) => {
    assert.match(String(url), /sendMessage$/);
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.text, base.body + UNSUBSCRIBE_LINE);
    assert.equal(payload.chat_id, base.chatId);
    assert.equal(payload.parse_mode, undefined);
    return Response.json({ ok: true });
  };
  assert.equal((await sendCampaignMessage("mock", base, sent)).state, "SENT");

  const attached = { ...base, attachment: new Uint8Array([1, 2]), fileName: "offer.pdf", mimeType: "application/pdf" };
  const first: typeof fetch = async (url, init) => {
    assert.match(String(url), /sendDocument$/);
    assert.ok(init?.body instanceof FormData);
    assert.equal(init.body.get("caption"), base.body + UNSUBSCRIBE_LINE);
    assert.equal((init.body.get("document") as File).name, "offer.pdf");
    return Response.json({ ok: true, result: { document: { file_id: "abc_123" } } });
  };
  assert.deepEqual(await sendCampaignMessage("mock", attached, first), { state: "SENT", fileId: "abc_123" });
  const cached: typeof fetch = async (url, init) => {
    assert.match(String(url), /sendDocument$/);
    assert.equal(JSON.parse(String(init?.body)).document, "abc_123");
    return Response.json({ ok: true });
  };
  assert.equal((await sendCampaignMessage("mock", { ...attached, attachment: null, telegramFileId: "abc_123" }, cached)).state, "SENT");
});

test("429 honors retry_after while denied and unknown deliveries are never resent automatically", async () => {
  const limited: typeof fetch = async () => Response.json({ ok: false, error_code: 429, parameters: { retry_after: 19 } }, { status: 429 });
  const blocked: typeof fetch = async () => Response.json({ ok: false, error_code: 403 }, { status: 403 });
  const failed: typeof fetch = async () => { throw new Error("timeout"); };
  assert.deepEqual(await sendCampaignMessage("mock", base, limited), { state: "PENDING", seconds: 19 });
  assert.deepEqual(await sendCampaignMessage("mock", base, blocked), { state: "SKIPPED" });
  assert.deepEqual(await sendCampaignMessage("mock", base, failed), { state: "UNCERTAIN" });
});
