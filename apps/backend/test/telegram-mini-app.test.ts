import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { TelegramCartService } from "../src/modules/telegram/telegram-cart.service";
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

test("previously sent widgets reject old order actions without reading the catalog or mutating the cart", async () => {
  const sent: Array<{ method: string; body: unknown }> = [];
  const noUse = new Proxy({}, { get() { assert.fail("legacy widget reached an ordering dependency"); } });
  const service = new TelegramMiniAppService(noUse as never, noUse as never, {
    telegramRequest: async (method: string, body: unknown) => { sent.push({ method, body }); },
  } as never, noUse as never);
  const chat = { id: 42, type: "private" };
  for (const data of ["cart", "confirm:old", "prod:old", "quote:old", "edit:old", "p:old"]) {
    assert.equal(await service.handleUpdate({ widget_query: { id: data, chat, from: { id: 42 }, data } }), true);
  }
  assert.equal(sent.length, 6);
  for (const { method, body } of sent) {
    assert.equal(method, "answerWidgetQuery");
    const result = JSON.parse((body as { data: string }).data);
    assert.equal(result.accepted, false);
    assert.match(result.message, /Mini App.*\/menu/);
  }
  assert.equal(await service.handleUpdate({ widget_query: { id: "foreign", chat, from: { id: 43 }, data: "confirm:old" } }), false);
  assert.equal(await service.handleUpdate({ message: { chat, from: { id: 42 }, text: "/start" } }), false);
  assert.equal(sent.length, 6);
});

test("Signed Mini App selection uses the linked customer cart without exposing it to another tenant", async (t) => {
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
    category: { id: "burgers", name: "Burgerlar", code: "BURGERS",
      miniCategories: [{ id: "fixture-group", name: "Sinov guruhi", icon: "burger" }] },
    miniCategoryId: "fixture-group",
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
  assert.deepEqual(menu.categories, [row.category]);
  assert.deepEqual(product.category, { id: "burgers", name: "Burgerlar" });
  assert.equal(product.miniCategoryId, "fixture-group");
  const selection = {
    ...request, productId: row.id, revision: product.revision,
    variantId: "regular", quantity: 2,
    modifiers: [{ modifierId: "sauce", quantity: 2 }],
    operationKey: "abcdef012345",
  };
  await assert.rejects(service.addFromWeb({ ...selection, revision: "000000000000" }, "tenant"));
  const added = await service.addFromWeb(selection, "tenant");
  assert.equal(added.total, "58000");
  assert.equal((await service.menu(request, "tenant")).cart?.total, "58000");
  await assert.rejects(service.menu(request, "other-tenant"));
  assert.equal(answers.length, 0, "Mini App shopping never sends a widget callback");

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

  linked = false;
  assert.equal((await service.menu(request, "tenant")).cart, null);
  await assert.rejects(service.addFromWeb(selection, "tenant"));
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

test("Mini App profile only reads and updates the signed user's existing bot preference", async (t) => {
  const keys = ["TELEGRAM_MINI_APP_URL", "TELEGRAM_MENU_WIDGET_ENABLED", "TELEGRAM_BOT_TOKEN"] as const;
  const values = keys.map(key => process.env[key]);
  process.env.TELEGRAM_MINI_APP_URL = "https://menu.example.com/telegram";
  process.env.TELEGRAM_MENU_WIDGET_ENABLED = "true";
  process.env.TELEGRAM_BOT_TOKEN = "sample-bot-token";
  t.after(() => keys.forEach((key, i) => {
    const value = values[i];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }));
  const args = { initData: initData(Date.now()).toString() };
  let consent = false;
  let writes = 0;
  const db = {
    restaurantTenant: { findMany: async () => [{ id: "tenant-main" }] },
    $queryRaw: async (_strings: unknown, subject: Prisma.Sql) => {
      assert.deepEqual(subject.values, ["tenant-main", "42", "42"]);
      return [{ marketingOptIn: consent }];
    },
    $executeRaw: async (_strings: unknown, next: boolean, subject: Prisma.Sql, expected: boolean) => {
      assert.deepEqual(subject.values, ["tenant-main", "42", "42"]);
      if (expected !== consent) return 0;
      writes++;
      consent = next;
      return 1;
    },
  };
  const service = new TelegramMiniAppService(db as never, {} as never, {} as never);
  assert.deepEqual(await service.marketingPreference(args, "tenant-main"), { available: true, enabled: false });
  await assert.rejects(service.marketingPreference({ ...args, enabled: true }, "tenant-main"));
  await assert.rejects(service.marketingPreference({ ...args, enabled: true, expected: false, userId: "777" }, "tenant-main"));
  await assert.rejects(service.marketingPreference({ ...args, enabled: true, expected: false }, "other-tenant"));
  await assert.rejects(service.marketingPreference({ initData: "forged" }, "tenant-main"));
  assert.equal(writes, 0);
  assert.deepEqual(await service.marketingPreference({ ...args, enabled: true, expected: false }, "tenant-main"), { available: true, enabled: true });
  await assert.rejects(service.marketingPreference({ ...args, enabled: false, expected: false }, "tenant-main"));
  assert.deepEqual(await service.marketingPreference({ ...args, enabled: false, expected: true }, "tenant-main"), { available: true, enabled: false });
  assert.equal(writes, 2);
});

test("Mini App profile scopes a minimal, bounded read to the verified account and tenant", async (t) => {
  const values = {
    TELEGRAM_MINI_APP_URL: "https://menu.example.com/telegram",
    TELEGRAM_MENU_WIDGET_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: "sample-bot-token",
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  let reads = 0;
  let linked = true;
  const forbidden = new Proxy({}, { get() { assert.fail("Profile touched checkout, cart or bot APIs"); } });
  const service = new TelegramMiniAppService({
    restaurantTenant: { findMany: async () => [{ id: "tenant" }] },
    customer: {
      findUnique: async ({ where, select }: Prisma.CustomerFindUniqueArgs) => {
        reads++;
        assert.deepEqual(where, { tenantId_telegramUserId: { tenantId: "tenant", telegramUserId: "42" } });
        assert.deepEqual(Object.keys(select ?? {}), ["name", "phone", "addresses", "favorites"]);
        assert.deepEqual(select?.addresses, {
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: 8,
          select: { id: true, label: true, location: true },
        });
        assert.match(JSON.stringify(select?.favorites), /"tenantId":"tenant"/);
        assert.match(JSON.stringify(select?.favorites), /"take":8/);
        return linked ? {
          name: "Guest",
          phone: "+998901234567",
          addresses: [{ id: "home", label: "Home", location: { address: "Street", latitude: 41, longitude: 69, landmark: "Note" } }],
          favorites: [{ productId: "product", product: { name: "Lavash" } }],
        } : null;
      },
    },
  } as never, forbidden as never, forbidden as never, forbidden as never);
  const init = initData(Date.now()).toString();
  await assert.rejects(service.profile({ initData: init }, "foreign"));
  await assert.rejects(service.profile({ initData: "invalid" }, "tenant"));
  assert.equal(reads, 0);
  assert.deepEqual(await service.profile({ initData: init, customerId: "another-customer" }, "tenant"), {
    name: "Guest",
    phone: "+998901234567",
    addresses: [{ id: "home", label: "Home", address: "Street" }],
    favorites: [{ id: "product", name: "Lavash" }],
  });
  linked = false;
  assert.equal(await service.profile({ initData: init }, "tenant"), null);
  assert.equal(reads, 2);
});
