import assert from "node:assert/strict";
import test from "node:test";
import { OrderSource, OrderStatus, Prisma } from "@prisma/client";
import { TelegramOrderNotificationService } from "../src/modules/telegram/telegram-order-notification.service";

test("staff Telegram ignores POS orders without suppressing online orders or customer DMs", async (t) => {
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  const previousChat = process.env.TELEGRAM_STAFF_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = "mock-token";
  process.env.TELEGRAM_STAFF_CHAT_ID = "mock-staff-group";
  t.after(() => {
    if (previousToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previousToken;
    if (previousChat === undefined) delete process.env.TELEGRAM_STAFF_CHAT_ID;
    else process.env.TELEGRAM_STAFF_CHAT_ID = previousChat;
  });

  const sends: { method: string; chatId: string }[] = [];
  const customerMessages: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, request: RequestInit) => {
    const payload = JSON.parse(String(request.body)) as { chat_id: string; text?: string };
    if (payload.chat_id === "mock-customer") customerMessages.push(payload.text ?? "");
    sends.push({ method: url.split("/").at(-1)!, chatId: payload.chat_id });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });

  const order = {
    id: "order-1", orderNumber: "103", displayOrderNumber: "103",
    staffTelegramMessageId: 42, staffTelegramChatId: "mock-staff-group",
    source: OrderSource.POS as OrderSource, status: OrderStatus.CONFIRMED,
    type: "TAKEAWAY", total: new Prisma.Decimal(12_000), items: [],
    kitchenTickets: [],
    customerOrder: { type: "PICKUP", paymentMethod: null, customer: { telegramChatId: "mock-customer" } },
  };
  const service = new TelegramOrderNotificationService(
    {
      restaurantTenant: { findMany: async () => [{ id: "tenant-1" }] },
      order: {
        findUnique: async () => ({ branch: { tenantId: "tenant-1" } }),
        findFirst: async () => order,
      },
    } as never,
    {} as never,
    {
      list: async () => [{ messageId: "pos-retry", orderId: order.id, kind: "staff_new_order" }],
      record: async () => assert.fail("Ignoring POS is not a failed delivery."),
      take: async () => assert.fail("No message was delivered for this historical record."),
    } as never,
  );

  await service.notifyNewOrder(order.id);
  assert.equal(await service.deliverOutboxNewOrder(order.id, "tenant-1"), "ignored");
  assert.equal(await service.deliverOutboxStaffStatusRefresh(order.id, "tenant-1"), "ignored");
  assert.equal(await service.retryDeadLetter("tenant-1", "pos-retry"), "unavailable");
  assert.deepEqual(sends, []);

  assert.equal(
    await service.deliverOutboxCustomerStatus(order.id, "tenant-1", { status: OrderStatus.PREPARING }),
    "sent",
  );
  assert.match(customerMessages[0]!, /Tayyorlanmoqda/);
  for (const source of [OrderSource.WEB, OrderSource.TELEGRAM]) {
    order.source = source;
    assert.equal(await service.deliverOutboxNewOrder(order.id, "tenant-1"), "sent");
    assert.equal(await service.deliverOutboxStaffStatusRefresh(order.id, "tenant-1"), "sent");
  }
  assert.deepEqual(sends, [
    { method: "sendMessage", chatId: "mock-customer" },
    { method: "sendMessage", chatId: "mock-staff-group" },
    { method: "editMessageText", chatId: "mock-staff-group" },
    { method: "sendMessage", chatId: "mock-staff-group" },
    { method: "editMessageText", chatId: "mock-staff-group" },
  ]);

  order.customerOrder.type = "DELIVERY";
  for (const status of [OrderStatus.READY, OrderStatus.SERVED, OrderStatus.COMPLETED]) {
    assert.equal(await service.deliverOutboxCustomerStatus(order.id, "tenant-1", { status }), "sent");
  }
  assert.match(customerMessages[1]!, /Tayyor/);
  assert.match(customerMessages[2]!, /Kuryer yo.lda/);
  assert.match(customerMessages[3]!, /Yetkazildi/);
});
