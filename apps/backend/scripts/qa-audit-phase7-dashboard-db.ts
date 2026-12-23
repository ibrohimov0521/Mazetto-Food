import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { DashboardService } from "../src/modules/dashboard/dashboard.service";
import { CustomersService } from "../src/modules/customers/customers.service";
import { PrismaService } from "../src/prisma/prisma.service";

async function run() {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(target.hostname, "127.0.0.1", "Use the isolated database");
  assert.equal(target.pathname, "/mazetto_phase7_qa");
  const prisma = new PrismaService();
  const rollback = new Error("rollback isolated dashboard fixtures");
  try {
    await prisma.$transaction(async (tx) => {
      const [tenant] = await tx.restaurantTenant.findMany({ where: { status: "ACTIVE" }, take: 2 });
      assert.ok(tenant, "Migrations have a baseline restaurant");
      assert.equal(await tx.restaurantTenant.count({ where: { status: "ACTIVE" } }), 1);
      const suffix = randomUUID().slice(0, 8);
      const actor = {
        id: "fixture-dashboard-agent", tenantId: tenant.id, membershipId: "fixture-dashboard-membership",
        roles: ["SUPER_ADMIN"], isGlobalScope: true,
        permissions: ["ADMIN_ACCESS", "DASHBOARD_VIEW", "ORDER_VIEW", "RECEIPT_VIEW", "INVENTORY_VIEW", "SHIFT_VIEW_BRANCH", "COURIER_MANAGE"],
      } satisfies AuthenticatedUser;
      await Promise.all(["INVENTORY", "DELIVERY"].map(code => tx.tenantFeature.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code } },
        create: { tenantId: tenant.id, code, isEnabled: true },
        update: { isEnabled: true },
      })));
      const other = await tx.restaurantTenant.create({ data: { code: "QA-AUDIT-" + suffix, name: "Fixture only", status: "PROVISIONING" } });
      const [one, two, foreign] = await Promise.all([
        tx.branch.create({ data: { tenantId: tenant.id, code: "QA-ONE-" + suffix, name: "Fixture one" } }),
        tx.branch.create({ data: { tenantId: tenant.id, code: "QA-TWO-" + suffix, name: "Fixture two" } }),
        tx.branch.create({ data: { tenantId: other.id, code: "QA-FOREIGN-" + suffix, name: "Fixture foreign" } }),
      ]);
      const role = await tx.role.upsert({ where: { code: "COURIER" }, create: { code: "COURIER", name: "Courier fixture" }, update: {} });
      const courierUser = await tx.user.create({ data: { roles: { create: { roleId: role.id } } } });
      const staffOne = await tx.employee.create({ data: { branchId: one.id, userId: courierUser.id, firstName: "Fixture courier", employeeCode: "QA-C-" + suffix } });
      const staffTwo = await tx.employee.create({ data: { branchId: two.id, firstName: "Fixture staff", employeeCode: "QA-S-" + suffix } });
      const authoritativelyLow = await tx.ingredient.create({ data: { tenantId: tenant.id, name: "Fixture item", unit: "PIECE", minimumStock: 2, currentStock: 500 } });
      const outOfStock = await tx.ingredient.create({ data: { tenantId: tenant.id, name: "Fixture second item", unit: "PIECE", minimumStock: 0, currentStock: 500 } });
      const hidden = await tx.ingredient.create({ data: { tenantId: tenant.id, name: "Fixture disabled item", unit: "PIECE", minimumStock: 10, isActive: false } });
      const foreignLow = await tx.ingredient.create({ data: { tenantId: other.id, name: "Foreign fixture item", unit: "PIECE", minimumStock: 2 } });
      const foreignHidden = await tx.ingredient.create({ data: { tenantId: other.id, name: "Foreign fixture disabled item", unit: "PIECE", minimumStock: 10, isActive: false } });
      let fixture = 0;
      for (const b of [one, two, foreign]) {
        const order = await tx.order.create({ data: { tenantId: b.tenantId, branchId: b.id, orderNumber: "AUDIT-OPEN-" + suffix + "-" + fixture++, type: "TAKEAWAY", status: "READY", source: "POS" } });
        const receipt = await tx.receipt.create({ data: { orderId: order.id, branchId: b.id, receiptNumber: "AUDIT-PRINT-" + suffix + "-" + fixture++, total: 100 } });
        await tx.printJob.create({ data: { receiptId: receipt.id, branchId: b.id, status: "DEAD_LETTER", payload: {} } });
        const warehouse = await tx.warehouse.create({ data: { branchId: b.id, name: "Fixture only" } });
        await tx.stock.create({ data: { warehouseId: warehouse.id, ingredientId: b.id === foreign.id ? foreignLow.id : authoritativelyLow.id, quantity: 2 } });
        await tx.stock.create({ data: { warehouseId: warehouse.id, ingredientId: b.id === foreign.id ? foreignHidden.id : hidden.id, quantity: 0 } });
        if (b.id === one.id) await tx.stock.create({ data: { warehouseId: warehouse.id, ingredientId: outOfStock.id, quantity: 0 } });
      }
      await tx.order.create({ data: { tenantId: tenant.id, branchId: one.id, orderNumber: "AUDIT-ROUTE-" + suffix, type: "DELIVERY", status: "SERVED", source: "POS", servedById: staffOne.id } });
      await tx.order.create({ data: { tenantId: tenant.id, branchId: one.id, orderNumber: "AUDIT-FINISHED-" + suffix, type: "DELIVERY", status: "COMPLETED", source: "POS", servedById: staffOne.id } });
      await tx.shift.createMany({ data: [
        { branchId: one.id, employeeId: staffOne.id, shiftNumber: 1, status: "CLOSED", cashDifference: -20, closedAt: new Date() },
        { branchId: one.id, employeeId: staffOne.id, shiftNumber: 2, status: "CLOSED", cashDifference: 0, closedAt: new Date() },
        { branchId: one.id, employeeId: staffOne.id, shiftNumber: 3, status: "CLOSED", cashDifference: 50, closedAt: new Date(), adminArchivedAt: new Date() },
        { branchId: two.id, employeeId: staffTwo.id, shiftNumber: 1, status: "CLOSED", cashDifference: 30, closedAt: new Date() },
      ] });
      const dashboard = new DashboardService(tx as unknown as PrismaService);
      const scoped = { ...actor, roles: ["ADMIN"], isGlobalScope: false, branchId: one.id };
      assert.deepEqual(await dashboard.getOperations(scoped), { counts: { openOrders: 1, failedPrints: 1, lowStock: 2, cashDifferences: 1, activeCouriers: 1 } });
      assert.deepEqual(await dashboard.getOperations(actor, two.id), { counts: { openOrders: 1, failedPrints: 1, lowStock: 1, cashDifferences: 1, activeCouriers: 0 } });
      await assert.rejects(() => dashboard.getOperations(scoped, two.id));
      await assert.rejects(() => dashboard.getOperations(actor, foreign.id));
      assert.deepEqual(await dashboard.getOperations({ ...scoped, permissions: ["ADMIN_ACCESS", "DASHBOARD_VIEW", "ORDER_VIEW"] }), {
        counts: { openOrders: 1 },
      });
      const category = await tx.category.create({ data: { branchId: one.id, code: "QA-PICKS-" + suffix, name: "Fixture catalog" } });
      const rivalCategory = await tx.category.create({ data: { branchId: foreign.id, code: "QA-RIVAL-" + suffix, name: "Foreign fixture catalog" } });
      const picked = await tx.product.create({ data: { branchId: one.id, categoryId: category.id, code: "QA-PICK-" + suffix, name: "Favorite SKU", sellingPrice: 100 } });
      const previous = await tx.product.create({ data: { branchId: one.id, categoryId: category.id, code: "QA-PREV-" + suffix, name: "Previous SKU", sellingPrice: 200 } });
      const unavailable = await tx.product.create({ data: { branchId: one.id, categoryId: category.id, code: "QA-HIDDEN-" + suffix, name: "Unavailable SKU", sellingPrice: 300, isAvailable: false } });
      const foreignPick = await tx.product.create({ data: { branchId: foreign.id, categoryId: rivalCategory.id, code: "QA-X-" + suffix, name: "Foreign SKU", sellingPrice: 400 } });
      const mine = await tx.customer.create({ data: { tenantId: tenant.id, name: "Fixture owner", phone: "+998900000071" } });
      const teammate = await tx.customer.create({ data: { tenantId: tenant.id, name: "Other fixture", phone: "+998900000072" } });
      const foreignCustomer = await tx.customer.create({ data: { tenantId: other.id, name: "Foreign fixture", phone: "+998900000071" } });
      await tx.customerFavorite.createMany({ data: [
        { customerId: mine.id, productId: picked.id },
        { customerId: mine.id, productId: unavailable.id },
        { customerId: mine.id, productId: foreignPick.id }, // Inconsistent legacy data still does not leave the endpoint.
        { customerId: teammate.id, productId: previous.id },
        { customerId: foreignCustomer.id, productId: foreignPick.id },
      ] });
      const complete = await tx.order.create({ data: { tenantId: tenant.id, branchId: one.id, orderNumber: "AUDIT-REPEAT-" + suffix, type: "TAKEAWAY", status: "SERVED", source: "WEB" } });
      await tx.customerOrder.create({ data: { customerId: mine.id, branchId: one.id, orderId: complete.id, type: "PICKUP" } });
      await tx.orderItem.createMany({ data: [
        { orderId: complete.id, productId: previous.id, productName: "Previous SKU", quantity: 1, unitPrice: 190, totalPrice: 190 },
        { orderId: complete.id, productId: foreignPick.id, productName: "Foreign SKU", quantity: 1, unitPrice: 400, totalPrice: 400 },
      ] });
      const repeat = new CustomersService(tx as unknown as PrismaService, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
      assert.deepEqual(await repeat.getRepeatProductIds(mine.id, tenant.id), { productIds: [picked.id, previous.id] });
      assert.deepEqual(await repeat.getRepeatProductIds(teammate.id, tenant.id), { productIds: [previous.id] });
      assert.deepEqual(await repeat.getRepeatProductIds(mine.id, other.id), { productIds: [] });
      assert.deepEqual(await repeat.getRepeatProductIds(foreignCustomer.id, tenant.id), { productIds: [] });
      await tx.restaurantTenant.update({ where: { id: other.id }, data: { status: "ACTIVE" } });
      assert.equal((await dashboard.getOperations(scoped)).counts.lowStock, null, "Unknown, not zero, for ambiguous legacy inventory ownership");
      throw rollback;
    }, { timeout: 30000 }).catch((error: unknown) => { if (error !== rollback) throw error; });
    console.log("Isolated PostgreSQL: actual inventory thresholds, branch-scoped metrics, own repeat picks and foreign catalog/account denial; rolled back.");
  } finally {
    await prisma.onModuleDestroy();
  }
}
void run();
