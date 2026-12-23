import { RedisCacheService } from "../src/cache/redis-cache.service";
import { TelegramInteractiveCheckout } from "../src/modules/telegram/telegram-interactive-checkout.service";
import { JwtService } from "@nestjs/jwt";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";
import {
  CustomerOrderType,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderSource,
  OrderStatus,
  Prisma,
  StockMovementType,
} from "@prisma/client";
import * as assert from "node:assert/strict";
import { BranchesService } from "../src/modules/branches/branches.service";
import { CustomerOrderEngineService } from "../src/modules/customers/customer-order-engine.service";
import { CustomerCourierService } from "../src/modules/customers/customer-courier.service";
import { CourierTrackingService } from "../src/modules/customers/courier-tracking.service";
import { todayTashkentRange } from "../src/modules/customers/customer-shared";
import { CustomersService } from "../src/modules/customers/customers.service";
import { CourierOrderStatus } from "../src/modules/customers/dto/list-customers.dto";
import {
  OnlineOrderTypeDto,
  OnlinePaymentMethodDto,
} from "../src/modules/customers/dto/customer.dto";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { KitchenService } from "../src/modules/kitchen/kitchen.service";
import { NotificationOutboxWorker } from "../src/modules/notifications/notification-outbox.worker";
import { OrdersService } from "../src/modules/orders/orders.service";
import { PosOrderStatus } from "../src/modules/orders/dto/order-status.dto";
import { ORDER_EVENTS } from "../src/modules/orders/order-events";
import { PaymentsService } from "../src/modules/payments/payments.service";
import { ReceiptsService } from "../src/modules/receipts/receipts.service";
import { PrintersService } from "../src/modules/printers/printers.service";
import { TelegramCustomerAuthService } from "../src/modules/telegram/telegram-customer-auth.service";
import { TelegramCustomerOrderingService } from "../src/modules/telegram/telegram-customer-ordering.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { loadEnvironmentFile } from "../src/config/env";
import { createSettingsStub } from "./settings-stub";
import { IdempotencyService } from "../src/common/idempotency/idempotency.service";
import { TelegramCustomerScreenService } from "../src/modules/telegram/telegram-customer-screen.service";
import { TelegramCheckoutSessionService } from "../src/modules/telegram/telegram-checkout-session.service";
import { TelegramCartService } from "../src/modules/telegram/telegram-cart.service";
import { TelegramCheckoutService } from "../src/modules/telegram/telegram-checkout.service";
import { TelegramCustomerOrderHistoryService } from "../src/modules/telegram/telegram-customer-order-history.service";

// Skriptlar `tsx` ostida ishlaydi va `.env` ni o'zi yuklamaydi — Nest
// bootstrap'i bu yerda ishtirok etmaydi (7-bosqich Q3.1).
loadEnvironmentFile();

type SentTelegramPayload = {
  chat_id: string;
  text?: string;
  reply_markup?: {
    inline_keyboard?: { text: string; callback_data: string }[][];
    keyboard?: string[][];
  };
};

function tashkentDateKey(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tashkent",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function shiftTashkentDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const sentTelegramPayloads: SentTelegramPayload[] = [];

globalThis.fetch = (async (
  _url: string | URL | Request,
  init?: RequestInit,
) => {
  sentTelegramPayloads.push(
    JSON.parse(String(init?.body)) as SentTelegramPayload,
  );
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}) as typeof fetch;

async function main(): Promise<void> {
  assertIsolatedDatabase();
  process.env.TELEGRAM_BOT_TOKEN = "step8-mock-telegram-token";
  delete process.env.TELEGRAM_STAFF_CHAT_ID;

  const prisma = new PrismaService();
  await prisma.$connect();

  try {
    const services = createServices(prisma);
    const fixture = await createFixture(prisma);
    const initialCounts = await orderGraphCounts(prisma);
    await proveManualStockMovementLedger(
      prisma,
      services.inventoryService,
      fixture,
    );
    await proveCancellationStockBehavior(
      prisma,
      services.ordersService,
      services.orderEngine,
      fixture,
    );

    const webOrder = await createWebOrder(services.orderEngine, fixture);
    await proveOrderGraph(prisma, webOrder.customerOrder.id, {
      customerId: fixture.webCustomer.id,
      branchId: fixture.branch.id,
      source: OrderSource.WEB,
      expectedDeliveryFee: new Prisma.Decimal(0),
      expectedSubtotal: fixture.expectedConfigurableTotal,
      expectedTotal: fixture.expectedConfigurableTotal,
      expectedModifierName: fixture.modifier.name,
    });
    const webPickupId = webOrder.customerOrder.orderId;
    await proveOnlineReceiptAtAcceptance(prisma, fixture, webPickupId, "TAKEAWAY");
    // Simulate a legacy CONFIRMED delivery (kitchen receipt only) with an
    // isolated rollback. Re-confirming it must not enqueue a historical slip.
    const rollBackLegacyProof = new Error("rollback confirmed delivery fixture");
    await assert.rejects(prisma.$transaction(async (tx) => {
      const orderId = webPickupId;
      // The receipt FK cascades its print job. These test-only writes are
      // rolled back so the real pickup slip remains queued.
      assert.equal((await tx.receipt.deleteMany({
        where: { orderId, documentType: "ORDER_SLIP" },
      })).count, 1);
      await tx.order.update({ where: { id: orderId }, data: { type: "DELIVERY" } });
      await services.ordersService.confirmOrderForPreparation(tx, { orderId });
      assert.deepEqual((await tx.receipt.findMany({
        where: { orderId }, select: { documentType: true },
      })).map(({ documentType }) => documentType), ["KITCHEN"]);
      throw rollBackLegacyProof;
    }), (error) => error === rollBackLegacyProof);
    await proveOnlineReceiptAtAcceptance(prisma, fixture, webPickupId, "TAKEAWAY");

    const queuedNotification = await prisma.notificationOutbox.findFirstOrThrow(
      {
        where: {
          tenantId: fixture.branch.tenantId,
          orderId: webOrder.customerOrder.orderId,
        },
      },
    );
    const mockDeliveries: Array<{ orderId: string; tenantId: string }> = [];
    const notificationWorker = new NotificationOutboxWorker(prisma, {
      deliverOutboxNewOrder: async (orderId: string, tenantId: string) => {
        mockDeliveries.push({ orderId, tenantId });
        return "sent";
      },
      deliverOutboxCustomerStatus: async () => "sent",
      deliverOutboxStaffStatusRefresh: async () => "sent",
    } as never);
    const dueNotificationCount = await prisma.notificationOutbox.count({
      where: { status: "PENDING", scheduledAt: { lte: new Date() } },
    });
    for (let pass = 0; pass < dueNotificationCount; pass += 1) {
      await notificationWorker.dispatchPending();
      const current = await prisma.notificationOutbox.findUniqueOrThrow({
        where: { id: queuedNotification.id },
        select: { status: true },
      });
      if (current.status === "DELIVERED") break;
    }
    assert.equal(
      mockDeliveries.filter(
        ({ orderId }) => orderId === webOrder.customerOrder.orderId,
      ).length,
      1,
      "worker must deliver the target order once even when earlier queue items exist",
    );
    assert.ok(
      mockDeliveries.every(
        ({ tenantId }) => tenantId === fixture.branch.tenantId,
      ),
      "worker deliveries must remain tenant-scoped",
    );
    const deliveredNotification =
      await prisma.notificationOutbox.findUniqueOrThrow({
        where: { id: queuedNotification.id },
      });
    assert.equal(deliveredNotification.status, "DELIVERED");
    assert.ok(deliveredNotification.deliveredAt instanceof Date);

    await proveOrderCashStockPrint(
      prisma,
      services.paymentsService,
      services.ordersService,
      fixture,
      webOrder.customerOrder.id,
    );
    await provePosDineInPayLaterSettlement(
      prisma,
      services.ordersService,
      services.paymentsService,
      services.kitchenService,
      fixture,
    );

    const deliveryOrder = await createDeliveryWebOrder(
      services.orderEngine,
      fixture,
    );
    await proveOrderGraph(prisma, deliveryOrder.customerOrder.id, {
      customerId: fixture.webCustomer.id,
      branchId: fixture.branch.id,
      source: OrderSource.WEB,
      expectedDeliveryFee: deliveryOrder.serverDeliveryFee,
      expectedSubtotal: fixture.expectedConfigurableTotal,
      expectedTotal: deliveryOrder.serverTotal,
      expectedModifierName: fixture.modifier.name,
    });
    const deliveryId = deliveryOrder.customerOrder.orderId;
    await proveOnlineReceiptAtAcceptance(prisma, fixture, deliveryId, "DELIVERY");
    const webDeliveryReplay = await services.orderEngine.createOnlineOrder(fixture.webCustomer.id, deliveryOrder.dto);
    assert.equal(webDeliveryReplay.customerOrder.orderId, deliveryId);
    await proveOnlineReceiptAtAcceptance(prisma, fixture, deliveryId, "DELIVERY");
    const beforeMidnight = new Date(todayTashkentRange().start.getTime() - 60_000);
    const overnight = await prisma.order.update({
      where: { id: deliveryId },
      data: { createdAt: beforeMidnight, servedById: fixture.employee.id },
      select: { orderNumber: true },
    });
    const courier = new CustomerCourierService(
      prisma, services.kitchenService, services.paymentsService,
    );
    const overnightQueue = await courier.listCourierDeliveryOrders(
      { limit: 51, offset: 0, search: overnight.orderNumber, queue: "waiting" },
      {
        id: fixture.employee.id,
        employeeId: fixture.employee.id,
        branchId: fixture.branch.id,
        roles: ["COURIER"],
        permissions: ["COURIER_DELIVERY_VIEW"],
      },
    );
    assert.ok(
      overnightQueue.some((record) => record.id === deliveryOrder.customerOrder.id),
      "the database-backed courier search must return an active order from before midnight",
    );
    await proveCourierTracking(prisma, fixture, deliveryOrder.customerOrder.id, deliveryId);
    await proveUnsupportedCustomerPayments(
      services.orderEngine,
      prisma,
      fixture,
    );

    const telegramDeliveryDto = {
      ...deliveryOrder.dto,
      idempotencyKey: "step8-telegram-delivery-" + fixture.runId,
      name: fixture.telegramCustomer.name,
    };
    const telegramDelivery = await services.orderEngine.createOnlineOrder(
      fixture.telegramCustomer.id, telegramDeliveryDto, { source: OrderSource.TELEGRAM },
    );
    const telegramDeliveryId = telegramDelivery.customerOrder.orderId;
    const telegramReplay = await services.orderEngine.createOnlineOrder(
      fixture.telegramCustomer.id, telegramDeliveryDto, { source: OrderSource.TELEGRAM },
    );
    assert.equal(telegramReplay.customerOrder.orderId, telegramDeliveryId);
    const initialTelegramStatuses = await prisma.notificationOutbox.findMany({
      where: { orderId: telegramDeliveryId, kind: "customer_status" },
      select: { dedupeKey: true, payload: true },
    });
    assert.deepEqual(initialTelegramStatuses, [{
      dedupeKey: `customer_status:created:${telegramDeliveryId}`,
      payload: { status: OrderStatus.CONFIRMED },
    }], "Mini App places one initial chat status even when confirmation is replayed");
    await proveOnlineReceiptAtAcceptance(prisma, fixture, telegramDeliveryId, "DELIVERY");

    // Start from an already dispatched fixture; the actual courier completion
    // path must record payment but must not enqueue a second customer print.
    await prisma.order.update({
      where: { id: telegramDeliveryId },
      data: { status: OrderStatus.SERVED, servedById: fixture.employee.id },
    });
    await courier.updateCourierOrderStatus(
      telegramDelivery.customerOrder.id,
      { status: CourierOrderStatus.COMPLETED, paymentMethodCode: "CASH" },
      { id: fixture.staffUser.id, employeeId: fixture.employee.id, branchId: fixture.branch.id,
        roles: ["COURIER"], permissions: ["COURIER_DELIVERY_UPDATE"] },
    );
    const delivered = await prisma.order.findUniqueOrThrow({
      where: { id: telegramDeliveryId },
      include: { payments: true, receipts: { include: { printJobs: true } } },
    });
    assert.equal(delivered.paymentStatus, "PAID");
    assert.equal(delivered.payments.length, 1);
    assert.equal(delivered.receipts.find(({ documentType }) => documentType === "RECEIPT")?.printJobs.length, 0);
    assert.equal(delivered.receipts.find(({ documentType }) => documentType === "ORDER_SLIP")?.printJobs.length, 1);

    const afterWebCounts = await orderGraphCounts(prisma);
    await services.orderEngine.createOnlineOrder(
      fixture.webCustomer.id,
      webOrder.dto,
    );
    assert.deepEqual(
      await orderGraphCounts(prisma),
      afterWebCounts,
      "web idempotent retry must not create another order graph",
    );
    await provePendingAttemptWithExistingOrderRecovery(
      services.orderEngine,
      prisma,
      fixture,
      webOrder.customerOrder.id,
      webOrder.dto,
      afterWebCounts,
    );
    await proveStalePendingAttemptRetry(services.orderEngine, prisma, fixture);
    await proveActivePendingAttemptSafety(
      services.orderEngine,
      prisma,
      fixture,
    );

    await proveTelegramFlattenedCatalogFlow(
      prisma,
      services.telegramOrdering,
      fixture,
    );
    await proveTelegramCart(prisma, services.telegramOrdering, fixture);
    await proveTelegramCheckoutSession(
      prisma,
      services.telegramOrdering,
      fixture,
    );

    const initialConfirmation = telegramConfirmation(fixture.telegramCartId);
    const beforeTelegramConfirm = await orderGraphCounts(prisma);
    await services.telegramOrdering.handleCustomerCallback({
      id: "step8-confirm-a",
      message: { chat: { id: fixture.telegramChatId } },
      from: { id: fixture.telegramUserId },
      data: initialConfirmation,
    });
    const telegramOrder = await latestCustomerOrder(
      prisma,
      fixture.telegramCustomer.id,
    );
    await proveOrderGraph(prisma, telegramOrder.id, {
      customerId: fixture.telegramCustomer.id,
      branchId: fixture.branch.id,
      source: OrderSource.TELEGRAM,
      expectedDeliveryFee: new Prisma.Decimal(0),
      expectedSubtotal: fixture.expectedConfigurableTotal,
      expectedTotal: fixture.expectedConfigurableTotal,
      expectedModifierName: fixture.modifier.name,
    });

    await proveOnlineReceiptAtAcceptance(prisma, fixture, telegramOrder.orderId, "TAKEAWAY");
    const afterTelegramConfirm = await orderGraphCounts(prisma);
    assert.equal(
      afterTelegramConfirm.orders,
      beforeTelegramConfirm.orders + 1,
      "Telegram confirm must create exactly one order",
    );
    assert.equal(
      await prisma.cartItem.count({
        where: { cartId: fixture.telegramCartId },
      }),
      0,
      "Telegram cart items must be cleared after successful confirm",
    );
    assert.equal(
      await prisma.telegramCheckoutSession.count({
        where: {
          customerId: fixture.telegramCustomer.id,
          chatId: fixture.telegramChatId,
        },
      }),
      0,
      "Telegram checkout session must be cleared after successful confirm",
    );

    await services.telegramOrdering.handleCustomerCallback({
      id: "step8-stale-confirm",
      message: { chat: { id: fixture.telegramChatId } },
      from: { id: fixture.telegramUserId },
      data: initialConfirmation,
    });
    assert.deepEqual(
      await orderGraphCounts(prisma),
      afterTelegramConfirm,
      "stale Telegram confirm must not create another order graph",
    );

    await proveTelegramNewOrderAfterSuccess(
      prisma,
      services.telegramOrdering,
      fixture,
    );
    const afterPostSuccessNewOrder = await orderGraphCounts(prisma);

    const concurrentFixture = await createTelegramReadyCart(prisma, fixture);
    await proveTelegramCheckoutSession(prisma, services.telegramOrdering, fixture);
    const concurrentConfirmation = telegramConfirmation(concurrentFixture.cartId);
    await Promise.all([
      services.telegramOrdering.handleCustomerCallback({
        id: "step8-concurrent-1",
        message: { chat: { id: fixture.telegramChatId } },
        from: { id: fixture.telegramUserId },
        data: concurrentConfirmation,
      }),
      services.telegramOrdering.handleCustomerCallback({
        id: "step8-concurrent-2",
        message: { chat: { id: fixture.telegramChatId } },
        from: { id: fixture.telegramUserId },
        data: concurrentConfirmation,
      }),
    ]);
    const afterConcurrentConfirm = await orderGraphCounts(prisma);
    assert.equal(
      afterConcurrentConfirm.orders,
      afterPostSuccessNewOrder.orders + 1,
      "concurrent Telegram confirms must create one logical order only",
    );
    assert.equal(
      afterConcurrentConfirm.kitchenTickets,
      afterPostSuccessNewOrder.kitchenTickets + 1,
      "concurrent Telegram confirms must create one kitchen ticket only",
    );

    await proveInteractiveTelegramCheckout(prisma, services.orderEngine, fixture);
    await proveRollbackSafety(services.orderEngine, prisma, fixture);
    await proveParallelBranchCommerce(prisma, services, fixture);
    await proveHistoryAndOwnership(services.customersService, fixture, {
      webCustomerOrderId: webOrder.customerOrder.id,
      telegramCustomerOrderId: telegramOrder.id,
    });

    assert.ok(
      (await orderGraphCounts(prisma)).orders >= initialCounts.orders + 3,
      "E2E proof should have persisted the expected successful order graphs",
    );

    console.info("DB-backed customer order E2E validation passed");
  } finally {
    await prisma.onModuleDestroy();
  }
}

/** A small production-entrypoint regression for same-shift branch contention. */
async function proveParallelBranchCommerce(
  prisma: PrismaService,
  services: ReturnType<typeof createServices>,
  fixture: Awaited<ReturnType<typeof createFixture>>,
) {
  const actor = {
    id: fixture.staffUser.id,
    employeeId: fixture.employee.id,
    branchId: fixture.branch.id,
    roles: ["CASHIER"],
    permissions: ["POS_USE", "PAYMENT_CREATE", "RECEIPT_PRINT"],
  };
  const items = [
    {
      productId: fixture.simple.id,
      variantId: fixture.simple.variants[0]!.id,
      quantity: 1,
    },
  ];
  const posRequests = Array.from({ length: 6 }, (_, i) => ({
    idempotencyKey: `step8-burst-pos-${fixture.runId}-${i}`,
    type: "DINE_IN" as const,
    payLater: true,
    items,
  }));
  const onlineRequests = [OrderSource.WEB, OrderSource.TELEGRAM].map(
    (source, i) => {
      const customer =
        source === OrderSource.TELEGRAM
          ? fixture.telegramCustomer
          : fixture.webCustomer;
      return () =>
        services.orderEngine.createOnlineOrder(
          customer.id,
          {
            branchId: fixture.branch.id,
            idempotencyKey: `step8-burst-online-${fixture.runId}-${i}`,
            type: OnlineOrderTypeDto.PICKUP,
            name: customer.name,
            paymentMethod: OnlinePaymentMethodDto.CASH,
            items,
          },
          { source },
        );
    },
  );

  const [posResults, onlineResults] = await Promise.all([
    Promise.all(
      posRequests.map((req) =>
        services.ordersService.createPosCheckout(req, actor),
      ),
    ),
    Promise.all(onlineRequests.map((create) => create())),
  ]);
  const orderIds = posResults.map(({ order }) => order.id);
  for (const { customerOrder } of onlineResults)
    orderIds.push(customerOrder.orderId);
  assert.equal(new Set(orderIds).size, 8);

  const paidPosOrders = posResults.slice(0, 4);
  const payments = paidPosOrders.map(({ order }, i) => ({
    orderId: order.id,
    shiftId: fixture.shift.id,
    idempotencyKey: `step8-burst-pay-${fixture.runId}-${i}`,
    payments: [
      {
        paymentMethodCode: "CASH",
        amount: order.total.toNumber(),
      },
    ],
  }));
  const settled = await Promise.all(
    payments.map((dto) =>
      services.paymentsService.processOrderPayment(dto, actor),
    ),
  );
  assert.ok(settled.every((entry) => entry.order?.paymentStatus === "PAID"));

  const [orderReplays, paymentReplays] = await Promise.all([
    Promise.all(
      posRequests.map((req) =>
        services.ordersService.createPosCheckout(req, actor),
      ),
    ),
    Promise.all(
      payments.map((dto) =>
        services.paymentsService.processOrderPayment(dto, actor),
      ),
    ),
  ]);
  assert.deepEqual(
    orderReplays.map(({ order }) => order.id),
    orderIds.slice(0, 6),
  );
  assert.deepEqual(
    paymentReplays.map(({ operation }) => operation?.id),
    settled.map(({ operation }) => operation?.id),
  );

  const orderWhere = { orderId: { in: orderIds } };
  assert.equal(await prisma.kitchenTicket.count({ where: orderWhere }), 8);
  assert.equal(
    await prisma.receipt.count({
      where: { ...orderWhere, documentType: "ORDER_SLIP" },
    }),
    8,
  );
  assert.equal(
    await prisma.receipt.count({
      where: { ...orderWhere, documentType: "RECEIPT" },
    }),
    4,
  );
  const financeWhere = { ...orderWhere, shiftId: fixture.shift.id };
  const revenue = await prisma.revenueRecord.aggregate({
    where: financeWhere,
    _sum: { amount: true },
    _count: true,
  });
  const cash = await prisma.cashTransaction.aggregate({
    where: financeWhere,
    _sum: { amount: true },
    _count: true,
  });
  const expectedCash = paidPosOrders.reduce(
    (amount, { order }) => amount.add(order.total),
    new Prisma.Decimal(0),
  );
  assert.equal(revenue._count, 4);
  assert.equal(cash._count, 4);
  assert.ok(revenue._sum.amount?.equals(expectedCash));
  assert.ok(cash._sum.amount?.equals(expectedCash));
}

function createServices(prisma: PrismaService) {
  const gateway = {
    emitOrderCreated: () => undefined,
    emitOrderConfirmed: () => undefined,
    emitOrderSentToKitchen: () => undefined,
    emitOrderStatusChanged: () => undefined,
  };
  const branchesService = new BranchesService(prisma);
  const inventoryService = new InventoryService(prisma);
  const kitchenService = new KitchenService(prisma, gateway as never);
  const ordersService = new OrdersService(
    prisma,
    inventoryService,
    kitchenService,
    undefined,
    new IdempotencyService(prisma),
  );
  const orderEngine = new CustomerOrderEngineService(
    prisma,
    branchesService,
    kitchenService,
    ordersService,
    createSettingsStub(),
  );
  const telegramOrdering = new TelegramCustomerOrderingService(
    prisma,
    new TelegramCustomerScreenService(),
    new TelegramCheckoutSessionService(prisma as never),
    new TelegramCartService(
      prisma as never,
      new TelegramCustomerScreenService(),
    ),
    new TelegramCheckoutService(
      prisma as never,
      orderEngine as never,
      new TelegramCustomerScreenService(),
      new TelegramCheckoutSessionService(prisma as never),
      new TelegramCartService(
        prisma as never,
        new TelegramCustomerScreenService(),
      ),
      { reverse: async () => ({ label: "Toshkent", inCity: true }) } as never,
    ),
    new TelegramCustomerOrderHistoryService(
      prisma as never,
      new TelegramCartService(
        prisma as never,
        new TelegramCustomerScreenService(),
      ),
      new TelegramCustomerScreenService(),
    ),
  );
  const telegramAuth = new TelegramCustomerAuthService(
    prisma,
    telegramOrdering,
    createSettingsStub(),
  );
  const customersService = new CustomersService(
    prisma,
    branchesService,
    kitchenService,
    new JwtService(),
    orderEngine,
    telegramAuth,
    createSettingsStub(),
  );

  const paymentsService = new PaymentsService(prisma);

  return {
    customersService,
    inventoryService,
    kitchenService,
    orderEngine,
    ordersService,
    paymentsService,
    telegramOrdering,
  };
}

async function proveOnlineReceiptAtAcceptance(
  prisma: PrismaService, fixture: Awaited<ReturnType<typeof createFixture>>,
  orderId: string, expectedType: "DELIVERY" | "TAKEAWAY",
) {
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { payments: true, receipts: { include: { printJobs: true } } },
  });
  assert.equal(order.type, expectedType);
  assert.equal(order.status, "CONFIRMED");
  assert.equal(order.paymentStatus, "PENDING");
  assert.equal(order.payments.length, 0, "acceptance must not create a payment");
  assert.deepEqual(order.receipts.map(({ documentType }) => documentType).sort(), ["KITCHEN", "ORDER_SLIP"]);
  const customer = order.receipts.find(({ documentType }) => documentType === "ORDER_SLIP");
  const kitchen = order.receipts.find(({ documentType }) => documentType === "KITCHEN");
  assert.ok(customer);
  assert.ok(kitchen);
  assert.deepEqual(customer.printJobs.map(({ printerId }) => printerId), [fixture.printer.id]);
  assert.deepEqual(kitchen.printJobs.map(({ printerId }) => printerId), [fixture.kitchenPrinter.id]);
  assert.equal((customer.content as Prisma.JsonObject)?.statusLabel, "BUYURTMA CHEKI - TO'LANMAGAN");
  assert.deepEqual((customer.content as Prisma.JsonObject)?.payments, []);
}

async function proveCourierTracking(
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
  customerOrderId: string,
  orderId: string,
) {
  const tracker = new CourierTrackingService(prisma);
  const branchlessActor = {
    id: fixture.employee.userId ?? fixture.employee.id,
    employeeId: fixture.employee.id,
    roles: ["COURIER"],
    permissions: ["COURIER_DELIVERY_UPDATE"],
  };
  const actor = { ...branchlessActor, branchId: fixture.branch.id };
  const owner = fixture.webCustomer.id;
  const tenantId = fixture.branch.tenantId;
  const before = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  const read = () => tracker.read(customerOrderId, owner, tenantId);
  const point = { latitude: 41.31, longitude: 69.26, accuracyMeters: 12 };
  try {
    assert.deepEqual(await read(), { status: "waiting", location: null });
    await assert.rejects(tracker.start(customerOrderId, actor)); // not on the way
    assert.deepEqual(await tracker.eligibleOrders(actor), { orderIds: [] });
    await prisma.order.update({ where: { id: orderId }, data: { status: OrderStatus.SERVED } });
    assert.deepEqual(await tracker.eligibleOrders(actor), { orderIds: [customerOrderId] });
    assert.deepEqual(await tracker.eligibleOrders(branchlessActor), { orderIds: [] });
    const first = await tracker.start(customerOrderId, actor);
    assert.deepEqual(await read(), { status: "waiting", location: null });
    await tracker.update(customerOrderId, actor, { ...first, ...point });
    const active = await read();
    assert.equal(active.status, "active");
    assert.equal(active.location?.latitude, point.latitude);
    await assert.rejects(tracker.read(customerOrderId, fixture.telegramCustomer.id, tenantId));
    const lastFixAt = new Date(Date.now() - 61_000);
    await prisma.courierTracking.update({
      where: { customerOrderId }, data: { updatedAt: lastFixAt },
    });
    assert.deepEqual(await read(), { status: "stale", location: null, lastFixAt: lastFixAt.toISOString() });
    await tracker.discardExpiredTracking();
    const scrubbed = await prisma.courierTracking.findUniqueOrThrow({ where: { customerOrderId } });
    assert.equal(scrubbed.latitude, null);
    assert.equal(scrubbed.longitude, null);
    assert.equal((await tracker.stop(customerOrderId, actor, first.sessionId)).stopped, true);
    await assert.rejects(tracker.update(customerOrderId, actor, { ...first, ...point }));
    const next = await tracker.start(customerOrderId, actor);
    await tracker.update(customerOrderId, actor, { ...next, ...point });
    await prisma.order.update({ where: { id: orderId }, data: { servedById: null } });
    assert.equal(await prisma.courierTracking.count({ where: { customerOrderId } }), 0);
    assert.deepEqual(await tracker.eligibleOrders(actor), { orderIds: [] });
    assert.deepEqual(await read(), { status: "waiting", location: null });
    await assert.rejects(tracker.update(customerOrderId, actor, { ...next, ...point }));
    await prisma.order.update({
      where: { id: orderId }, data: { servedById: fixture.employee.id },
    });
    const last = await tracker.start(customerOrderId, actor);
    await tracker.update(customerOrderId, actor, { ...last, ...point });
    await prisma.order.update({ where: { id: orderId }, data: { status: OrderStatus.COMPLETED } });
    assert.deepEqual(await read(), { status: "ended", location: null });
    assert.equal(await prisma.courierTracking.count({ where: { customerOrderId } }), 0);
  } finally {
    await prisma.order.update({
      where: { id: orderId },
      data: { status: before.status, servedById: before.servedById },
    });
  }
  console.log("Courier location database lifecycle and owner isolation validated.");
}

async function createFixture(prisma: PrismaService) {
  const runId = Date.now().toString();
  const phoneSuffix = runId.slice(-7);
  const branch = await prisma.branch.create({
    data: {
      code: `STEP8_TEST_BRANCH_${runId}`,
      name: "STEP 8 Test Branch",
      address: "Isolated localhost DB",
      timezone: "Asia/Tashkent",
      isActive: true,
      acceptsOrders: true,
      deliveryEnabled: true,
      pickupEnabled: true,
      sortOrder: -Number(runId.slice(-8)),
    },
  });
  const offlineDevices = await Promise.all(
    [1, 2].map((index) =>
      prisma.device.create({
        data: {
          branchId: branch.id,
          name: `STEP 8 POS terminal ${index}`,
          type: "POS_TERMINAL",
          hardwareId: `STEP8-${runId}-${index}`,
          enrolledAt: new Date(),
          isActive: true,
        },
      }),
    ),
  );
  const warehouse = await prisma.warehouse.create({
    data: {
      branchId: branch.id,
      name: "STEP 8 Isolated Warehouse",
    },
  });

  const configurableBase = await createTestCatalogProduct(
    prisma,
    branch.id,
    runId,
    "STEP8_CONFIGURABLE",
    "STEP 8 Configurable item",
    12000,
  );
  const modifier = await prisma.modifier.create({
    data: {
      code: `STEP8_ADDON_${runId}`,
      name: "STEP 8 test add-on",
      price: 2500,
    },
  });
  await prisma.productModifier.create({
    data: {
      productId: configurableBase.id,
      modifierId: modifier.id,
      maxSelect: 1,
    },
  });
  const configurable = await prisma.product.findUniqueOrThrow({
    where: { id: configurableBase.id },
    include: {
      category: true,
      variants: {
        where: { isAvailable: true },
        orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
      },
      modifiers: {
        where: { modifier: { isActive: true } },
        include: { modifier: true },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  const variant = configurable.variants[0]!;
  const expectedConfigurableTotal = variant.sellingPrice.add(modifier.price);
  const ingredient = await prisma.ingredient.create({
    data: {
      tenantId: branch.tenantId,
      name: `STEP 8 test ingredient ${runId}`,
      unit: "GRAM",
      costPerUnit: 2,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      variantId: variant.id,
      items: {
        create: { ingredientId: ingredient.id, quantity: 1, unit: "GRAM" },
      },
    },
    include: { items: true },
  });
  for (const item of recipe.items) {
    await prisma.stock.upsert({
      where: {
        warehouseId_ingredientId: {
          warehouseId: warehouse.id,
          ingredientId: item.ingredientId,
        },
      },
      create: {
        warehouseId: warehouse.id,
        ingredientId: item.ingredientId,
        quantity: 100000,
      },
      update: { quantity: 100000 },
    });
  }
  const staffUser = await prisma.user.create({
    data: {
      email: `step8-${runId}@qa.local`,
      displayName: "STEP 8 cashier",
      isActive: true,
    },
  });
  const employee = await prisma.employee.create({
    data: {
      userId: staffUser.id,
      branchId: branch.id,
      employeeCode: `STEP8-${runId}`,
      firstName: "STEP 8",
      lastName: "Cashier",
      status: "ACTIVE",
    },
  });
  const device = await prisma.device.create({
    data: {
      branchId: branch.id,
      name: "STEP 8 desktop",
      type: "POS_TERMINAL",
      isActive: true,
    },
  });
  const shift = await prisma.shift.create({
    data: {
      branchId: branch.id,
      employeeId: employee.id,
      deviceId: device.id,
      shiftNumber: 1,
      status: "OPEN",
      type: "CASHIER",
      openingBalance: 0,
    },
  });
  const printer = await prisma.printer.create({
    data: {
      branchId: branch.id,
      name: "STEP 8 virtual receipt printer",
      type: "RECEIPT",
      status: "ONLINE",
      metadata: { printRoles: ["RECEIPT", "CANCELLATION", "REFUND"] },
    },
  });
  const kitchenPrinter = await prisma.printer.create({
    data: {
      branchId: branch.id,
      name: "STEP 8 virtual kitchen printer",
      type: "KITCHEN",
      status: "ONLINE",
      metadata: { printRoles: ["KITCHEN"] },
    },
  });
  await prisma.paymentMethod.create({
    data: {
      branchId: branch.id,
      code: "CASH",
      name: "STEP 8 cash",
      isActive: true,
    },
  });
  await createTestCatalogProduct(
    prisma,
    branch.id,
    runId,
    "CLASSIC_LAVASH",
    "STEP 8 Classic lavash",
    18000,
  );
  await createTestCatalogProduct(
    prisma,
    branch.id,
    runId,
    "CLASSIC_BURGER",
    "STEP 8 Classic burger",
    22000,
  );
  await createTestCatalogProduct(
    prisma,
    branch.id,
    runId,
    "KETCHUP",
    "STEP 8 Ketchup",
    2000,
  );
  await createTestCatalogProduct(
    prisma,
    branch.id,
    runId,
    "SET_CHEESEBURGER",
    "STEP 8 Cheeseburger set",
    28000,
    true,
  );
  const lavash = await findCatalogProduct(prisma, "CLASSIC_LAVASH", branch.id);
  const burger = await findCatalogProduct(prisma, "CLASSIC_BURGER", branch.id);
  const simple = await findCatalogProduct(prisma, "KETCHUP", branch.id);
  const setBase = await findCatalogProduct(
    prisma,
    "SET_CHEESEBURGER",
    branch.id,
  );
  await prisma.productBundleItem.create({
    data: {
      bundleProductId: setBase.id,
      componentCode: "CLASSIC_BURGER",
      componentName: "Classic burger",
      componentProductId: burger.id,
      quantity: 1,
      unitLabel: "set",
    },
  });
  const set = await prisma.product.findUniqueOrThrow({
    where: { id: setBase.id },
    include: {
      category: true,
      variants: {
        where: { isAvailable: true },
        orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
      },
      bundleItems: true,
    },
  });
  const webCustomer = await prisma.customer.create({
    data: {
      tenantId: branch.tenantId,
      name: "Step 8 Web Customer",
      phone: `+9980${phoneSuffix}01`,
    },
  });
  const telegramUserId = `88${phoneSuffix}02`;
  const telegramChatId = `88${phoneSuffix}03`;
  const telegramCustomer = await prisma.customer.create({
    data: {
      tenantId: branch.tenantId,
      name: "Step 8 Telegram Customer",
      phone: `+9980${phoneSuffix}02`,
      telegramUserId,
      telegramChatId,
      telegramLinkedAt: new Date(),
    },
  });
  const otherCustomer = await prisma.customer.create({
    data: {
      tenantId: branch.tenantId,
      name: "Step 8 Other Customer",
      phone: `+9980${phoneSuffix}03`,
    },
  });

  return {
    branch,
    offlineDevices,
    ingredient,
    warehouse,
    burger,
    configurable,
    expectedConfigurableTotal,
    lavash,
    modifier,
    employee,
    printer,
    kitchenPrinter,
    otherCustomer,
    runId,
    set,
    simple,
    shift,
    staffUser,
    telegramCartId: "",
    telegramChatId,
    telegramCustomer,
    telegramUserId,
    variant,
    webCustomer,
  };
}

async function createTestCatalogProduct(
  prisma: PrismaService,
  branchId: string,
  runId: string,
  code: string,
  name: string,
  price: number,
  isCombo = false,
) {
  const canonicalCategories: Record<string, string> = {
    STEP8_CONFIGURABLE: "FAST_FOOD", CLASSIC_LAVASH: "LAVASH",
    CLASSIC_BURGER: "BURGER", KETCHUP: "SAUCES", SET_CHEESEBURGER: "SETS",
  };
  const categoryCode = canonicalCategories[code];
  assert.ok(categoryCode, `Missing canonical fixture category for ${code} (${runId})`);
  const category = await prisma.category.create({
    data: {
      branchId,
      code: categoryCode,
      name: `STEP 8 ${name} category`,
    },
  });
  return prisma.product.create({
    data: {
      branchId,
      categoryId: category.id,
      code,
      name,
      sellingPrice: new Prisma.Decimal(price),
      isCombo,
      variants: {
        create: {
          code: "DEFAULT",
          name: "Standard",
          sellingPrice: new Prisma.Decimal(price),
          isDefault: true,
        },
      },
    },
    include: {
      category: true,
      variants: {
        where: { isAvailable: true },
        orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
      },
      bundleItems: true,
    },
  });
}

async function findCatalogProduct(
  prisma: PrismaService,
  code: string,
  branchId: string,
) {
  return prisma.product.findFirstOrThrow({
    where: { code, branchId, isAvailable: true },
    include: {
      category: true,
      variants: {
        where: { isAvailable: true },
        orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
      },
      modifiers: {
        where: { modifier: { isActive: true } },
        include: { modifier: true },
        orderBy: { sortOrder: "asc" },
      },
      bundleItems: true,
    },
  });
}

async function provePosDineInPayLaterSettlement(
  prisma: PrismaService,
  ordersService: OrdersService,
  paymentsService: PaymentsService,
  kitchenService: KitchenService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const actor = {
    id: fixture.staffUser.id,
    employeeId: fixture.employee.id,
    branchId: fixture.branch.id,
    roles: ["CASHIER", "KITCHEN"],
    permissions: [
      "PAYMENT_CREATE",
      "RECEIPT_PRINT",
      "KITCHEN_VIEW",
      "KITCHEN_ACCEPT",
      "KITCHEN_STATUS_UPDATE",
    ],
  };
  // The terminal cached start=1 before the server setting moved to its default 101.
  const offlineSequence = 1;
  const firstOfflineDevice = fixture.offlineDevices[0]!;
  const secondOfflineDevice = fixture.offlineDevices[1]!;
  const offlineDate = tashkentDateKey(new Date());
  const previousOfflineDate = shiftTashkentDateKey(offlineDate, -1);
  const firstOfflineLabel = `${offlineSequence}-D${firstOfflineDevice.id.toUpperCase()}`;
  const secondOfflineLabel = `${offlineSequence}-D${secondOfflineDevice.id.toUpperCase()}`;
  const checkout = await ordersService.createPosCheckout(
    {
      idempotencyKey: `step8-pos-dine-in-pay-later-${fixture.runId}`,
      type: "DINE_IN",
      payLater: true,
      offlineDisplayOrderSequence: offlineSequence,
      offlineDisplayOrderDate: offlineDate,
      offlineDisplayOrderNumber: firstOfflineLabel,
      items: [
        {
          productId: fixture.lavash.id,
          variantId: fixture.lavash.variants[0]!.id,
          quantity: 1,
        },
      ],
    },
    actor,
    undefined,
    firstOfflineDevice.hardwareId!,
  );
  const firstDisplaySequence = checkout.order.displayOrderSequence;
  if (firstDisplaySequence === null) {
    throw new Error("POS order did not receive a display sequence");
  }
  assert.equal(checkout.order.displayOrderNumber, firstOfflineLabel);
  await assert.rejects(
    () =>
      ordersService.createPosCheckout(
        {
          idempotencyKey: `step8-pos-same-terminal-duplicate-${fixture.runId}`,
          type: "DINE_IN",
          payLater: true,
          offlineDisplayOrderSequence: offlineSequence,
          offlineDisplayOrderDate: offlineDate,
          offlineDisplayOrderNumber: firstOfflineLabel,
          items: [
            {
              productId: fixture.lavash.id,
              variantId: fixture.lavash.variants[0]!.id,
              quantity: 1,
            },
          ],
        },
        actor,
        undefined,
        firstOfflineDevice.hardwareId!,
      ),
    /Oflayn chek raqami ushbu sana uchun oldin ishlatilgan/,
  );
  const otherTerminalOrder = await ordersService.createPosCheckout(
    {
      idempotencyKey: `step8-pos-duplicate-offline-number-${fixture.runId}`,
      type: "DINE_IN",
      payLater: true,
      offlineDisplayOrderSequence: offlineSequence,
      offlineDisplayOrderNumber: secondOfflineLabel,
      offlineDisplayOrderDate: offlineDate,
      items: [
        {
          productId: fixture.lavash.id,
          variantId: fixture.lavash.variants[0]!.id,
          quantity: 1,
        },
      ],
    },
    actor,
    undefined,
    secondOfflineDevice.hardwareId!,
  );
  assert.ok(
    otherTerminalOrder.order.displayOrderSequence! > firstDisplaySequence,
    "two enrolled terminals with the same local sequence must receive distinct server sequences",
  );
  assert.notEqual(
    otherTerminalOrder.order.displayOrderSequence,
    firstDisplaySequence,
  );
  assert.equal(otherTerminalOrder.order.displayOrderNumber, secondOfflineLabel);
  assert.notEqual(
    checkout.order.displayOrderNumber,
    otherTerminalOrder.order.displayOrderNumber,
  );
  const nextDayOfflineOrder = await ordersService.createPosCheckout(
    {
      idempotencyKey: `step8-pos-next-day-terminal-${fixture.runId}`,
      type: "DINE_IN",
      payLater: true,
      offlineDisplayOrderSequence: offlineSequence,
      offlineDisplayOrderDate: previousOfflineDate,
      offlineDisplayOrderNumber: firstOfflineLabel,
      items: [
        {
          productId: fixture.lavash.id,
          variantId: fixture.lavash.variants[0]!.id,
          quantity: 1,
        },
      ],
    },
    actor,
    undefined,
    firstOfflineDevice.hardwareId!,
  );
  assert.equal(nextDayOfflineOrder.order.displayOrderNumber, firstOfflineLabel);
  assert.equal(
    nextDayOfflineOrder.order.displayOrderDate?.toISOString().slice(0, 10),
    previousOfflineDate,
  );
  const orderId = checkout.order.id;
  assert.equal(checkout.payment.method, "PENDING");
  assert.equal(checkout.order.paymentStatus, "PENDING");
  assert.equal(await prisma.payment.count({ where: { orderId } }), 0);
  assert.equal(await prisma.revenueRecord.count({ where: { orderId } }), 0);
  assert.equal(await prisma.cashTransaction.count({ where: { orderId } }), 0);
  assert.equal(
    await prisma.receipt.count({ where: { orderId, documentType: "RECEIPT" } }),
    0,
    "unpaid dine-in must not create a customer receipt",
  );
  const kitchenReceipt = await prisma.receipt.findFirstOrThrow({
    where: { orderId, documentType: "KITCHEN" },
  });
  assert.equal(
    await prisma.kitchenTicket.count({ where: { orderId } }),
    1,
    "unpaid dine-in must go to the kitchen",
  );
  assert.equal(
    await prisma.printJob.count({
      where: {
        receiptId: kitchenReceipt.id,
        printerId: fixture.kitchenPrinter.id,
      },
    }),
    1,
    "kitchen ticket must print only to the kitchen printer",
  );
  assert.equal(
    await prisma.printJob.count({
      where: { receiptId: kitchenReceipt.id, printerId: fixture.printer.id },
    }),
    0,
  );

  const ticket = await prisma.kitchenTicket.findFirstOrThrow({
    where: { orderId },
    select: { id: true },
  });
  assert.equal(
    (await prisma.kitchenTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status,
    KitchenTicketStatus.COOKING,
  );
  const slip = await prisma.receipt.findFirstOrThrow({ where: { orderId, documentType: "ORDER_SLIP" } });
  assert.equal(await prisma.printJob.count({ where: { receiptId: slip.id, printerId: fixture.printer.id } }), 1);
  assert.equal(await prisma.printJob.count({ where: { receiptId: slip.id, printerId: fixture.kitchenPrinter.id } }), 0);
  await kitchenService.readyTicket(ticket.id, actor);
  await kitchenService.completeTicket(ticket.id, actor);

  const handedOffOrder = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
  });
  assert.equal(handedOffOrder.status, "SERVED");
  assert.equal(handedOffOrder.paymentStatus, "PENDING");
  assert.equal(await prisma.payment.count({ where: { orderId } }), 0);
  assert.equal(await prisma.revenueRecord.count({ where: { orderId } }), 0);
  assert.equal(await prisma.cashTransaction.count({ where: { orderId } }), 0);
  assert.equal(
    await prisma.receipt.count({ where: { orderId, documentType: "RECEIPT" } }),
    0,
    "kitchen handoff must not create a customer payment receipt",
  );

  const cashierQueue = await ordersService.listOrders(
    {
      paymentStatus: "PENDING",
      excludeStatus: "CANCELLED",
      excludeType: "DELIVERY",
      limit: 200,
      offset: 0,
    } as never,
    actor,
  );
  assert.ok(
    cashierQueue.some((order) => order.id === orderId),
    "completed unpaid dine-in must remain in the cashier payment queue",
  );

  const settled = await paymentsService.processOrderPayment(
    {
      orderId,
      shiftId: fixture.shift.id,
      idempotencyKey: `step8-pos-dine-in-payment-${fixture.runId}`,
      payments: [
        {
          paymentMethodCode: "CASH",
          amount: checkout.order.total.toNumber(),
        },
      ],
    },
    actor,
  );
  assert.equal(settled.operation?.status, "COMPLETED");
  assert.equal(settled.order?.paymentStatus, "PAID");
  assert.equal(
    (
      await ordersService.listOrders(
        {
          paymentStatus: "PENDING",
          excludeStatus: "CANCELLED",
          excludeType: "DELIVERY",
          limit: 200,
          offset: 0,
        } as never,
        actor,
      )
    ).some((order) => order.id === orderId),
    false,
    "cashier queue must remove the order after payment",
  );
  assert.equal(
    await prisma.payment.count({ where: { orderId, status: "SUCCESS" } }),
    1,
  );
  assert.equal(
    await prisma.revenueRecord.count({
      where: { orderId, shiftId: fixture.shift.id },
    }),
    1,
    "payment must enter shift revenue after acceptance",
  );
  assert.equal(
    await prisma.cashTransaction.count({
      where: { orderId, shiftId: fixture.shift.id, type: "SALE" },
    }),
    1,
    "cash must enter the drawer after acceptance",
  );
  const customerReceipt = await prisma.receipt.findFirstOrThrow({
    where: { orderId, documentType: "RECEIPT" },
  });
  assert.equal(
    await prisma.printJob.count({
      where: { receiptId: customerReceipt.id, printerId: fixture.printer.id },
    }),
    0,
  );
  assert.equal(
    await prisma.printJob.count({
      where: {
        receiptId: customerReceipt.id,
        printerId: fixture.kitchenPrinter.id,
      },
    }),
    0,
  );
}

async function proveOrderCashStockPrint(
  prisma: PrismaService,
  paymentsService: PaymentsService,
  ordersService: OrdersService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
  customerOrderId: string,
): Promise<void> {
  const customerOrder = await prisma.customerOrder.findUniqueOrThrow({
    where: { id: customerOrderId },
    include: { order: true },
  });
  const actor = {
    id: fixture.staffUser.id,
    employeeId: fixture.employee.id,
    branchId: fixture.branch.id,
    roles: ["CASHIER"],
    permissions: ["PAYMENT_CREATE", "RECEIPT_PRINT"],
  };
  const result = await paymentsService.processOrderPayment(
    {
      orderId: customerOrder.orderId,
      shiftId: fixture.shift.id,
      idempotencyKey: `step8-cash-payment-${fixture.runId}`,
      payments: [
        {
          paymentMethodCode: "CASH",
          amount: customerOrder.order.total.toNumber(),
        },
      ],
    },
    actor,
  );
  assert.equal(result.operation?.status, "COMPLETED");
  assert.equal(result.payments.length, 1);
  assert.equal(result.order?.paymentStatus, "PAID");
  assert.equal(
    await prisma.revenueRecord.count({
      where: { orderId: customerOrder.orderId, shiftId: fixture.shift.id },
    }),
    1,
    "cash payment must create one revenue record",
  );
  assert.equal(
    await prisma.cashTransaction.count({
      where: {
        orderId: customerOrder.orderId,
        shiftId: fixture.shift.id,
        type: "SALE",
      },
    }),
    1,
    "cash payment must enter the drawer once",
  );
  const receipt = await prisma.receipt.findFirstOrThrow({
    where: { orderId: customerOrder.orderId, documentType: "RECEIPT" },
  });
  assert.equal(
    await prisma.printJob.count({ where: { receiptId: receipt.id } }),
    0,
    "pickup payment records a financial receipt without duplicating its acceptance print",
  );
  const acceptanceSlip = await prisma.receipt.findFirstOrThrow({
    where: { orderId: customerOrder.orderId, documentType: "ORDER_SLIP" },
    include: { printJobs: true },
  });
  assert.deepEqual(
    acceptanceSlip.printJobs.map(({ printerId }) => printerId),
    [fixture.printer.id],
    "the acceptance slip retains one cashier job and no kitchen job",
  );
  await assert.rejects(
    new ReceiptsService(prisma).deleteReceipts([receipt.id], actor),
    /tarixda qolishi shart/,
    "an issued financial receipt remains immutable even while its print job is pending",
  );
  assert.equal(
    await prisma.receipt.count({ where: { id: receipt.id } }),
    1,
    "financial receipt remains recoverable even without a separate print job",
  );
  await assert.rejects(
    new PrintersService(prisma).deletePrinters([fixture.printer.id], actor),
    /Printerga biriktirilgan tugallanmagan chop ishlari bor/,
    "printer deletion must preserve a pending job's target",
  );
  assert.equal(
    await prisma.printer.count({ where: { id: fixture.printer.id } }),
    1,
    "printer with pending jobs must remain configured",
  );
  const pendingPrintJob = acceptanceSlip.printJobs[0];
  assert.ok(pendingPrintJob);
  assert.equal(
    pendingPrintJob.printerId,
    fixture.printer.id,
    "pending job must retain its physical printer target",
  );
  const receiptService = new ReceiptsService(prisma);
  const archiveActor = { ...actor, permissions: [...actor.permissions, "ADMIN_ACCESS", "RECEIPT_VIEW"] };
  const listQuery = { orderId: customerOrder.orderId, limit: 50, offset: 0 };
  const archive = { ids: [receipt.id], archived: true };
  assert.deepEqual(await receiptService.setReceiptsArchived(archive, archiveActor), { updatedCount: 1 });
  assert.ok(!(await receiptService.listReceipts({ ...listQuery, archived: false }, archiveActor)).some(({ id }) => id === receipt.id));
  assert.ok((await receiptService.listReceipts({ ...listQuery, archived: true }, archiveActor)).some(({ id }) => id === receipt.id));
  assert.ok((await receiptService.listReceipts(listQuery, archiveActor)).some(({ id }) => id === receipt.id));
  assert.deepEqual(await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } }), receipt);
  assert.deepEqual(await prisma.printJob.findUniqueOrThrow({ where: { id: pendingPrintJob.id } }), pendingPrintJob);
  assert.deepEqual(await receiptService.setReceiptsArchived({ ...archive, archived: false }, archiveActor), { updatedCount: 1 });
  assert.ok((await receiptService.listReceipts({ ...listQuery, archived: false }, archiveActor)).some(({ id }) => id === receipt.id));
  assert.equal(await prisma.receiptArchive.count({ where: { receiptId: receipt.id } }), 0);

  const printerConfig = await prisma.printer.findUniqueOrThrow({
    where: { id: fixture.printer.id },
    select: { type: true, metadata: true },
  });
  await assert.rejects(
    new PrintersService(prisma).updatePrinter(
      fixture.printer.id,
      { metadata: { auditTarget: "changed" } },
      actor,
    ),
    /Printer turi yoki yo'naltirish sozlamalarini tugallanmagan chop ishlari bor paytda o'zgartirib bo'lmaydi/,
  );
  assert.deepEqual(
    await prisma.printer.findUniqueOrThrow({
      where: { id: fixture.printer.id },
      select: { type: true, metadata: true },
    }),
    printerConfig,
    "printer configuration must remain stable for pending jobs",
  );
  const [claim, deletion] = await Promise.allSettled([
    new ReceiptsService(prisma).claimPrintJob(
      fixture.branch.id,
      `audit-agent-${fixture.runId}`,
      actor,
      [fixture.printer.id],
      false,
      undefined,
      undefined,
      false,
      true, // this Desktop-style agent supports unpaid acceptance slips
    ),
    new PrintersService(prisma).deletePrinters([fixture.printer.id], actor),
  ]);
  if (claim.status !== "fulfilled") throw claim.reason;
  if (deletion.status !== "rejected") {
    throw new Error(
      "printer deletion unexpectedly passed during a print claim",
    );
  }
  assert.equal(claim.value?.printerId, fixture.printer.id);
  const claimedJobId = claim.value?.id;
  assert.ok(claimedJobId);
  assert.match(
    String(deletion.reason?.message ?? deletion.reason),
    /Printerga biriktirilgan tugallanmagan chop ishlari bor/,
  );
  const claimedJob = await prisma.printJob.findUniqueOrThrow({
    where: { id: claimedJobId },
  });
  assert.equal(claimedJob.status, "PROCESSING");
  assert.equal(
    await prisma.printer.count({ where: { id: fixture.printer.id } }),
    1,
  );
  assert.equal(
    await prisma.auditLog.count({
      where: {
        action: "PAYMENT_OPERATION_COMPLETED",
        entityId: result.operation?.id,
      },
    }),
    1,
    "payment operation must be auditable",
  );
  assert.ok(
    (await prisma.stockMovement.count({
      where: {
        sourceType: "ORDER_ITEM_RECIPE",
        sourceId: customerOrder.orderId,
      },
    })) > 0,
    "confirmed customer order must deduct recipe stock",
  );

  const paidOrder = await prisma.order.findUniqueOrThrow({
    where: { id: customerOrder.orderId },
    include: { items: true },
  });
  assert.equal(
    paidOrder.shiftId,
    null,
    "online order must remain unassigned to a cashier shift",
  );
  const item = paidOrder.items[0]!;
  const refundActor = {
    ...actor,
    roles: ["ADMIN"],
    permissions: [
      "PAYMENT_CREATE",
      "RECEIPT_PRINT",
      "ORDER_UPDATE",
      "PAYMENT_REFUND",
      "SHIFT_VIEW_BRANCH",
    ],
  };
  const closedShift = await prisma.shift.create({
    data: {
      branchId: fixture.branch.id,
      employeeId: fixture.employee.id,
      deviceId: fixture.shift.deviceId,
      shiftNumber: 2,
      status: "CLOSED",
      type: "CASHIER",
      openingBalance: 0,
      closedAt: new Date(),
    },
  });
  const unrelatedUser = await prisma.user.create({
    data: {
      email: "step8-refund-shift-" + fixture.runId + "@qa.local",
      displayName: "STEP 8 unrelated cashier",
      isActive: true,
    },
  });
  const unrelatedEmployee = await prisma.employee.create({
    data: {
      userId: unrelatedUser.id,
      branchId: fixture.branch.id,
      employeeCode: "STEP8-REFUND-" + fixture.runId,
      firstName: "STEP 8",
      lastName: "Unrelated cashier",
      status: "ACTIVE",
    },
  });
  const unrelatedOpenShift = await prisma.shift.create({
    data: {
      branchId: fixture.branch.id,
      employeeId: unrelatedEmployee.id,
      deviceId: fixture.shift.deviceId,
      shiftNumber: 3,
      status: "OPEN",
      type: "CASHIER",
      openingBalance: 0,
    },
  });
  const cancellationContext = (shiftId: string, suffix: string) => ({
    shiftId,
    expectedVersion: paidOrder.version,
    eventType: ORDER_EVENTS.ITEM_CANCELLED,
    correlationId: "step8-refund-" + suffix + "-" + fixture.runId,
    idempotencyKey: "step8-refund-" + suffix + "-" + fixture.runId,
  });
  const cancellationDto = {
    status: OrderItemStatus.CANCELLED,
    cancellationReason: "Step 8 online order item refund",
  };

  await assert.rejects(
    ordersService.updateItem(
      paidOrder.id,
      item.id,
      cancellationDto,
      { ...refundActor, roles: ["CASHIER"] },
      cancellationContext(fixture.shift.id, "cashier-denied"),
    ),
    /faqat administrator/i,
    "cashiers cannot remove items from an issued receipt",
  );
  await assert.rejects(
    ordersService.updateItem(
      paidOrder.id,
      item.id,
      cancellationDto,
      refundActor,
      cancellationContext(closedShift.id, "closed"),
    ),
    /smenasi yopilgan/i,
    "refund must reject a closed cashier shift",
  );
  await assert.rejects(
    ordersService.updateItem(
      paidOrder.id,
      item.id,
      cancellationDto,
      refundActor,
      cancellationContext(unrelatedOpenShift.id, "unrelated"),
    ),
    /naqd to'lov(i)? tanlangan smenada kassaga kiritilmagan/i,
    "refund must reject an open shift without this order's cash SALE",
  );
  assert.equal(
    await prisma.paymentRefund.count({
      where: { orderItemId: item.id },
    }),
    0,
    "rejected shifts must not create refunds",
  );

  await prisma.cashTransaction.create({
    data: {
      branchId: fixture.branch.id,
      shiftId: fixture.shift.id,
      employeeId: fixture.employee.id,
      orderId: paidOrder.id,
      createdById: refundActor.id,
      type: "CASH_OUT",
      amount: paidOrder.total,
      reason: "Step 8 exhaust drawer before refund test",
    },
  });
  await assert.rejects(
    ordersService.updateItem(
      paidOrder.id,
      item.id,
      cancellationDto,
      refundActor,
      cancellationContext(fixture.shift.id, "insufficient-cash"),
    ),
    /Kassada yetarli naqd pul yo'q/,
    "cash refund must be rejected when the open shift drawer is empty",
  );
  assert.equal(
    (await prisma.orderItem.findUniqueOrThrow({ where: { id: item.id } }))
      .status,
    OrderItemStatus.ACTIVE,
    "insufficient drawer cash must not cancel the item",
  );
  assert.equal(
    await prisma.paymentRefund.count({ where: { orderItemId: item.id } }),
    0,
    "insufficient drawer cash must not create a refund",
  );
  await prisma.cashTransaction.create({
    data: {
      branchId: fixture.branch.id,
      shiftId: fixture.shift.id,
      employeeId: fixture.employee.id,
      createdById: refundActor.id,
      type: "CASH_IN",
      amount: paidOrder.total,
      reason: "Step 8 restore drawer after refund test",
    },
  });

  await ordersService.updateItem(
    paidOrder.id,
    item.id,
    cancellationDto,
    refundActor,
    cancellationContext(fixture.shift.id, "valid"),
  );
  const refund = await prisma.paymentRefund.findFirstOrThrow({
    where: { orderItemId: item.id },
  });
  assert.equal(refund.shiftId, fixture.shift.id);
  assert.equal(refund.amount.toFixed(2), paidOrder.total.toFixed(2));
  assert.equal(
    await prisma.cashTransaction.count({
      where: {
        orderId: paidOrder.id,
        shiftId: fixture.shift.id,
        paymentId: refund.paymentId,
        type: "REFUND",
      },
    }),
    1,
    "valid refund must be written to the shift containing the original cash sale",
  );
}

async function proveManualStockMovementLedger(
  prisma: PrismaService,
  inventory: InventoryService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const actor = {
    id: fixture.staffUser.id,
    employeeId: fixture.employee.id,
    branchId: fixture.branch.id,
    roles: ["BRANCH_MANAGER"],
    permissions: ["*"],
  };
  const stockKey = {
    warehouseId_ingredientId: {
      warehouseId: fixture.warehouse.id,
      ingredientId: fixture.ingredient.id,
    },
  };
  const readQuantity = async () =>
    prisma.stock
      .findUniqueOrThrow({ where: stockKey, select: { quantity: true } })
      .then(({ quantity }) => quantity);
  const initial = await readQuantity();
  assert.equal(initial.toFixed(3), "100000.000");

  const actions = [
    { type: StockMovementType.IN, quantity: 5.25, expected: "5.250" },
    { type: StockMovementType.OUT, quantity: 2.5, expected: "-2.500" },
    { type: StockMovementType.WASTE, quantity: 0.5, expected: "-0.500" },
    {
      type: StockMovementType.ADJUSTMENT,
      quantity: 1.25,
      expected: "1.250",
    },
  ] as const;
  const saved = [];
  for (const action of actions) {
    saved.push(
      await inventory.createMovement(
        {
          warehouseId: fixture.warehouse.id,
          ingredientId: fixture.ingredient.id,
          type: action.type,
          quantity: action.quantity,
          reason: "Isolated stock ledger validation",
        },
        actor,
      ),
    );
    assert.equal(saved.at(-1)?.quantity.toFixed(3), action.expected);
  }

  const expectedQuantity = initial.add(3.5);
  assert.equal((await readQuantity()).toFixed(3), expectedQuantity.toFixed(3));
  const movements = await inventory.getMovements(
    {
      branchId: fixture.branch.id,
      ingredientId: fixture.ingredient.id,
      limit: 20,
    },
    actor,
  );
  assert.equal(movements.length, actions.length);
  assert.deepEqual(
    new Set(movements.map(({ id }) => id)),
    new Set(saved.map(({ id }) => id)),
  );

  const cost = await inventory.getCost(
    { branchId: fixture.branch.id, limit: 20 },
    actor,
  );
  const ingredientValue = cost.ingredients.find(
    ({ ingredientId }) => ingredientId === fixture.ingredient.id,
  );
  assert.ok(ingredientValue);
  assert.equal(
    ingredientValue.quantity.toFixed(3),
    expectedQuantity.toFixed(3),
  );
  assert.equal(
    ingredientValue.value.toFixed(2),
    expectedQuantity.mul(2).toFixed(2),
  );
  assert.equal(
    cost.totalInventoryValue.toFixed(2),
    expectedQuantity.mul(2).toFixed(2),
  );

  const movementCount = await prisma.stockMovement.count({
    where: {
      ingredientId: fixture.ingredient.id,
      warehouseId: fixture.warehouse.id,
    },
  });
  await assert.rejects(
    inventory.createMovement(
      {
        warehouseId: fixture.warehouse.id,
        ingredientId: fixture.ingredient.id,
        type: StockMovementType.OUT,
        quantity: Number(expectedQuantity.toFixed(3)) + 0.001,
        reason: "Must rollback when stock would be negative",
      },
      actor,
    ),
    /Stock cannot go below zero/,
  );
  assert.equal((await readQuantity()).toFixed(3), expectedQuantity.toFixed(3));
  assert.equal(
    await prisma.stockMovement.count({
      where: {
        ingredientId: fixture.ingredient.id,
        warehouseId: fixture.warehouse.id,
      },
    }),
    movementCount,
    "a rejected stock movement must not leave a ledger row",
  );
}

async function proveCancellationStockBehavior(
  prisma: PrismaService,
  ordersService: OrdersService,
  orderEngine: CustomerOrderEngineService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const recipe = await prisma.recipe.findUniqueOrThrow({
    where: { variantId: fixture.variant.id },
    include: { items: true },
  });
  const ingredientIds = recipe.items.map((item) => item.ingredientId);
  const readStock = async () =>
    (
      await prisma.stock.findMany({
        where: {
          warehouseId: fixture.warehouse.id,
          ingredientId: { in: ingredientIds },
        },
        orderBy: { ingredientId: "asc" },
        select: { ingredientId: true, quantity: true },
      })
    ).map((row) => [row.ingredientId, row.quantity.toFixed(3)] as const);
  const actor = {
    id: fixture.staffUser.id,
    employeeId: fixture.employee.id,
    branchId: fixture.branch.id,
    roles: ["CASHIER"],
    permissions: ["ORDER_UPDATE"],
  };

  const unstartedStock = await readStock();
  const unstartedOrder = await createWebOrder(
    orderEngine,
    fixture,
    "cancel-before-kitchen",
  );
  const unstarted = await prisma.order.findUniqueOrThrow({
    where: { id: unstartedOrder.customerOrder.orderId },
    include: { items: true, kitchenTickets: true },
  });
  assert.equal(unstarted.kitchenTickets[0]?.status, KitchenTicketStatus.NEW);
  const deductedStock = await readStock();
  assert.notDeepEqual(deductedStock, unstartedStock);

  const cancelledItem = unstarted.items[0]!;
  await ordersService.updateItem(
    unstarted.id,
    cancelledItem.id,
    {
      status: OrderItemStatus.CANCELLED,
      cancellationReason: "Isolated stock restore proof",
    },
    actor,
    {
      expectedVersion: unstarted.version,
      eventType: ORDER_EVENTS.ITEM_CANCELLED,
      correlationId: "isolated-stock-cancel-item",
      idempotencyKey: "isolated-stock-cancel-item",
    },
  );
  assert.deepEqual(await readStock(), unstartedStock);
  const [itemDeductions, itemRestorations] = await Promise.all([
    prisma.stockMovement.count({
      where: {
        orderItemId: cancelledItem.id,
        sourceType: "ORDER_ITEM_RECIPE",
        type: StockMovementType.OUT,
      },
    }),
    prisma.stockMovement.count({
      where: {
        orderItemId: cancelledItem.id,
        sourceType: "ORDER_ITEM_RECIPE_RESTOCK",
        type: StockMovementType.IN,
      },
    }),
  ]);
  assert.ok(itemDeductions > 0);
  assert.equal(itemRestorations, itemDeductions);

  const startedOrderDraft = await createWebOrder(
    orderEngine,
    fixture,
    "cancel-after-kitchen-accept",
  );
  const started = await prisma.order.findUniqueOrThrow({
    where: { id: startedOrderDraft.customerOrder.orderId },
    include: { kitchenTickets: true },
  });
  const ticket = started.kitchenTickets[0];
  assert.ok(ticket);
  const stockAfterStartedDeduction = await readStock();
  await prisma.kitchenTicket.update({
    where: { id: ticket.id },
    data: { status: KitchenTicketStatus.ACCEPTED },
  });

  await ordersService.updateStatus(
    started.id,
    {
      status: PosOrderStatus.CANCELLED,
      reason: "Isolated started-order proof",
    },
    actor,
  );
  assert.deepEqual(await readStock(), stockAfterStartedDeduction);
  assert.equal(
    await prisma.stockMovement.count({
      where: {
        sourceId: started.id,
        sourceType: "ORDER_ITEM_RECIPE_RESTOCK",
      },
    }),
    0,
  );
}
async function createWebOrder(
  orderEngine: CustomerOrderEngineService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
  suffix = "main",
) {
  const dto = {
    branchId: fixture.branch.id,
    idempotencyKey: `step8-web-idempotency-key-${suffix}-${fixture.runId}`,
    name: fixture.webCustomer.name,
    type: OnlineOrderTypeDto.PICKUP,
    paymentMethod: OnlinePaymentMethodDto.CASH,
    notes: "Step 8 isolated web order",
    items: [
      {
        productId: fixture.configurable.id,
        variantId: fixture.variant.id,
        quantity: 1,
        modifiers: [{ modifierId: fixture.modifier.id, quantity: 1 }],
      },
    ],
  };

  const result = await orderEngine.createOnlineOrder(
    fixture.webCustomer.id,
    dto,
  );
  return { ...result, dto };
}

async function createDeliveryWebOrder(
  orderEngine: CustomerOrderEngineService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
) {
  const dto = {
    branchId: fixture.branch.id,
    idempotencyKey: `step11-web-delivery-idempotency-key-${fixture.runId}`,
    name: fixture.webCustomer.name,
    type: OnlineOrderTypeDto.DELIVERY,
    address: "Sergeli 7/3, Step 11 isolated delivery",
    paymentMethod: OnlinePaymentMethodDto.CASH,
    notes: "Step 11 isolated delivery quote order",
    items: [
      {
        productId: fixture.configurable.id,
        variantId: fixture.variant.id,
        quantity: 1,
        modifiers: [{ modifierId: fixture.modifier.id, quantity: 1 }],
      },
    ],
    deliveryFee: 999999,
    total: 999999,
  };

  const quote = await orderEngine.quoteCheckout(fixture.webCustomer.id, dto);
  assert.equal(quote.subtotal, fixture.expectedConfigurableTotal.toFixed(2));
  const serverDeliveryFee = new Prisma.Decimal(quote.deliveryFee);
  const serverTotal = fixture.expectedConfigurableTotal.add(serverDeliveryFee);
  assert.notEqual(quote.deliveryFee, String(dto.deliveryFee));
  assert.equal(quote.total, serverTotal.toFixed(2));
  assert.deepEqual(
    quote.paymentMethods.map((method) => method.code),
    ["CASH"],
  );

  const result = await orderEngine.createOnlineOrder(
    fixture.webCustomer.id,
    dto,
  );
  return { ...result, dto, serverDeliveryFee, serverTotal };
}

async function provePendingAttemptWithExistingOrderRecovery(
  orderEngine: CustomerOrderEngineService,
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
  customerOrderId: string,
  dto: Awaited<ReturnType<typeof createWebOrder>>["dto"],
  expectedCounts: Awaited<ReturnType<typeof orderGraphCounts>>,
): Promise<void> {
  const attempt = await prisma.customerOrderAttempt.findFirstOrThrow({
    where: { customerOrderId },
  });
  await prisma.customerOrderAttempt.update({
    where: { id: attempt.id },
    data: { completedAt: null, status: "PENDING" },
  });

  const recovered = await orderEngine.createOnlineOrder(
    fixture.webCustomer.id,
    dto,
  );
  assert.equal(recovered.customerOrder.id, customerOrderId);
  assert.deepEqual(
    await orderGraphCounts(prisma),
    expectedCounts,
    "PENDING attempt with an existing CustomerOrder must reuse the existing order graph",
  );
  assert.equal(
    (
      await prisma.customerOrderAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      })
    ).status,
    "COMPLETED",
  );
}

async function proveStalePendingAttemptRetry(
  orderEngine: CustomerOrderEngineService,
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const before = await orderGraphCounts(prisma);
  const dto = {
    branchId: fixture.branch.id,
    idempotencyKey: `step12-stale-pending-${fixture.runId}`,
    name: fixture.webCustomer.name,
    type: OnlineOrderTypeDto.PICKUP,
    paymentMethod: OnlinePaymentMethodDto.CASH,
    notes: "Step 12 stale pending recovery",
    items: [
      {
        productId: fixture.configurable.id,
        variantId: fixture.variant.id,
        quantity: 1,
      },
    ],
  };
  await prisma.customerOrderAttempt.create({
    data: {
      customerId: fixture.webCustomer.id,
      idempotencyKey: dto.idempotencyKey,
      requestHash: checkoutRequestHash(orderEngine, dto),
      createdAt: new Date(Date.now() - 3 * 60 * 1000),
      expiresAt: new Date(Date.now() - 60 * 1000),
    },
  });

  const recovered = await orderEngine.createOnlineOrder(
    fixture.webCustomer.id,
    dto,
  );
  assert.ok(recovered.customerOrder.id);
  const after = await orderGraphCounts(prisma);
  assert.equal(after.orders, before.orders + 1);
  assert.equal(after.customerOrders, before.customerOrders + 1);
  assert.equal(after.kitchenTickets, before.kitchenTickets + 1);
}

async function proveActivePendingAttemptSafety(
  orderEngine: CustomerOrderEngineService,
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const before = await orderGraphCounts(prisma);
  const dto = {
    branchId: fixture.branch.id,
    idempotencyKey: `step12-active-pending-${fixture.runId}`,
    name: fixture.webCustomer.name,
    type: OnlineOrderTypeDto.PICKUP,
    paymentMethod: OnlinePaymentMethodDto.CASH,
    notes: "Step 12 active pending safety",
    items: [
      {
        productId: fixture.configurable.id,
        variantId: fixture.variant.id,
        quantity: 1,
      },
    ],
  };
  await prisma.customerOrderAttempt.create({
    data: {
      customerId: fixture.webCustomer.id,
      idempotencyKey: dto.idempotencyKey,
      requestHash: checkoutRequestHash(orderEngine, dto),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  await assert.rejects(() =>
    orderEngine.createOnlineOrder(fixture.webCustomer.id, dto),
  );
  const after = await orderGraphCounts(prisma);
  assert.equal(after.orders, before.orders);
  assert.equal(after.customerOrders, before.customerOrders);
  assert.equal(after.kitchenTickets, before.kitchenTickets);
  assert.equal(after.attempts, before.attempts + 1);
}

function checkoutRequestHash(
  orderEngine: CustomerOrderEngineService,
  dto: Parameters<CustomerOrderEngineService["createOnlineOrder"]>[1],
): string {
  return (
    orderEngine as unknown as {
      hashCheckoutRequest(
        dto: Parameters<CustomerOrderEngineService["createOnlineOrder"]>[1],
      ): string;
    }
  ).hashCheckoutRequest(dto);
}

async function proveTelegramCart(
  prisma: PrismaService,
  telegramOrdering: TelegramCustomerOrderingService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  await telegramOrdering.handleCustomerCallback({
    id: "step8-add-variant",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:addv:${fixture.variant.id}`,
  });
  const cart = await prisma.cart.findFirstOrThrow({
    where: { customerId: fixture.telegramCustomer.id },
    include: { items: true },
    orderBy: { updatedAt: "desc" },
  });
  fixture.telegramCartId = cart.id;
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0]?.productId, fixture.configurable.id);
  assert.equal(cart.items[0]?.variantId, fixture.variant.id);
  assert.equal(cart.items[0]?.quantity.toNumber(), 1);

  await prisma.cartItem.update({
    where: { id: cart.items[0]!.id },
    data: {
      modifierSnapshot: [{ modifierId: fixture.modifier.id, quantity: 1 }],
    },
  });
  const withModifier = await prisma.cartItem.findUniqueOrThrow({
    where: { id: cart.items[0]!.id },
  });
  assert.deepEqual(withModifier.modifierSnapshot, [
    { modifierId: fixture.modifier.id, quantity: 1 },
  ]);

  await telegramOrdering.handleCustomerCallback({
    id: "step8-qty-inc",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:qty:${cart.items[0]!.id}:inc`,
  });
  assert.equal(
    (
      await prisma.cartItem.findUniqueOrThrow({
        where: { id: cart.items[0]!.id },
      })
    ).quantity.toNumber(),
    2,
  );

  await telegramOrdering.handleCustomerCallback({
    id: "step8-qty-dec",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:qty:${cart.items[0]!.id}:dec`,
  });
  assert.equal(
    (
      await prisma.cartItem.findUniqueOrThrow({
        where: { id: cart.items[0]!.id },
      })
    ).quantity.toNumber(),
    1,
  );
}

async function proveTelegramFlattenedCatalogFlow(
  prisma: PrismaService,
  telegramOrdering: TelegramCustomerOrderingService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  await prisma.cart.deleteMany({
    where: { customerId: fixture.telegramCustomer.id },
  });
  sentTelegramPayloads.length = 0;

  await telegramOrdering.handleCustomerCallback({
    id: "step-catalog-lavash-category",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:cat:${fixture.lavash.categoryId}`,
  });
  assert.ok(
    sentTelegramPayloads.some((payload) =>
      payload.reply_markup?.inline_keyboard
        ?.flat()
        .some(
          (button) =>
            button.callback_data === `cust:prod:${fixture.lavash.id}` ||
            button.callback_data.startsWith(`cust:qprod:${fixture.lavash.id}:`),
        ),
    ),
    "Lavash category must expose real products directly without old meat family callbacks",
  );
  assert.ok(
    !sentTelegramPayloads.some((payload) =>
      JSON.stringify(payload.reply_markup ?? {}).includes("cust:qadd:lavash"),
    ),
    "Lavash category must not expose removed cust:qadd family callbacks",
  );

  await telegramOrdering.handleCustomerCallback({
    id: "step-catalog-burger-category",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:cat:${fixture.burger.categoryId}`,
  });
  assert.ok(
    sentTelegramPayloads.some((payload) =>
      payload.reply_markup?.inline_keyboard
        ?.flat()
        .some(
          (button) =>
            button.callback_data === `cust:prod:${fixture.burger.id}` ||
            button.callback_data.startsWith(`cust:qprod:${fixture.burger.id}:`),
        ),
    ),
    "Burger category must expose real products directly without old meat family callbacks",
  );
  assert.ok(
    !sentTelegramPayloads.some((payload) =>
      JSON.stringify(payload.reply_markup ?? {}).includes("cust:qadd:burger"),
    ),
    "Burger category must not expose removed cust:qadd family callbacks",
  );

  await Promise.all([
    telegramOrdering.handleCustomerCallback({
      id: "step-current-simple-add-1",
      message: { chat: { id: fixture.telegramChatId } },
      from: { id: fixture.telegramUserId },
      data: `cust:qprod:${fixture.simple.id}:${fixture.simple.categoryId}:1`,
    }),
    telegramOrdering.handleCustomerCallback({
      id: "step-current-simple-add-2",
      message: { chat: { id: fixture.telegramChatId } },
      from: { id: fixture.telegramUserId },
      data: `cust:qprod:${fixture.simple.id}:${fixture.simple.categoryId}:1`,
    }),
  ]);

  const mergedCart = await prisma.cart.findFirstOrThrow({
    where: { customerId: fixture.telegramCustomer.id },
    include: { items: true },
    orderBy: { updatedAt: "desc" },
  });
  assert.equal(
    mergedCart.items.length,
    1,
    "equivalent concurrent quick-adds must merge",
  );
  assert.equal(mergedCart.items[0]?.productId, fixture.simple.id);
  assert.equal(mergedCart.items[0]?.variantId, fixture.simple.variants[0]?.id);
  assert.equal(mergedCart.items[0]?.quantity.toNumber(), 2);

  await prisma.cartItem.update({
    where: { id: mergedCart.items[0]!.id },
    data: {
      modifierSnapshot: [{ modifierId: fixture.modifier.id, quantity: 1 }],
    },
  });
  await telegramOrdering.handleCustomerCallback({
    id: "step-current-simple-plain-after-modified",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:qprod:${fixture.simple.id}:${fixture.simple.categoryId}:1`,
  });
  assert.equal(
    await prisma.cartItem.count({ where: { cartId: mergedCart.id } }),
    2,
    "same product with modifiers must not merge with plain quick-add",
  );

  await telegramOrdering.handleCustomerCallback({
    id: "step-current-lavash-variant-add",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:addv:${fixture.lavash.variants[0]!.id}`,
  });
  assert.equal(
    await prisma.cartItem.count({ where: { cartId: mergedCart.id } }),
    3,
    "different product/variant selections must remain separate",
  );

  await telegramOrdering.handleCustomerCallback({
    id: "step-current-burger-variant-add",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:addv:${fixture.burger.variants[0]!.id}`,
  });
  const bundleComponentIds = fixture.set.bundleItems.flatMap((item) =>
    item.componentProductId ? [item.componentProductId] : [],
  );
  const bundleComponentCountBeforeSet = await prisma.cartItem.count({
    where: {
      cartId: mergedCart.id,
      productId: { in: bundleComponentIds },
    },
  });
  await telegramOrdering.handleCustomerCallback({
    id: "step-current-set-variant-add",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:addv:${fixture.set.variants[0]!.id}`,
  });
  const cartWithSet = await prisma.cart.findFirstOrThrow({
    where: { customerId: fixture.telegramCustomer.id },
    include: { items: true },
    orderBy: { updatedAt: "desc" },
  });
  assert.equal(
    cartWithSet.items.filter((item) => item.productId === fixture.set.id)
      .length,
    1,
  );
  assert.equal(
    cartWithSet.items.filter((item) =>
      bundleComponentIds.includes(item.productId),
    ).length,
    bundleComponentCountBeforeSet,
    "set quick add must not add bundle components as separately charged cart lines",
  );

  await prisma.cart.deleteMany({
    where: { customerId: fixture.telegramCustomer.id },
  });
}

function telegramConfirmation(cartId: string): string {
  const prefix = "cust:confirm:" + cartId + ":";
  const data = sentTelegramPayloads.at(-1)?.reply_markup?.inline_keyboard?.flat()
    .find((button) => button.callback_data.startsWith(prefix))?.callback_data;
  assert.ok(data && data.length <= 64, "expected checkout revision from the rendered confirmation button");
  return data;
}

async function proveInteractiveTelegramCheckout(
  prisma: PrismaService,
  engine: CustomerOrderEngineService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
) {
  const { cartId } = await createTelegramReadyCart(prisma, fixture);
  const cart = new TelegramCartService(prisma, new TelegramCustomerScreenService());
  const checkout = new TelegramInteractiveCheckout(prisma, {} as BranchesService, cart, engine, new RedisCacheService());
  const customer = { id: fixture.telegramCustomer.id, name: fixture.telegramCustomer.name };
  const line = await prisma.cartItem.findFirstOrThrow({ where: { cartId } });
  const attempts = await Promise.all([
    cart.changeQuantity(customer.id, line.id, "inc", 1),
    cart.changeQuantity(customer.id, line.id, "inc", 1),
  ]);
  assert.deepEqual(attempts.sort(), [false, true]);
  assert.equal(await cart.changeQuantity("other-customer", line.id, "remove", 2), false);
  assert.equal(await cart.changeQuantity(customer.id, line.id, "dec", 2), true);
  const updated = await prisma.cartItem.findUniqueOrThrow({ where: { id: line.id } });
  assert.equal(updated.quantity.toNumber(), 1);
  assert.deepEqual(updated.modifierSnapshot, line.modifierSnapshot);
  const snapshot = await orderGraphCounts(prisma);
  const quote = await checkout.quote(fixture.branch.tenantId, customer, { branchId: fixture.branch.id });
  const first = await checkout.confirm(customer, quote.ref);
  assert.deepEqual(await checkout.confirm(customer, quote.ref), first);
  assert.equal((await orderGraphCounts(prisma)).orders, snapshot.orders + 1);
  assert.equal(await prisma.cartItem.count({ where: { cartId } }), 0);
  assert.ok((await checkout.tracking(customer)).some((order) => order.number === first.number));
  await prisma.telegramCheckoutSession.deleteMany({ where: { customerId: customer.id, chatId: fixture.telegramChatId } });
}

async function proveTelegramCheckoutSession(
  prisma: PrismaService,
  telegramOrdering: TelegramCustomerOrderingService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  await telegramOrdering.handleCustomerCallback({
    id: "step8-checkout",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: "cust:checkout",
  });
  await telegramOrdering.handleCustomerCallback({
    id: "step8-type-pickup",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: "cust:type:PICKUP",
  });

  const session = await prisma.telegramCheckoutSession.findUniqueOrThrow({
    where: {
      customerId_chatId: {
        customerId: fixture.telegramCustomer.id,
        chatId: fixture.telegramChatId,
      },
    },
  });
  assert.equal(session.branchId, fixture.branch.id);
  assert.equal(session.orderType, CustomerOrderType.PICKUP);
  assert.equal(session.step, "SUMMARY");
}

async function createTelegramReadyCart(
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
) {
  const cart = await prisma.cart.create({
    data: {
      customerId: fixture.telegramCustomer.id,
      items: {
        create: {
          productId: fixture.configurable.id,
          variantId: fixture.variant.id,
          quantity: new Prisma.Decimal(1),
          modifierSnapshot: [{ modifierId: fixture.modifier.id, quantity: 1 }],
        },
      },
    },
  });
  await prisma.telegramCheckoutSession.upsert({
    where: {
      customerId_chatId: {
        customerId: fixture.telegramCustomer.id,
        chatId: fixture.telegramChatId,
      },
    },
    create: {
      customerId: fixture.telegramCustomer.id,
      chatId: fixture.telegramChatId,
      branchId: fixture.branch.id,
      orderType: CustomerOrderType.PICKUP,
      step: "SUMMARY",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
    update: {
      branchId: fixture.branch.id,
      orderType: CustomerOrderType.PICKUP,
      step: "SUMMARY",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  return { cartId: cart.id };
}

async function proveTelegramNewOrderAfterSuccess(
  prisma: PrismaService,
  telegramOrdering: TelegramCustomerOrderingService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  assert.equal(
    await prisma.telegramCheckoutSession.count({
      where: {
        customerId: fixture.telegramCustomer.id,
        chatId: fixture.telegramChatId,
      },
    }),
    0,
    "new Telegram order must start after the previous checkout session was cleared",
  );

  await telegramOrdering.handleCustomerCallback({
    id: "step15-post-success-simple-add",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: `cust:qprod:${fixture.simple.id}:${fixture.simple.categoryId}:1`,
  });
  const cart = await prisma.cart.findFirstOrThrow({
    where: { customerId: fixture.telegramCustomer.id },
    orderBy: { updatedAt: "desc" },
    include: { items: true },
  });
  assert.equal(
    cart.items.length,
    1,
    "post-success quick-add should create a new cart line",
  );

  await telegramOrdering.handleCustomerCallback({
    id: "step15-post-success-checkout",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: "cust:checkout",
  });
  await telegramOrdering.handleCustomerCallback({
    id: "step15-post-success-type-pickup",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: "cust:type:PICKUP",
  });
  const session = await prisma.telegramCheckoutSession.findUniqueOrThrow({
    where: {
      customerId_chatId: {
        customerId: fixture.telegramCustomer.id,
        chatId: fixture.telegramChatId,
      },
    },
  });
  assert.equal(session.branchId, fixture.branch.id);
  assert.equal(session.orderType, CustomerOrderType.PICKUP);
  assert.equal(session.step, "SUMMARY");
  assert.equal(
    session.address,
    null,
    "new pickup checkout must not inherit old address",
  );
  assert.equal(session.note, null, "new checkout must not inherit old note");

  const beforeConfirm = await orderGraphCounts(prisma);
  await telegramOrdering.handleCustomerCallback({
    id: "step15-post-success-confirm",
    message: { chat: { id: fixture.telegramChatId } },
    from: { id: fixture.telegramUserId },
    data: telegramConfirmation(cart.id),
  });
  const afterConfirm = await orderGraphCounts(prisma);
  assert.equal(afterConfirm.orders, beforeConfirm.orders + 1);
  assert.equal(afterConfirm.kitchenTickets, beforeConfirm.kitchenTickets + 1);
  assert.equal(
    await prisma.cartItem.count({ where: { cartId: cart.id } }),
    0,
    "second Telegram order cart must be cleared after success",
  );
  assert.equal(
    await prisma.telegramCheckoutSession.count({
      where: {
        customerId: fixture.telegramCustomer.id,
        chatId: fixture.telegramChatId,
      },
    }),
    0,
    "second Telegram order session must be cleared after success",
  );
}

async function proveOrderGraph(
  prisma: PrismaService,
  customerOrderId: string,
  expected: {
    customerId: string;
    branchId: string;
    source: OrderSource;
    expectedDeliveryFee: Prisma.Decimal;
    expectedSubtotal: Prisma.Decimal;
    expectedTotal: Prisma.Decimal;
    expectedModifierName: string;
  },
): Promise<void> {
  const customerOrder = await prisma.customerOrder.findUniqueOrThrow({
    where: { id: customerOrderId },
    include: {
      attempt: true,
      order: {
        include: {
          branch: { select: { tenantId: true } },
          items: true,
          kitchenTickets: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
        },
      },
    },
  });

  assert.equal(customerOrder.customerId, expected.customerId);
  assert.equal(customerOrder.branchId, expected.branchId);
  assert.equal(customerOrder.order.source, expected.source);
  assert.equal(customerOrder.order.status, OrderStatus.CONFIRMED);
  assert.equal(customerOrder.order.items.length, 1);
  assert.equal(customerOrder.order.kitchenTickets.length, 1);
  assert.ok(customerOrder.order.statusHistory.length >= 2);
  assert.equal(customerOrder.attempt?.status, "COMPLETED");
  const notification = await prisma.notificationOutbox.findUniqueOrThrow({
    where: {
      tenantId_dedupeKey: {
        tenantId: customerOrder.order.branch.tenantId,
        dedupeKey: `staff_new_order:${customerOrder.order.id}`,
      },
    },
  });
  assert.equal(notification.kind, "staff_new_order");
  assert.equal(notification.orderId, customerOrder.order.id);
  assert.equal(notification.status, "PENDING");
  assert.equal(
    customerOrder.order.deliveryFeeTotal.toFixed(2),
    expected.expectedDeliveryFee.toFixed(2),
  );
  assert.equal(
    customerOrder.order.total.toFixed(2),
    expected.expectedTotal.toFixed(2),
  );

  const item = customerOrder.order.items[0]!;
  assert.equal(
    item.totalPrice.toFixed(2),
    expected.expectedSubtotal.toFixed(2),
  );
  const modifiers = item.modifierSnapshot;
  assert.ok(Array.isArray(modifiers));
  assert.equal(
    (modifiers[0] as { name?: string }).name,
    expected.expectedModifierName,
  );
}

async function proveRollbackSafety(
  orderEngine: CustomerOrderEngineService,
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const before = await orderGraphCounts(prisma);
  await assert.rejects(() =>
    orderEngine.createOnlineOrder(fixture.webCustomer.id, {
      branchId: fixture.branch.id,
      idempotencyKey: "step8-invalid-modifier",
      name: fixture.webCustomer.name,
      type: OnlineOrderTypeDto.PICKUP,
      paymentMethod: OnlinePaymentMethodDto.CASH,
      items: [
        {
          productId: fixture.configurable.id,
          variantId: fixture.variant.id,
          quantity: 1,
          modifiers: [{ modifierId: "missing_modifier", quantity: 1 }],
        },
      ],
    }),
  );
  assert.deepEqual(
    await orderGraphCounts(prisma),
    before,
    "invalid modifier must not leave partial order graph",
  );
}

async function proveUnsupportedCustomerPayments(
  orderEngine: CustomerOrderEngineService,
  prisma: PrismaService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
): Promise<void> {
  const before = await orderGraphCounts(prisma);

  for (const paymentMethod of ["CLICK", "PAYME", "CARD"] as const) {
    await assert.rejects(() =>
      orderEngine.createOnlineOrder(fixture.webCustomer.id, {
        branchId: fixture.branch.id,
        idempotencyKey: `step11-unsupported-${paymentMethod}-${fixture.runId}`,
        name: fixture.webCustomer.name,
        type: OnlineOrderTypeDto.PICKUP,
        paymentMethod: paymentMethod as unknown as OnlinePaymentMethodDto,
        items: [
          {
            productId: fixture.configurable.id,
            variantId: fixture.variant.id,
            quantity: 1,
          },
        ],
      }),
    );
  }

  assert.deepEqual(
    await orderGraphCounts(prisma),
    before,
    "unsupported customer payment methods must not create order graph rows",
  );
}

async function proveHistoryAndOwnership(
  customersService: CustomersService,
  fixture: Awaited<ReturnType<typeof createFixture>>,
  orders: { webCustomerOrderId: string; telegramCustomerOrderId: string },
): Promise<void> {
  const webHistory = await customersService.listCustomerOrders(
    fixture.webCustomer.id,
    {
      limit: 50,
      offset: 0,
    },
  );
  assert.ok(webHistory.some((order) => order.id === orders.webCustomerOrderId));

  const telegramHistory = await customersService.listCustomerOrders(
    fixture.telegramCustomer.id,
    { limit: 50, offset: 0 },
  );
  assert.ok(
    telegramHistory.some(
      (order) => order.id === orders.telegramCustomerOrderId,
    ),
  );

  await assert.rejects(() =>
    customersService.getCustomerOrder(
      fixture.otherCustomer.id,
      orders.webCustomerOrderId,
    ),
  );
}

async function latestCustomerOrder(prisma: PrismaService, customerId: string) {
  return prisma.customerOrder.findFirstOrThrow({
    where: { customerId },
    orderBy: { createdAt: "desc" },
  });
}

async function orderGraphCounts(prisma: PrismaService) {
  const [
    orders,
    customerOrders,
    attempts,
    orderItems,
    statusHistory,
    kitchenTickets,
    notificationOutbox,
    receipts,
    printJobs,
  ] = await Promise.all([
    prisma.order.count(),
    prisma.customerOrder.count(),
    prisma.customerOrderAttempt.count(),
    prisma.orderItem.count(),
    prisma.orderStatusHistory.count(),
    prisma.kitchenTicket.count(),
    prisma.notificationOutbox.count(),
    prisma.receipt.count(),
    prisma.printJob.count(),
  ]);

  return {
    attempts,
    customerOrders,
    kitchenTickets,
    notificationOutbox,
    orderItems,
    orders,
    printJobs,
    receipts,
    statusHistory,
  };
}

function assertIsolatedDatabase(): void {
  if (process.env.MAZETTO_E2E_ISOLATED_DB !== "1") {
    throw new Error(
      "MAZETTO_E2E_ISOLATED_DB=1 is required for this DB E2E script",
    );
  }

  assertDisposableLoopbackDatabase(
    process.env.DATABASE_URL,
    /^(?:step8_qa|mazetto_step8_release_[0-9]+_[0-9]+)$/,
    ["5432", "5433", "15432"],
  );
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
