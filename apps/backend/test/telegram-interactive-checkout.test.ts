import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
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
        return (receipt = { order: { orderNumber: "TG-12", status: "NEW" } });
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
  assert.deepEqual(await checkout.confirm(customer, next.ref), order);
  assert.equal(placed, 1);
});

test("Private start and menu button expose Mini App even if Telegram does not accept the Widget", async (t) => {
  const variables = {
    TELEGRAM_MINI_APP_URL: "https://example.com/telegram",
    TELEGRAM_MENU_WIDGET_ENABLED: "false",
  };
  const before = Object.keys(variables).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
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
  const message = {
    chat: { id: 8, type: "private" },
    from: { id: 8 },
    text: "/start",
  };
  await menus.offerAfterStart({ message }, "tenant");
  assert.equal(
    await menus.handleUpdate(
      { message: { ...message, text: "🍽 Menyu" } },
      "tenant",
    ),
    true,
  );
  assert.equal(calls.length, 2);
  assert.ok(
    calls.every(
      ({ method, body }) =>
        method === "sendMessage" &&
        JSON.stringify(body).includes("https://example.com/telegram"),
    ),
  );
  await menus.offerAfterStart(
    { message: { ...message, chat: { id: 8, type: "group" } } },
    "tenant",
  );
  assert.equal(calls.length, 2);
});
