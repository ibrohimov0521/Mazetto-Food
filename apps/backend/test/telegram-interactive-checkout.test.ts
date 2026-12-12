import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { TelegramCheckoutService } from "../src/modules/telegram/telegram-checkout.service";
import { TelegramInteractiveCheckout } from "../src/modules/telegram/telegram-interactive-checkout.service";
import { TelegramMiniAppService } from "../src/modules/telegram/telegram-mini-app.service";

test("Widget quote binds customer, cart and price before creating a Telegram order", async () => {
  let items = [
    {
      id: "line",
      productId: "burger",
      variantId: null,
      quantity: new Prisma.Decimal(2),
      updatedAt: new Date(),
      modifierSnapshot: [],
      notes: null,
    },
  ];
  const getCart = async () => ({ id: "cart", items });
  const cached = new Map<string, unknown>();
  let placed = 0;
  let receipt: object | undefined;
  const tx = {
    cartItem: {
      deleteMany: async (value: unknown) => {
        assert.deepEqual(value, { where: { cartId: "cart" } });
        items = [];
      },
    },
  };
  const checkout = new TelegramInteractiveCheckout(
    {} as never,
    {} as never,
    {
      getCheckoutCart: getCart,
      getCartWithItems: getCart,
      lockTelegramCart: async () => undefined,
    } as never,
    {
      quoteCheckout: async () => ({
        total: "60000.00",
        subtotal: "60000.00",
        deliveryFee: "0.00",
      }),
      createOnlineOrder: async (
        customerId: string,
        dto: { idempotencyKey: string; branchId: string },
        opts: {
          source: string;
          expectedTotal: string;
          beforeCreate: (tx: unknown) => Promise<void>;
        },
      ) => {
        assert.equal(customerId, "linked");
        assert.equal(dto.branchId, "sergeli");
        assert.match(dto.idempotencyKey, /^tg-menu:/);
        assert.equal(opts.source, "TELEGRAM");
        assert.equal(opts.expectedTotal, "60000.00");
        if (receipt) return receipt;
        await opts.beforeCreate(tx);
        placed++;
        return (receipt = { customerOrder: { id: "customer-order-12" }, order: { orderNumber: "TG-12", status: "NEW" } });
      },
    } as never,
    {
      setJson: async (key: string, value: unknown) => cached.set(key, value),
      getJson: async (key: string) => cached.get(key) ?? null,
    } as never,
  );
  const customer = { id: "linked", name: "Mijoz" };
  const quote = await checkout.quote("tenant", customer, {
    branchId: "sergeli",
  });
  await assert.rejects(
    checkout.confirm({ id: "different", name: "Other" }, quote.ref),
    /muddati/,
  );
  items[0]!.quantity = new Prisma.Decimal(3);
  await assert.rejects(checkout.confirm(customer, quote.ref), /Savat o‘zgardi/);
  const next = await checkout.quote("tenant", customer, {
    branchId: "sergeli",
  });
  const order = await checkout.confirm(customer, next.ref);
  assert.equal(order.number, "TG-12");
  assert.equal(order.id, "customer-order-12");
  assert.equal(order.statusCode, "NEW");
  assert.deepEqual(await checkout.confirm(customer, next.ref), order);
  assert.equal(placed, 1);
});

test("Ordinary chats and the Mini App still open when Widget delivery is off by default", async (t) => {
  const previousUrl = process.env.TELEGRAM_MINI_APP_URL;
  const previousFlag = process.env.TELEGRAM_MENU_WIDGET_ENABLED;
  process.env.TELEGRAM_MINI_APP_URL = "https://example.com/";
  delete process.env.TELEGRAM_MENU_WIDGET_ENABLED;
  t.after(() => {
    if (previousUrl === undefined) delete process.env.TELEGRAM_MINI_APP_URL;
    else process.env.TELEGRAM_MINI_APP_URL = previousUrl;
    if (previousFlag === undefined)
      delete process.env.TELEGRAM_MENU_WIDGET_ENABLED;
    else process.env.TELEGRAM_MENU_WIDGET_ENABLED = previousFlag;
  });
  const calls: Array<{ method: string; body: unknown }> = [];
  const menus = new TelegramMiniAppService(
    {} as never,
    {} as never,
    {
      telegramRequest: async (method: string, body: unknown) =>
        calls.push({ method, body }),
    } as never,
  );
  const chat = { id: 8, type: "private" };
  const from = { id: 8 };
  await menus.offerAfterStart(
    { message: { chat, from, text: "/start" } },
    "tenant",
  );
  for (const text of ["🍽 Menyu", "🍽 Chatda buyurtma"]) {
    assert.equal(
      await menus.handleUpdate({ message: { chat, from, text } }, "tenant"),
      false,
    );
  }
  const oldButton = { text: "💬 Chatda buyurtma", callback_data: "cust:menu" };
  assert.equal(
    await menus.handleUpdate(
      {
        callback_query: {
          id: "old",
          data: "cust:menu",
          from,
          message: { chat, reply_markup: { inline_keyboard: [[oldButton]] } },
        },
      },
      "tenant",
    ),
    false,
  );
  assert.equal(calls.length, 0);
  assert.equal(
    await menus.handleUpdate(
      { message: { chat, from, text: "/miniapp" } },
      "tenant",
    ),
    true,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, "sendMessage");
  assert.match(
    JSON.stringify(calls[0]?.body),
    /https:\/\/example\.com\/telegram/,
  );
});

test("Widget pages the shared cart and routes live location to the same private chat", async () => {
  const customer = { id: "owner", name: "Test" };
  const longName = '🔥 "Taom" '.repeat(20);
  const items = Array.from({ length: 4 }, (_, index) => ({
    id: "line-" + index,
    product: { name: longName },
    variant: null,
    quantity: index + 1,
  }));
  const branches = Array.from({ length: 4 }, (_, index) => ({
    id: "branch-" + index,
    name: longName,
    deliveryEnabled: true,
    pickupEnabled: true,
    acceptsOrders: true,
    isOpen: true,
  }));
  const cached = new Map<string, unknown>();
  const changes: unknown[][] = [];
  const locations: unknown[][] = [];
  const checkout = new TelegramInteractiveCheckout(
    {
      customerAddress: {
        findMany: async () =>
          Array.from({ length: 3 }, (_, i) => ({
            id: String(i),
            label: longName,
          })),
      },
      tenantFeature: { findUnique: async () => ({ isEnabled: true }) },
    } as never,
    { listCustomerBranches: async () => branches } as never,
    {
      getCartWithItems: async () => ({ items }),
      calculateCartTotals: async () => ({ total: 35000 }),
      changeQuantity: async (...args: [string, string, string, number]) => {
        changes.push(args);
        items.splice(
          items.findIndex((item) => item.id === args[1]),
          1,
        );
        return true;
      },
    } as never,
    {} as never,
    {
      setJson: async (key: string, value: unknown) => cached.set(key, value),
      getJson: async (key: string) => cached.get(key) ?? null,
    } as never,
    {
      requestWidgetDeliveryLocation: async (...args: unknown[]) =>
        locations.push(args),
    } as never,
  );

  const first = await checkout.widgetAction("tenant", customer, "cart:0");
  assert.ok("view" in first && first.view && first.items);
  assert.equal(first.items.length, 3);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 1024);
  const second = await checkout.widgetAction("tenant", customer, "cart:1");
  assert.ok("view" in second && second.view && second.items);
  assert.equal(second.items.length, 1);
  await assert.rejects(
    checkout.widgetAction(
      "tenant",
      { id: "other", name: "Other" },
      "edit:" + second.view + ":0:remove",
    ),
  );
  const updated = await checkout.widgetAction(
    "tenant",
    customer,
    "edit:" + second.view + ":0:remove",
  );
  assert.deepEqual(changes, [["owner", "line-3", "remove", 4]]);
  assert.ok("page" in updated);
  assert.equal(updated.page, 0);
  await checkout.widgetAction(
    "tenant",
    customer,
    "location:" + first.view + ":1",
    "123",
  );
  assert.equal(locations.length, 1);
  assert.deepEqual(locations[0], [
    { chatId: "123" },
    customer,
    { id: "branch-1", name: longName, pickup: true, delivery: true },
  ]);
});

test("Widget location keeps the detected street when house and floor include a comma", async () => {
  let session: { step?: string; orderType?: string; address?: string } = {};
  const messages: {
    text: string;
    reply_markup?: { keyboard: { request_location?: boolean }[][] };
  }[] = [];
  const checkout = new TelegramCheckoutService(
    {} as never,
    {} as never,
    {
      renderCustomerScreen: async (
        _target: object,
        payload: (typeof messages)[number],
      ) => messages.push(payload),
      telegramRequest: async (
        _method: string,
        payload: (typeof messages)[number],
      ) => messages.push(payload),
    } as never,
    {
      getActiveCheckoutSession: async () => session,
      upsertCheckoutSession: async (
        _customer: string,
        _chat: string,
        draft: typeof session,
      ) => {
        session = { ...session, ...draft };
      },
    } as never,
    { getCartWithItems: async () => ({ items: [{ id: "item" }] }) } as never,
    {
      reverse: async () => ({ inCity: true, label: "Sergeli, Toshkent" }),
    } as never,
  );
  const customer = { id: "linked", name: "Test" } as never;
  const location = { latitude: 41.31, longitude: 69.25, accuracyMeters: 12 };
  const branch = { id: "sergeli", name: "Sergeli" };
  await checkout.requestWidgetDeliveryLocation(
    { chatId: "123" },
    customer,
    branch,
  );
  assert.equal(session.step, "ADDRESS");
  assert.equal(session.orderType, "DELIVERY");
  assert.equal(
    messages[0]?.reply_markup?.keyboard[0]?.[0]?.request_location,
    true,
  );

  await checkout.acceptDeliveryLocation("123", customer, location);
  await checkout.acceptDeliveryAddress("123", customer, "12, 2-qavat");
  assert.equal(session.step, "ADDRESS_CONFIRM");
  assert.match(messages.at(-1)?.text ?? "", /Sergeli, Toshkent, 12, 2-qavat/);
  assert.match(session.address ?? "", /"latitude":41.31/);

  await checkout.acceptDeliveryLocation("123", customer, location);
  await checkout.acceptDeliveryAddress(
    "123",
    customer,
    "Amir Temur ko‘chasi, 8",
  );
  assert.match(messages.at(-1)?.text ?? "", /Amir Temur ko‘chasi, 8/);
  assert.doesNotMatch(messages.at(-1)?.text ?? "", /Sergeli/);

  session.step = "SUMMARY";
  await assert.rejects(
    checkout.requestWidgetDeliveryLocation({ chatId: "123" }, customer, branch),
    /yakunlang/,
  );
});
