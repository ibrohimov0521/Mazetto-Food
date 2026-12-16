import assert from "node:assert/strict";
import test from "node:test";
import { TelegramCustomerAuthService } from "../src/modules/telegram/telegram-customer-auth.service";

test("authenticated chat entry only offers the Mini App; stale order and cart actions cannot reach ordering", async (t) => {
  const previous = { token: process.env.TELEGRAM_BOT_TOKEN, app: process.env.TELEGRAM_MINI_APP_URL };
  process.env.TELEGRAM_BOT_TOKEN = "fixture-not-a-real-token";
  process.env.TELEGRAM_MINI_APP_URL = "https://menu.example.com/telegram";
  t.after(() => {
    if (previous.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous.token;
    if (previous.app === undefined) delete process.env.TELEGRAM_MINI_APP_URL;
    else process.env.TELEGRAM_MINI_APP_URL = previous.app;
  });

  let linked = false;
  const delivered: Array<{ method: string; body: Record<string, unknown> }> = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: { body: string }) => {
    delivered.push({ method: new URL(input).pathname.split("/").at(-1)!, body: JSON.parse(init.body) });
    return Response.json({ ok: true });
  });
  const readOnly: string[] = [];
  const service = new TelegramCustomerAuthService({
    restaurantTenant: { findMany: async () => [{ id: "tenant-a" }] },
    telegramBotUser: { upsert: async () => ({}) },
    customer: { findUnique: async (args: unknown) => {
      assert.deepEqual(args, { where: { tenantId_telegramUserId: { tenantId: "tenant-a", telegramUserId: "42" } }, select: { id: true } });
      return linked ? { id: "linked" } : null;
    } },
  } as never, new Proxy({
    handleCustomerCommand: async (_message: unknown, command: string) => { readOnly.push(command); return true; },
    handleCustomerCallback: async (callback: { data: string }) => { readOnly.push(callback.data); return true; },
  }, {
    get(target, key) {
      if (!(key in target)) return () => assert.fail("chat touched a retired ordering method");
      return target[key as keyof typeof target];
    },
  }) as never, {} as never);
  const chat = { id: 42, type: "private" };
  const from = { id: 42 };
  const message = (text: string) => service.handleWebhookUpdate({ message: { chat, from, text } });
  const callback = (data: string) => service.handleWebhookUpdate({ callback_query: { id: "fixture", from, message: { chat, message_id: 7 }, data } });
  await message("/start");
  assert.deepEqual(delivered[0]?.body.reply_markup, {
    keyboard: [[{ text: "📱 Telefon raqamni yuborish", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true,
  });
  linked = true;
  for (const text of ["/start", "/menu", "/miniapp", "/start mazetto_cart", "/cart", "🍽 Chatda buyurtma", "🛒 Savat (3)"]) {
    assert.equal((await message(text)).handled, true);
  }
  for (const data of ["cust:confirm:old", "cust:cart", "cust:order:repeat:old", "cust:buy:old", "cust:pc:old", "cust:note:skip", "cust:clear:confirm", "cust:menu"]) {
    assert.equal((await callback(data)).handled, true);
  }
  assert.deepEqual(readOnly, []);
  const removed = ({ body }: (typeof delivered)[number]) =>
    (body.reply_markup as { remove_keyboard?: boolean } | undefined)?.remove_keyboard === true;
  assert.equal(delivered.filter(removed).length, 2, "Legacy reply buttons are removed on use");
  for (const record of delivered.slice(1).filter((entry) => entry.method === "sendMessage" && !removed(entry))) {
    assert.deepEqual(record.body.reply_markup, {
      inline_keyboard: [[{ text: "Menyuni ochish", web_app: { url: "https://menu.example.com/telegram" } }]],
    });
  }
  assert.equal(delivered.filter((entry) => entry.method === "sendMessage" && !removed(entry)).length, 16);
  await message("/orders");
  await callback("cust:order:detail:old");
  assert.deepEqual(readOnly, ["/orders", "cust:order:detail:old"]);
  for (const record of delivered.filter((entry) => entry.method === "sendMessage")) {
    assert.doesNotMatch(String(record.body.text), /reklama|aksiya|obuna/i);
  }
  assert.equal((await service.handleWebhookUpdate({ message: { from, chat: { id: 43, type: "private" }, text: "/menu" } })).handled, false);
  assert.equal(delivered.filter((entry) => entry.method === "sendMessage" && !removed(entry)).length, 16);
  delete process.env.TELEGRAM_MINI_APP_URL;
  assert.equal((await message("/menu")).handled, true);
  assert.match(String(delivered.at(-1)?.body.text), /Menyu hozircha ochilmayapti/);
  assert.doesNotMatch(String(delivered.at(-1)?.body.text), /reklama|aksiya|obuna/i);
});
