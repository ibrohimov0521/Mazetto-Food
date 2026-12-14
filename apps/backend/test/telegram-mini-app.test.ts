import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { TelegramCartService } from "../src/modules/telegram/telegram-cart.service";
import { TelegramCustomerApiError } from "../src/modules/telegram/telegram-customer-screen.service";
import { buildTelegramMenuWidget } from "../src/modules/telegram/telegram-menu-widget";
import {
  TelegramMiniAppService,
  validateTelegramMiniAppUser,
} from "../src/modules/telegram/telegram-mini-app.service";

function initData(now: number, userId = 42) {
  const data = new URLSearchParams({
    user: JSON.stringify({ id: userId, first_name: "Test" }),
    auth_date: String(Math.floor(now / 1000)),
    query_id: "sample-query",
  });
  data.sort();
  const key = createHmac("sha256", "WebAppData")
    .update("sample-bot-token")
    .digest();
  const hash = createHmac("sha256", key)
    .update([...data].map(([key, value]) => key + "=" + value).join("\n"))
    .digest("hex");
  data.set("hash", hash);
  return data;
}

test("Mini App accepts signed identity and rejects stale, duplicated, or changed data", () => {
  const now = Date.now();
  const signed = initData(now);
  assert.equal(
    validateTelegramMiniAppUser(signed.toString(), "sample-bot-token", now),
    "42",
  );
  assert.throws(() =>
    validateTelegramMiniAppUser(signed.toString(), "wrong-token", now),
  );
  assert.throws(() =>
    validateTelegramMiniAppUser(
      signed.toString(),
      "sample-bot-token",
      now + 3_601_000,
    ),
  );
  assert.throws(() =>
    validateTelegramMiniAppUser(
      signed.toString() + "&auth_date=0",
      "sample-bot-token",
      now,
    ),
  );
  signed.set("user", JSON.stringify({ id: 43 }));
  assert.throws(() =>
    validateTelegramMiniAppUser(signed.toString(), "sample-bot-token", now),
  );
});

test("Widget embeds product names as text and fits the Telegram message budget", () => {
  const html = buildTelegramMenuWidget([
    {
      id: "product-id",
      revision: "abcdef012345",
      name: "</script><script>alert(1)</script>",
      price: 25000,
      variants: [{ name: "Standart", price: 25000 }],
      modifiers: [{ name: "Sous", price: 2000, min: 0, max: 2 }],
    },
  ]);
  assert.ok(html);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /\\u003c\/script>/);
  assert.match(html, /widget\.request\(request\)/);
});

test("Chatda buyurtma sends a Widget and keeps the text and web entry points distinct", async (t) => {
  const saved = process.env.TELEGRAM_MINI_APP_URL;
  const savedFlag = process.env.TELEGRAM_MENU_WIDGET_ENABLED;
  process.env.TELEGRAM_MINI_APP_URL = "https://menu.example.com/telegram";
  process.env.TELEGRAM_MENU_WIDGET_ENABLED = "true";
  t.after(() => {
    if (saved === undefined) delete process.env.TELEGRAM_MINI_APP_URL;
    else process.env.TELEGRAM_MINI_APP_URL = saved;
    if (savedFlag === undefined)
      delete process.env.TELEGRAM_MENU_WIDGET_ENABLED;
    else process.env.TELEGRAM_MENU_WIDGET_ENABLED = savedFlag;
  });

  const codes = [
    "CLASSIC_BURGER",
    "CLASSIC_LAVASH",
    "FRESH_HOT_DOG",
    "NUGGETS",
    "DONER_PLATE",
  ];
  const rows = codes.map((code, index) => ({
    code,
    id: "p" + index,
    name: code,
    sellingPrice: new Prisma.Decimal(24_000),
    category: { id: "demo", name: "Demo" },
    imageUrl: null,
    variants: [],
    modifiers: [],
  }));
  const sent: Array<{
    method: string;
    body: { html?: string; reply_markup?: { inline_keyboard: object[][] } };
  }> = [];
  let rejectWidget = false;
  const warn = t.mock.method(Logger.prototype, "warn", () => {});
  const traceMarker = "PRIVATE_PAYLOAD_MARKER";
  const service = new TelegramMiniAppService(
    { product: { findMany: async () => rows } } as never,
    {} as never,
    {
      telegramRequest: async (
        method: string,
        body: (typeof sent)[number]["body"],
      ) => {
        sent.push({ method, body });
        if (rejectWidget && method === "sendWidget")
          throw new TelegramCustomerApiError(
            method,
            400,
            JSON.stringify({
              ok: false,
              description: "INPUT_MEDIA_WIDGET_HTML_INVALID " + traceMarker,
            }),
          );
      },
    } as never,
  );
  const chat = { id: 42, type: "private" };
  const from = { id: 42 };
  assert.equal(
    await service.handleUpdate(
      { message: { chat, from, text: "🍽 Chatda buyurtma" } },
      "tenant",
    ),
    true,
  );
  assert.equal(sent[0]?.method, "sendWidget");
  const message = sent[0]?.body;
  assert.ok(message?.html);
  assert.ok(deflateSync(message.html, { level: 9 }).length <= 4096);
  for (const code of codes) assert.ok(message.html.includes(code));
  assert.deepEqual(message.reply_markup?.inline_keyboard, [
    [
      {
        text: "Mini App · To‘liq menyu",
        web_app: { url: "https://menu.example.com/telegram" },
      },
    ],
    [{ text: "Matnli menyu", callback_data: "cust:menu" }],
  ]);

  const legacyButton = {
    text: "💬 Chatda buyurtma",
    callback_data: "cust:menu",
  };
  const callback_query = {
    id: "callback",
    from,
    data: "cust:menu",
    message: { chat, reply_markup: { inline_keyboard: [[legacyButton]] } },
  };
  assert.equal(await service.handleUpdate({ callback_query }, "tenant"), true);
  assert.deepEqual(
    sent.slice(1).map(({ method }) => method),
    ["answerCallbackQuery", "sendWidget"],
  );
  assert.equal(
    await service.handleUpdate(
      {
        callback_query: { ...callback_query, from: { id: 43 } },
      },
      "tenant",
    ),
    false,
  );
  assert.equal(
    await service.handleUpdate(
      {
        callback_query: {
          ...callback_query,
          message: { chat, reply_markup: message.reply_markup },
        },
      },
      "tenant",
    ),
    false,
  );

  rejectWidget = true;
  await service.handleUpdate(
    { message: { chat, from, text: "🍽 Menyu" } },
    "tenant",
  );
  assert.deepEqual(
    sent.slice(-2).map(({ method }) => method),
    ["sendWidget", "sendMessage"],
  );
  const warning = String(warn.mock.calls[0]?.arguments[0]);
  assert.match(warning, /HTTP 400 INPUT_MEDIA_WIDGET_HTML_INVALID/);
  assert.doesNotMatch(warning, new RegExp(traceMarker));
});

test("Widget selection and Mini App use the same linked customer's cart", async (t) => {
  const previousUrl = process.env.TELEGRAM_MINI_APP_URL;
  const previousFlag = process.env.TELEGRAM_MENU_WIDGET_ENABLED;
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_MINI_APP_URL = "https://menu.example.com/telegram";
  process.env.TELEGRAM_MENU_WIDGET_ENABLED = "true";
  process.env.TELEGRAM_BOT_TOKEN = "sample-bot-token";
  t.after(() => {
    for (const [key, value] of Object.entries({
      TELEGRAM_MINI_APP_URL: previousUrl,
      TELEGRAM_MENU_WIDGET_ENABLED: previousFlag,
      TELEGRAM_BOT_TOKEN: previousToken,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const row = {
    id: "qwertyuiopasdfghjklzxcvbnm",
    code: "CLASSIC_BURGER",
    name: "Burger",
    imageUrl: null,
    sellingPrice: new Prisma.Decimal(25000),
    category: { id: "burgers", name: "Burgerlar" },
    variants: [
      { id: "regular", name: "Oddiy", sellingPrice: new Prisma.Decimal(25000) },
    ],
    modifiers: [
      {
        modifierId: "sauce",
        minSelect: 0,
        maxSelect: 2,
        modifier: { name: "Sous", price: new Prisma.Decimal(2000) },
      },
    ],
  };
  let linked = true;
  let cartItem: {
    id: string;
    quantity: number;
    product: { name: string };
    variant: { name: string };
  } | null = null;
  const answers: Array<{ method: string; payload: { data?: string } }> = [];
  const service = new TelegramMiniAppService(
    {
      restaurantTenant: { findMany: async () => [{ id: "tenant" }] },
      customer: {
        findUnique: async (args: {
          where: {
            tenantId_telegramUserId: {
              tenantId: string;
              telegramUserId: string;
            };
          };
        }) => {
          assert.deepEqual(args.where.tenantId_telegramUserId, {
            tenantId: "tenant",
            telegramUserId: "42",
          });
          return linked ? { id: "customer" } : null;
        },
      },
      product: { findMany: async () => [row], findFirst: async () => row },
    } as never,
    {
      addCartItem: async (
        customer: string,
        product: string,
        variant: string,
        quantity: number,
        extras: unknown,
      ) => {
        assert.equal(customer, "customer");
        assert.equal(product, row.id);
        assert.equal(variant, "regular");
        assert.deepEqual(extras, [{ modifierId: "sauce", quantity: 2 }]);
        cartItem = {
          id: "line",
          quantity,
          product: { name: "Burger" },
          variant: { name: "Oddiy" },
        };
      },
      changeQuantity: async (
        customer: string,
        itemId: string,
        action: string,
        expected: number,
      ) => {
        assert.equal(customer, "customer");
        assert.equal(itemId, "line");
        assert.equal(action, "remove");
        if (cartItem?.quantity !== expected) return false;
        cartItem = null;
        return true;
      },
      getCartWithItems: async () => ({ items: cartItem ? [cartItem] : [] }),
      calculateCartTotals: async () => ({
        total: cartItem ? 58000 : 0,
        details: cartItem ? [{ ...cartItem, name: "Burger", variant: "Oddiy" }] : [],
      }),
    } as never,
    {
      telegramRequest: async (method: string, payload: { data?: string }) => {
        answers.push({ method, payload });
      },
    } as never,
  );

  const request = { initData: initData(Date.now()).toString() };
  const menu = await service.menu(request, "tenant");
  assert.equal(menu.cart?.total, "0");
  const product = menu.products[0]!;
  const query = {
    id: "widget-query",
    chat: { id: 42, type: "private" },
    from: { id: 42 },
    data: [
      row.id,
      product.revision.slice(0, 8),
      0,
      2,
      "02",
      "abcdef012345",
    ].join(":"),
  };

  assert.equal(
    await service.handleUpdate(
      { widget_query: { ...query, type: { type: "data" } } },
      "tenant",
    ),
    true,
  );
  assert.equal(answers[0]?.method, "answerWidgetQuery");
  assert.equal(JSON.parse(answers[0]?.payload.data ?? "{}").accepted, true);
  assert.equal((await service.menu(request, "tenant")).cart?.total, "58000");
  await assert.rejects(service.menu(request, "other-tenant"));

  const invalid = {
    ...query,
    data: query.data.replace(product.revision.slice(0, 8), "00000000"),
  };
  await service.handleUpdate({ widget_query: invalid }, "tenant");
  assert.equal(JSON.parse(answers[1]?.payload.data ?? "{}").accepted, false);

  const remove = {
    ...request,
    itemId: "line",
    operation: "remove",
    expected: 2,
  };
  await assert.rejects(
    service.changeQuantity({ ...remove, initData: "forged" }, "tenant"),
  );
  assert.equal((await service.menu(request, "tenant")).cart?.items.length, 1);
  assert.deepEqual(await service.changeQuantity(remove, "tenant"), {
    total: "0",
    items: [],
    changed: true,
  });
  assert.equal((await service.changeQuantity(remove, "tenant")).changed, false);

  assert.equal(
    await service.handleUpdate({ widget_query: query }, "tenant"),
    true,
  );
  assert.equal(JSON.parse(answers.at(-1)?.payload.data ?? "{}").accepted, true);
  assert.equal(
    await service.handleUpdate(
      {
        widget_query: { ...query, type: { type: "sent_transaction" } },
      },
      "tenant",
    ),
    false,
  );

  linked = false;
  assert.equal((await service.menu(request, "tenant")).cart, null);
  await assert.rejects(service.addFromWeb(request, "tenant"));
});

test("Cart insertion accepts a repeated operation once and rejects changed data for the same key", async () => {
  const records = new Map<string, { requestHash: string }>();
  let writes = 0;
  let checkoutStarted = false;
  const tx = {
    telegramCheckoutSession: {
      findFirst: async () => (checkoutStarted ? { id: "summary" } : null),
    },
    idempotencyRequest: {
      findUnique: async ({
        where,
      }: {
        where: { scope_key: { key: string } };
      }) => records.get(where.scope_key.key),
      create: async ({
        data,
      }: {
        data: { key: string; requestHash: string };
      }) => records.set(data.key, data),
    },
    cartItem: {
      findMany: async () => [],
      create: async () => {
        writes++;
      },
    },
  };
  const cart = new TelegramCartService(
    {
      $transaction: async (run: (input: typeof tx) => Promise<void>) => run(tx),
    } as never,
    {} as never,
  );
  cart.lockTelegramCart = async () => undefined;
  cart.lockCartLine = async () => undefined;
  cart.getOrCreateCartForTransaction = async () => ({ id: "cart" });

  const key = { key: "retry-operation", requestHash: "first" };
  await cart.addCartItem("customer", "burger", null, 1, [], key);
  await cart.addCartItem("customer", "burger", null, 1, [], key);
  await assert.rejects(
    cart.addCartItem("customer", "burger", null, 2, [], {
      ...key,
      requestHash: "second",
    }),
  );
  checkoutStarted = true;
  await assert.rejects(
    cart.addCartItem("customer", "burger", null, 1, [], {
      ...key,
      key: "other-operation",
    }),
  );
  assert.equal(writes, 1);
});
