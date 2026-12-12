import assert from "node:assert/strict";
import test from "node:test";
import { KitchenTicketStatus, OrderStatus } from "@prisma/client";
import { TelegramStaffService } from "../src/modules/telegram/telegram-staff.service";

test("staff panel sends one valid inline keyboard for a cashier who also runs the kitchen", async () => {
  const previousToken = process.env.TELEGRAM_STAFF_BOT_TOKEN;
  process.env.TELEGRAM_STAFF_BOT_TOKEN = "test-token";
  const payloads: Array<{ reply_markup?: Record<string, unknown> }> = [];

  try {
    const service = new TelegramStaffService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        renderWithToken: async (_token: string, _target: unknown, payload: { reply_markup?: Record<string, unknown> }) => {
          payloads.push(payload);
        },
      } as never,
    );
    await (service as unknown as {
      sendStaffPanel(chatId: string, staff: unknown): Promise<void>;
    }).sendStaffPanel("chat-1", {
      displayName: "Xodim",
      user: { roles: ["CASHIER", "KITCHEN"] },
    });

    const markup = payloads[0]?.reply_markup;
    assert.ok(markup);
    assert.deepEqual(Object.keys(markup), ["inline_keyboard"]);
    assert.deepEqual(
      (markup.inline_keyboard as Array<Array<{ text: string }>>).map((row) => row[0]?.text),
      ["🍳 Oshxona buyurtmalari", "💵 Kassa", "🔄 Yangilash"],
    );
  } finally {
    if (previousToken === undefined) delete process.env.TELEGRAM_STAFF_BOT_TOKEN;
    else process.env.TELEGRAM_STAFF_BOT_TOKEN = previousToken;
  }
});

test("kitchen buttons name the action and bind it to the displayed ticket status", async () => {
  const previousToken = process.env.TELEGRAM_STAFF_BOT_TOKEN;
  process.env.TELEGRAM_STAFF_BOT_TOKEN = "test-token";
  const payloads: Array<{ reply_markup?: { inline_keyboard?: Array<Array<{ text: string; callback_data: string }>> } }> = [];
  const statuses = [
    KitchenTicketStatus.NEW,
    KitchenTicketStatus.ACCEPTED,
    KitchenTicketStatus.COOKING,
    KitchenTicketStatus.READY,
  ];

  try {
    const service = new TelegramStaffService(
      {} as never,
      {} as never,
      { listOrders: async () => statuses.map((status, index) => ({
        id: `ticket-${index}`,
        status,
        ticketNumber: index + 1,
        items: [],
      })) } as never,
      {} as never,
      {} as never,
      { renderWithToken: async (_token: string, _target: unknown, payload: typeof payloads[number]) => {
        payloads.push(payload);
      } } as never,
    );
    await (service as unknown as {
      sendKitchenOrders(chatId: string, staff: unknown): Promise<void>;
    }).sendKitchenOrders("chat-1", { user: { roles: ["KITCHEN"], employeeId: "employee-1" } });

    const buttons = payloads[0]?.reply_markup?.inline_keyboard?.map((row) => row[0]);
    assert.deepEqual(buttons?.slice(0, 4), [
      { text: "✅ Qabul qilish #1", callback_data: "s:kt:ticket-0:NEW" },
      { text: "📦 Tayyor #2", callback_data: "s:kt:ticket-1:ACCEPTED" },
      { text: "📦 Tayyor #3", callback_data: "s:kt:ticket-2:COOKING" },
      { text: "✅ Topshirish #4", callback_data: "s:kt:ticket-3:READY" },
    ]);
  } finally {
    if (previousToken === undefined) delete process.env.TELEGRAM_STAFF_BOT_TOKEN;
    else process.env.TELEGRAM_STAFF_BOT_TOKEN = previousToken;
  }
});

test("old kitchen buttons refresh the queue without advancing a newer ticket state", async () => {
  const previousToken = process.env.TELEGRAM_STAFF_BOT_TOKEN;
  process.env.TELEGRAM_STAFF_BOT_TOKEN = "test-token";
  let completed = 0;
  let refreshed = 0;
  const staff = { user: { roles: ["KITCHEN"], employeeId: "employee-1" } };

  try {
    const service = new TelegramStaffService(
      {} as never,
      {} as never,
      {
        getTicket: async () => ({ status: KitchenTicketStatus.READY }),
        listOrders: async () => [],
        completeTicket: async () => { completed += 1; },
      } as never,
      {} as never,
      {} as never,
      { renderWithToken: async () => { refreshed += 1; } } as never,
    );
    const kitchen = service as unknown as {
      changeKitchenTicket(chatId: string, staff: unknown, ticketId: string, action: string): Promise<void>;
    };
    await kitchen.changeKitchenTicket("chat-1", staff, "ticket-1", "n");
    await kitchen.changeKitchenTicket("chat-1", staff, "ticket-1", KitchenTicketStatus.NEW);
    assert.equal(completed, 0);
    assert.equal(refreshed, 2);

    await kitchen.changeKitchenTicket("chat-1", staff, "ticket-1", KitchenTicketStatus.READY);
    assert.equal(completed, 1);
    assert.equal(refreshed, 3);
  } finally {
    if (previousToken === undefined) delete process.env.TELEGRAM_STAFF_BOT_TOKEN;
    else process.env.TELEGRAM_STAFF_BOT_TOKEN = previousToken;
  }
});
test("management panel uses only the tenant's Tashkent-day data", async () => {
  const previousToken = process.env.TELEGRAM_STAFF_BOT_TOKEN;
  process.env.TELEGRAM_STAFF_BOT_TOKEN = "test-token";
  const payloads: Array<{ text?: string }> = [];
  let orderWhere: Record<string, unknown> | undefined;
  let employeeWhere: Record<string, unknown> | undefined;

  try {
    const service = new TelegramStaffService(
      {
        restaurantTenant: {
          findFirst: async ({ where }: { where: { id: string } }) => ({
            id: where.id,
          }),
        },
        order: {
          count: async ({ where }: { where: Record<string, unknown> }) => {
            orderWhere = where;
            return 4;
          },
        },
        employee: {
          count: async ({ where }: { where: Record<string, unknown> }) => {
            employeeWhere = where;
            return 2;
          },
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        renderWithToken: async (
          _token: string,
          _target: unknown,
          payload: { text?: string },
        ) => {
          payloads.push(payload);
        },
      } as never,
    );
    await (
      service as unknown as {
        sendManagementPanel(chatId: string, staff: unknown): Promise<void>;
      }
    ).sendManagementPanel("chat-1", {
      user: {
        id: "admin-a",
        tenantId: "tenant-a",
        membershipId: "membership-a",
        isGlobalScope: true,
        roles: ["ADMIN"],
      },
    });

    assert.deepEqual(
      (orderWhere?.branch as Record<string, unknown>),
      { tenantId: "tenant-a" },
    );
    assert.deepEqual(
      (employeeWhere?.branch as Record<string, unknown>),
      { tenantId: "tenant-a" },
    );
    const createdAt = orderWhere?.createdAt as { gte: Date; lte: Date };
    assert.equal(createdAt.gte.getUTCHours(), 19);
    assert.equal(createdAt.lte.getUTCHours(), 18);
    assert.equal(
      createdAt.lte.getTime() - createdAt.gte.getTime(),
      24 * 60 * 60 * 1000 - 1,
    );
    assert.match(payloads[0]?.text ?? "", /Bugungi buyurtmalar: <b>4<\/b>/);
  } finally {
    if (previousToken === undefined) delete process.env.TELEGRAM_STAFF_BOT_TOKEN;
    else process.env.TELEGRAM_STAFF_BOT_TOKEN = previousToken;
  }
});


test("courier departure is hidden until the kitchen hands over", () => {
  const service = new TelegramStaffService(
    {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
  ) as unknown as {
    courierActionRows(order: unknown): Array<Array<{ text: string; callback_data: string }>>;
  };
  assert.deepEqual(service.courierActionRows({
    id: "delivery-1", order: { status: OrderStatus.READY, awaitingKitchenHandoff: true },
  }), []);
  assert.match(service.courierActionRows({
    id: "delivery-1", order: { status: OrderStatus.READY, awaitingKitchenHandoff: false },
  })[0]![0]!.callback_data, /:SERVED$/);
  assert.match(service.courierActionRows({
    id: "delivery-1", order: { status: OrderStatus.SERVED },
  })[0]![0]!.callback_data, /:COMPLETED$/);
});
