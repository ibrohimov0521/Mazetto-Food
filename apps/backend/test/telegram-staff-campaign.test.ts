import "reflect-metadata";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { downloadStaffCampaignFile, staffCampaignContent } from "../src/modules/telegram/telegram-staff-campaign-media";
import { TelegramStaffCampaignService } from "../src/modules/telegram/telegram-staff-campaign.service";

const admin: AuthenticatedUser = { id: "admin", roles: ["ADMIN"], permissions: ["HOMEPAGE_MANAGE"], isGlobalScope: true };
const chat = { id: 9001, type: "private" };
const author = { id: 9001 };

function fixture(t: TestContext) {
  const previous = process.env.TELEGRAM_STAFF_BOT_TOKEN;
  process.env.TELEGRAM_STAFF_BOT_TOKEN = "isolated_mock";
  t.after(() => {
    if (previous === undefined) delete process.env.TELEGRAM_STAFF_BOT_TOKEN;
    else process.env.TELEGRAM_STAFF_BOT_TOKEN = previous;
  });
  const drafts = new Map<string, string>();
  const rendered: Array<{ text: string; reply_markup: { inline_keyboard: Array<Array<{text: string; callback_data: string}>> } }> = [];
  const alerts: Array<string | undefined> = [];
  const written: unknown[] = [];
  let wakes = 0;
  let membership: AuthenticatedUser | null = admin;
  const redis = {
    get: async (key: string) => drafts.get(key) ?? null,
    eval: async (_script: string, _keys: number, key: string, expected: string, next: string) => {
      if ((drafts.get(key) ?? "") !== expected) return 0;
      if (next) drafts.set(key, next);
      else drafts.delete(key);
      return 1;
    },
  };
  const rows = [{ id: "recipient1", name: "Madina" }, { id: "recipient2", name: "Bobur" }];
  const service = new TelegramStaffCampaignService(
    { restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] } } as never,
    { getClient: () => redis } as never,
    {
      list: async () => ({ rows, total: rows.length }),
      preview: async (_actor: unknown, selection: {mode: string; ids?: string[]}) =>
        ({ count: selection.ids?.length ?? rows.length, digest: "d".repeat(64) }),
      create: async (actor: AuthenticatedUser, input: unknown, file: unknown) => { written.push({ actor, input, file }); },
    } as never,
    { tick: async () => { wakes++; } } as never,
    {
      renderWithToken: async (_token: string, _target: unknown, payload: (typeof rendered)[number]) => { rendered.push(payload); },
      answerCallbackWithToken: async (_token: string, _callback: unknown, message?: string) => { alerts.push(message); },
    } as never,
    { resolve: async (id: string, tenant: string) => id === admin.id && tenant === "tenant-a" ? membership : null } as never,
  );
  const last = () => rendered.at(-1);
  function callback(label: RegExp) {
    const button = last()?.reply_markup.inline_keyboard.flat().find(row => label.test(row.text));
    assert.ok(button);
    return { id: "callback", data: button.callback_data, message: { chat, message_id: 8 }, from: author };
  }
  return { service, written, callback, last, drafts, alerts, wakes: () => wakes, revoke: () => { membership = null; } };
}

test("only a linked admin with global campaign permission can use their own private chat", async t => {
  const { service, drafts, alerts } = fixture(t);
  await service.handleMessage({ chat, from: author, text: "/reklama" });
  await service.handleMessage({ chat, from: author, text: "/reklama" }, { ...admin, roles: ["CASHIER"] });
  await service.handleMessage({ chat, from: author, text: "/reklama" }, { ...admin, permissions: [] });
  await service.handleMessage({ chat: { ...chat, type: "group" }, from: author, text: "/reklama" }, admin);
  await service.handleCallback({ data: "ad:start", message: { chat }, from: { id: 9999 } }, admin);
  assert.equal(drafts.size, 0);
  assert.match(alerts[0] ?? "", /Telegram ID biriktirilgan/);
});

test("a bot draft needs confirmation, supports selected recipients, and rejects duplicate or revoked confirmations", async t => {
  const { service, written, callback, last, drafts, wakes, revoke } = fixture(t);
  assert.equal(await service.resolveActor(admin.id), admin);
  await service.handleCallback({ data: "ad:start", message: { chat }, from: author }, admin);
  assert.equal(drafts.size, 1);
  await service.handleMessage({ chat, from: author, text: "Faqat mening matnim" }, admin);
  assert.match(last()?.text ?? "", /Kimlarga yuborilsin/);
  assert.equal(written.length, 0);
  await service.handleCallback(callback(/Qabul qiluvchilarni tanlash/), admin);
  await service.handleCallback(callback(/Madina/), admin);
  await service.handleCallback(callback(/Tanlanganlar/), admin);
  const confirm = callback(/Tasdiqlash va yuborish/);
  await service.handleCallback(confirm, { ...admin, permissions: [] });
  assert.equal(written.length, 0);
  await Promise.all([service.handleCallback(confirm, admin), service.handleCallback(confirm, admin)]);
  assert.equal(written.length, 1);
  assert.equal(wakes(), 1);
  assert.equal(drafts.size, 0);
  const item = written[0] as { actor: AuthenticatedUser; input: { body: string; selection: string } };
  assert.equal(item.actor.id, admin.id);
  assert.equal(item.input.body, "Faqat mening matnim");
  assert.deepEqual(JSON.parse(item.input.selection), { mode: "SELECTED", ids: ["recipient1"] });
  revoke();
  assert.equal(await service.resolveActor(admin.id), undefined);
});

test("broadcast shows a recipient count and can be cancelled without writing the campaign", async t => {
  const { service, written, callback, last, drafts } = fixture(t);
  await service.handleMessage({ chat, from: author, text: "/reklama" }, admin);
  await service.handleMessage({ chat, from: author, text: "Matn" }, admin);
  await service.handleCallback(callback(/^Barchaga$/), admin);
  assert.match(last()?.text ?? "", /2 ta qabul qiluvchiga yuborilsinmi/);
  await service.handleCallback(callback(/Bekor qilish/), admin);
  assert.equal(drafts.size, 0);
  assert.equal(written.length, 0);
});

test("staff photo and video descriptors keep their captions and enforce media size before downloading", () => {
  assert.deepEqual(staffCampaignContent({ photo: [{ file_id: "photo_file" }], caption: "Rasm" }), {
    body: "Rasm", media: { id: "photo_file", name: "reklama", type: "image/jpeg" },
  });
  assert.equal(staffCampaignContent({ video: { file_id: "video_file", file_name: "aksiya.mp4" } }).media?.type, "video/mp4");
  assert.throws(() => staffCampaignContent({ video: { file_id: "video_file", file_size: 9 * 1024 * 1024 } }), /8 MB/);
  assert.throws(() => staffCampaignContent({ media_group_id: "123", photo: [{ file_id: "photo_file" }] }), /bitta rasm/);
});

test("staff bot downloads file bytes with its own token and checks the actual media type", async () => {
  const media = { id: "document_file", name: "offer.pdf", type: "application/pdf" };
  const request: typeof fetch = async (url, init) => {
    if (String(url).endsWith("/getFile")) {
      assert.equal(String(url), "https://api.telegram.org/botmock_staff/getFile");
      assert.equal(JSON.parse(String(init?.body)).file_id, media.id);
      return Response.json({ ok: true, result: { file_path: "documents/file_1.pdf" } });
    }
    assert.equal(String(url), "https://api.telegram.org/file/botmock_staff/documents/file_1.pdf");
    return new Response("%PDF-1.5\n");
  };
  const file = await downloadStaffCampaignFile("mock_staff", media, request);
  assert.equal(file.buffer.toString(), "%PDF-1.5\n");
  await assert.rejects(downloadStaffCampaignFile("mock_staff", { ...media, type: "video/mp4" }, request), /mos kelmadi/);
});
