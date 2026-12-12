import assert from "node:assert/strict";
import {
  OrderSource,
  OrderStatus,
  OrderType,
  PaymentStatus,
  ShiftType,
} from "@prisma/client";
import { assertDisposableLoopbackDatabase } from "./isolated-db-target";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import type { CreatePosCheckoutDto } from "../src/modules/orders/dto/pos-checkout.dto";
import { PrismaService } from "../src/prisma/prisma.service";
import { SettingsService } from "../src/modules/settings/settings.service";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { KitchenService } from "../src/modules/kitchen/kitchen.service";
import { OrdersService } from "../src/modules/orders/orders.service";
import { PaymentsService } from "../src/modules/payments/payments.service";
import { ReportsService } from "../src/modules/reports/reports.service";
import { CustomerCourierService } from "../src/modules/customers/customer-courier.service";

async function main() {
  assertDisposableLoopbackDatabase(
    process.env.DATABASE_URL,
    "mazetto_pos_delivery_qa",
    "55443",
  );
  const db = new PrismaService();
  await db.$connect();
  try {
    const nonce = Date.now().toString();
    const tenant = await db.restaurantTenant.findFirstOrThrow({
      where: { status: "ACTIVE" },
    });
    const branch = await db.branch.create({
      data: {
        tenantId: tenant.id,
        name: "QA POS delivery",
        code: "POS_DEL_" + nonce,
        isActive: true,
        deliveryEnabled: true,
      },
    });
    const feature = { tenantId: tenant.id, code: "DELIVERY" };
    await db.tenantFeature.upsert({
      where: { tenantId_code: feature },
      create: { ...feature, isEnabled: true },
      update: { isEnabled: true },
    });
    for (const [key, value] of Object.entries({
      customer_delivery_fee: "20000",
      kitchen_pos_orders_enabled: "false",
      cashier_payment_methods: "CASH,CARD",
    })) {
      const id = { tenantId: tenant.id, key };
      await db.setting.upsert({
        where: { tenantId_key: id },
        create: { ...id, value },
        update: { value },
      });
    }
    const category = await db.category.create({
      data: {
        branchId: branch.id,
        code: "DELIVERY_" + nonce,
        name: "QA delivery",
        isActive: true,
      },
    });
    const product = await db.product.create({
      data: {
        branchId: branch.id,
        categoryId: category.id,
        code: "QA_DEL_" + nonce,
        name: "QA Lavash",
        sellingPrice: 12000,
        isAvailable: true,
      },
    });
    for (const code of ["CASH", "CARD"])
      await db.paymentMethod.create({
        data: { branchId: branch.id, code, name: code, isActive: true },
      });
    async function staff(role: string) {
      const user = await db.user.create({
        data: {
          email: `qa-${role.toLowerCase()}-${nonce}@example.test`,
          displayName: role,
        },
      });
      const employee = await db.employee.create({
        data: {
          branchId: branch.id,
          userId: user.id,
          employeeCode: role + nonce,
          firstName: role,
          status: "ACTIVE",
        },
      });
      return {
        id: user.id,
        employeeId: employee.id,
        branchId: branch.id,
        tenantId: tenant.id,
        membershipId: "qa-" + user.id,
        roles: [role],
        permissions: [
          "POS_USE",
          "KITCHEN_VIEW",
          "KITCHEN_UPDATE",
          "COURIER_DELIVERY_VIEW",
          "COURIER_DELIVERY_UPDATE",
          "REPORT_VIEW",
        ],
      } satisfies AuthenticatedUser;
    }
    const cashier = await staff("CASHIER"),
      courier = await staff("COURIER"),
      cook = await staff("KITCHEN");
    const cashierShift = await db.shift.create({
      data: {
        branchId: branch.id,
        employeeId: cashier.employeeId,
        shiftNumber: 1,
        type: ShiftType.CASHIER,
      },
    });
    const courierShift = await db.shift.create({
      data: {
        branchId: branch.id,
        employeeId: courier.employeeId,
        shiftNumber: 2,
        type: ShiftType.CASHIER,
      },
    });
    // Real settings lookup; this fixture intentionally has no Redis dependency.
    const settings = new SettingsService(db, {
      getClient: () => null,
    } as never);
    const kitchen = new KitchenService(
      db,
      {
        emitOrderCreated() {},
        emitOrderConfirmed() {},
        emitOrderSentToKitchen() {},
        emitOrderStatusChanged() {},
      } as never,
    );
    const orders = new OrdersService(
      db,
      new InventoryService(db),
      kitchen,
      undefined,
      undefined,
      settings,
    );
    const payments = new PaymentsService(db, settings);
    const delivery = new CustomerCourierService(db, kitchen, payments);
    const dto: CreatePosCheckoutDto = {
      type: OrderType.DELIVERY,
      payLater: true,
      idempotencyKey: "delivery-later-" + nonce,
      delivery: {
        name: "QA Mijoz",
        phone: "+998901234567",
        address: "Toshkent, QA manzil, 12-uy",
        expectedFee: 20000,
      },
      items: [{ productId: product.id, quantity: 1 }],
    };
    await assert.rejects(
      () =>
        orders.createPosCheckout(
          { ...dto, delivery: { ...dto.delivery!, expectedFee: 0 } },
          cashier,
        ),
      /tarifi/,
    );
    const later = await orders.createPosCheckout(dto, cashier);
    assert.equal(
      (await orders.createPosCheckout(dto, cashier)).order.id,
      later.order.id,
    );
    assert.equal(later.order.total.toString(), "32000");
    assert.equal(later.order.paymentStatus, PaymentStatus.PENDING);
    assert.equal(later.order.shiftId, cashierShift.id);
    const laterDelivery = await db.customerOrder.findUniqueOrThrow({
      where: { orderId: later.order.id },
    });
    assert.equal(laterDelivery.customerId, null);
    assert.equal(
      await db.cashTransaction.count({ where: { orderId: later.order.id } }),
      0,
    );
    assert.equal(
      await db.revenueRecord.count({ where: { orderId: later.order.id } }),
      0,
    );
    assert.equal(
      await db.receipt.count({
        where: { orderId: later.order.id, documentType: "RECEIPT" },
      }),
      0,
    );
    assert.equal(
      await db.receipt.count({ where: { orderId: later.order.id, documentType: "ORDER_SLIP" } }),
      1,
    );
    await assert.rejects(
      () =>
        payments.processOrderPayment(
          {
            orderId: later.order.id,
            idempotencyKey: "cashier-must-not-collect-" + nonce,
            shiftId: cashierShift.id,
            payments: [{ paymentMethodCode: "CASH", amount: 32000 }],
          },
          cashier,
        ),
      /kuryer/,
    );

    const now = await orders.createPosCheckout(
      {
        ...dto,
        idempotencyKey: "delivery-now-" + nonce,
        payLater: false,
        payments: [{ paymentMethodCode: "CARD", amount: 32000 }],
      },
      cashier,
    );
    assert.equal(now.order.paymentStatus, PaymentStatus.PAID);
    const nowDelivery = await db.customerOrder.findUniqueOrThrow({
      where: { orderId: now.order.id },
    });
    const cardLater = await orders.createPosCheckout(
      { ...dto, idempotencyKey: "delivery-card-later-" + nonce },
      cashier,
    );
    const cardDelivery = await db.customerOrder.findUniqueOrThrow({
      where: { orderId: cardLater.order.id },
    });
    assert.equal(
      await db.cashTransaction.count({ where: { orderId: now.order.id } }),
      0,
    );
    const tillRevenue = await db.revenueRecord.findFirstOrThrow({
      where: { orderId: now.order.id },
    });
    assert.equal(tillRevenue.shiftId, cashierShift.id);
    assert.equal(tillRevenue.employeeId, cashier.employeeId);
    assert.equal(tillRevenue.amount.toString(), "32000");

    for (const id of [later.order.id, now.order.id, cardLater.order.id]) {
      const ticket = await db.kitchenTicket.findFirstOrThrow({
        where: { orderId: id },
      });
      assert.ok(
        (await kitchen.listOrders(cook)).some(
          (entry) => entry.id === ticket.id,
        ),
      );
      assert.equal(ticket.status, "COOKING");
      await kitchen.readyTicket(ticket.id, cook);
      assert.equal(
        (await db.order.findUniqueOrThrow({ where: { id } })).status,
        OrderStatus.READY,
      );
    }
    const queue = await delivery.listCourierDeliveryOrders(
      { limit: 20, offset: 0 },
      courier,
    );
    const pending = queue.find((row) => row.id === laterDelivery.id);
    assert.equal(pending?.customer?.phone, dto.delivery?.phone);
    assert.equal(pending?.order.outstandingAmount, "32000");
    assert.equal(
      queue.find((row) => row.id === nowDelivery.id)?.order.outstandingAmount,
      "0",
    );

    await assert.rejects(
      () => delivery.updateCourierOrderStatus(laterDelivery.id, { status: "SERVED" } as never, courier),
      /oshxona buyurtmani kuryerga topshirishi kerak/,
    );
    for (const id of [later.order.id, now.order.id, cardLater.order.id]) {
      const ticket = await db.kitchenTicket.findFirstOrThrow({ where: { orderId: id } });
      await kitchen.completeTicket(ticket.id, cook);
      assert.equal((await db.order.findUniqueOrThrow({ where: { id } })).status, OrderStatus.READY);
    }
    await delivery.updateCourierOrderStatus(
      laterDelivery.id,
      { status: "SERVED" } as never,
      courier,
    );
    await assert.rejects(
      () =>
        delivery.updateCourierOrderStatus(
          laterDelivery.id,
          {
            status: "COMPLETED",
            paymentMethodCode: "CASH",
            amount: 32000,
            shiftId: cashierShift.id,
          } as never,
          courier,
        ),
      /smenangizga/,
    );
    await assert.rejects(
      () =>
        delivery.updateCourierOrderStatus(
          laterDelivery.id,
          {
            status: "COMPLETED",
            paymentMethodCode: "CASH",
            amount: 31000,
            shiftId: courierShift.id,
          } as never,
          courier,
        ),
      /qolgan summa/,
    );
    await delivery.updateCourierOrderStatus(
      laterDelivery.id,
      {
        status: "COMPLETED",
        paymentMethodCode: "CASH",
        amount: 32000,
        shiftId: courierShift.id,
      } as never,
      courier,
    );
    await delivery.updateCourierOrderStatus(
      nowDelivery.id,
      { status: "SERVED" } as never,
      courier,
    );
    await delivery.updateCourierOrderStatus(
      nowDelivery.id,
      { status: "COMPLETED" } as never,
      courier,
    );
    assert.deepEqual(
      (await delivery.listCollectionMethods(courier))
        .map(({ code }) => code)
        .sort(),
      ["CARD", "CASH"],
    );
    await delivery.updateCourierOrderStatus(
      cardDelivery.id,
      { status: "SERVED" } as never,
      courier,
    );
    await assert.rejects(
      () =>
        delivery.updateCourierOrderStatus(
          cardDelivery.id,
          { status: "COMPLETED" } as never,
          courier,
        ),
      /To‘lov turini/,
    );
    await delivery.updateCourierOrderStatus(
      cardDelivery.id,
      {
        status: "COMPLETED",
        paymentMethodCode: "CARD",
        amount: 32000,
        shiftId: courierShift.id,
      } as never,
      courier,
    );
    assert.equal(
      await db.cashTransaction.count({
        where: { orderId: cardLater.order.id },
      }),
      0,
    );
    assert.equal(
      (
        await db.payment.findFirstOrThrow({
          where: { orderId: cardLater.order.id },
        })
      ).methodCode,
      "CARD",
    );
    assert.equal(
      (
        await db.revenueRecord.findFirstOrThrow({
          where: { orderId: cardLater.order.id },
        })
      ).shiftId,
      courierShift.id,
    );

    const collected = await db.revenueRecord.findMany({
      where: { orderId: later.order.id },
    });
    assert.deepEqual(
      collected.map((row) => [
        row.shiftId,
        row.employeeId,
        row.amount.toString(),
      ]),
      [[courierShift.id, courier.employeeId, "32000"]],
    );
    const physicalCash = await db.cashTransaction.findMany({
      where: { orderId: later.order.id },
    });
    assert.deepEqual(
      physicalCash.map((row) => [
        row.shiftId,
        row.employeeId,
        row.type,
        row.amount.toString(),
      ]),
      [[courierShift.id, courier.employeeId, "SALE", "32000"]],
    );
    assert.equal(
      await db.payment.count({ where: { orderId: now.order.id } }),
      1,
    );
    assert.equal(
      await db.payment.count({ where: { orderId: later.order.id } }),
      1,
    );
    assert.equal(
      await db.receipt.count({
        where: { orderId: later.order.id, documentType: "RECEIPT" },
      }),
      1,
    );
    const report = await new ReportsService(db).getSalesReport(
      { source: OrderSource.POS, branchId: branch.id },
      cashier,
    );
    assert.deepEqual(
      report.cashierBreakdown.map((row) => [
        row.cashier.id,
        row.amount.toString(),
      ]),
      [[cashier.employeeId, "32000"]],
    );
    assert.deepEqual(
      report.courierBreakdown.map((row) => [
        row.cashier.id,
        row.amount.toString(),
      ]),
      [[courier.employeeId, "64000"]],
    );
    console.log(
      "Verified POS delivery: card now, cash on delivery, true cashier/courier ledgers, receipts and report split.",
    );
  } finally {
    await db.onModuleDestroy();
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
