import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { AdminSearchService } from "../src/modules/admin-search/admin-search.service";
import { PrismaService } from "../src/prisma/prisma.service";

async function run() {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://none@invalid/");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/mazetto_search_fixture");
  assert.notEqual(url.port, "5432");
  const db = new PrismaService();
  try {
    const search = new AdminSearchService(db);
    // Disposable DB. The seeded default restaurant is deliberately made inactive
    // to test both catalogue-permitted and multi-tenant fail-closed cases.
    await db.restaurantTenant.updateMany({ data: { status: "SUSPENDED" } });
    const tenant = await db.restaurantTenant.create({ data: { code: "qa-search-a", name: "A", status: "ACTIVE" } });
    const foreignTenant = await db.restaurantTenant.create({ data: { code: "qa-search-b", name: "B", status: "SUSPENDED" } });
    const branch = await db.branch.create({ data: { tenantId: tenant.id, code: "SQA1", name: "Test main" } });
    const otherBranch = await db.branch.create({ data: { tenantId: tenant.id, code: "SQA2", name: "Test other" } });
    const foreignBranch = await db.branch.create({ data: { tenantId: foreignTenant.id, code: "SQA3", name: "Test foreign" } });
    const actor: AuthenticatedUser = {
      id: "qa-role", tenantId: tenant.id, membershipId: "tenant-actor", isGlobalScope: false, branchId: branch.id,
      roles: ["BRANCH_MANAGER"], permissions: [
        "ADMIN_ACCESS", "MENU_VIEW", "ORDER_VIEW", "RECEIPT_VIEW", "CUSTOMER_VIEW", "STAFF_VIEW", "SHIFT_VIEW_BRANCH",
      ],
    };
    const category = await db.category.create({ data: { code: "QAS", name: "QA category" } });
    const product = await db.product.create({ data: { categoryId: category.id, code: "FIND-1", name: "Find lavash", sellingPrice: 100 } });
    const hiddenProduct = await db.product.create({ data: { categoryId: category.id, branchId: otherBranch.id, code: "FIND-1", name: "Find other", sellingPrice: 100 } });
    const staff = await db.user.create({ data: {
      displayName: "Find staff", passwordHash: "fixture-secret",
      tenantMemberships: { create: { tenantId: tenant.id, branchId: branch.id, status: "ACTIVE" } },
      employee: { create: { branchId: branch.id, employeeCode: "FIND-1", firstName: "Fixture" } },
    } });
    assert.ok(staff);
    const employee = await db.employee.findUniqueOrThrow({where:{ userId: staff.id }});
    const shift = await db.shift.create({data:{branchId:branch.id, employeeId:employee.id, shiftNumber:123}});
    const date = new Date(); date.setUTCHours(0,0,0,0);
    const order = await db.order.create({ data: {
      tenantId: tenant.id, branchId: branch.id, type: "TAKEAWAY", source: "TELEGRAM",
      orderNumber: "FIND-1", displayOrderNumber: "TG123", displayOrderDate: date, displayOrderSequence: 123,
      customerName: "Sensitive fixture name", customerPhone: "+998981234567",
    } });
    const otherOrder = await db.order.create({ data: {
      tenantId: tenant.id, branchId: otherBranch.id, type: "TAKEAWAY", source: "WEB", orderNumber: "OTHER-123",
    } });
    const receipt = await db.receipt.create({ data: { orderId: order.id, branchId: branch.id, receiptNumber: "FIND-1", total: 100, content: { secret: true } } });
    await db.receipt.create({ data: { orderId: otherOrder.id, branchId: otherBranch.id, receiptNumber: "OTHER-123", total: 100 } });
    const [customer, neighbor, tenantOut] = await Promise.all([
      db.customer.create({ data: { tenantId: tenant.id, name: "Find friend", phone: "+998981234567", email: "private@example.invalid" } }),
      db.customer.create({ data: { tenantId: tenant.id, name: "Find neighbor", phone: "+998981234568" } }),
      db.customer.create({ data: { tenantId: foreignTenant.id, name: "Find outside", phone: "+998981234567" } }),
    ]);
    await Promise.all([
      db.customerOrder.create({ data: { customerId: customer.id, branchId: branch.id, orderId: order.id, type: "PICKUP" } }),
      db.customerOrder.create({ data: { customerId: neighbor.id, branchId: otherBranch.id, orderId: otherOrder.id, type: "PICKUP" } }),
    ]);
    const results = await search.search("Find", actor);
    const items = (kind: string, value = results) => value.groups.find((group) => group.kind === kind)?.items ?? [];
    assert.deepEqual(items("products").map(({id}) => id), [product.id]);
    assert.equal(items("products")[0]?.href, "/admin/products?productId=" + product.id);
    assert.equal(items("staff")[0]?.href, "/admin/staff?staffId=" + staff.id);
    assert.deepEqual(items("customers").map(({id}) => id), [customer.id]);
    const global = { ...actor, isGlobalScope: true, roles: ["ADMIN"] };
    const tenantCustomers = items("customers", await search.search("Find", global));
    assert.deepEqual(tenantCustomers.map(({ id }) => id), [customer.id, neighbor.id]);
    assert.equal(tenantCustomers.some(({ id }) => id === tenantOut.id), false);
    const exact = await search.search("find-1", actor);
    assert.equal(items("receipts", exact)[0]?.href, "/admin/receipts?receiptId=" + receipt.id);
    assert.equal(items("orders", exact)[0]?.href, "/admin/orders/" + order.id);
    assert.equal(items("orders", await search.search("#tg123", actor))[0]?.id, order.id);
    assert.equal(items("shifts", await search.search("#123", actor))[0]?.id, shift.id);
    assert.deepEqual((await search.search("OTHER-123", actor)).groups, []);
    assert.deepEqual((await search.search("Find", {...actor, permissions: ["ADMIN_ACCESS", "ORDER_VIEW"] })).groups, []);
    const phone = await search.search("+998 (98) 123-45-67", actor);
    assert.deepEqual(items("customers", phone).map(({id}) => id), [customer.id]);
    for (const set of [results, exact, phone]) {
      assert.doesNotMatch(JSON.stringify(set), /fixture-secret|Sensitive fixture|private@example|981234567|hiddenProduct/);
    }
    assert.equal(items("products", results).some(({id}) => id === hiddenProduct.id), false);
    await assert.rejects(() => search.search("Find", {...actor, branchId: foreignBranch.id }), /authenticated tenant/);
    await assert.rejects(() => search.search("Find", {...actor, tenantId: foreignTenant.id, branchId:foreignBranch.id }), /not active/);
    await db.restaurantTenant.update({ where: { id: foreignTenant.id }, data: { status: "ACTIVE" } });
    assert.deepEqual(items("products", await search.search("Find", actor)), []);
    assert.deepEqual(items("customers", await search.search("Find", actor)).map(({id}) => id), [customer.id]);
    // Build enough same-tenant noise rows for selectivity to matter.
    await db.customer.createMany({ data: Array.from({ length: 600 }, (_, index) => ({
      tenantId: tenant.id, name: "Synthetic plan row", phone: "+9985000" + String(index).padStart(5, "0"),
    })) });
    await db.$executeRaw(Prisma.raw("ANALYZE customers"));
    // Tiny fixture tables normally choose a sequential scan. Turn it off in
    // this transaction solely to verify index eligibility, not latency or selectivity.
    await db.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.raw("SET LOCAL enable_seqscan = off"));
      const probes = [
        ["full order reference", Prisma.sql`EXPLAIN (COSTS OFF) SELECT "id" FROM "orders" WHERE "orderNumber" = ${order.orderNumber}`, "orders_orderNumber_key"],
        ["recent order sequence", Prisma.sql`EXPLAIN (COSTS OFF) SELECT "id" FROM "orders" WHERE "tenantId" = ${tenant.id} AND "source" = 'TELEGRAM' AND "displayOrderDate" >= ${date}::date AND "displayOrderSequence" = 123`, "orders_tenantId_source_displayOrder"],
        ["full receipt reference", Prisma.sql`EXPLAIN (COSTS OFF) SELECT "id" FROM "receipts" WHERE "receiptNumber" = ${receipt.receiptNumber}`, "receipts_receiptNumber_key"],
        ["shift in branch", Prisma.sql`EXPLAIN (COSTS OFF) SELECT "id" FROM "shifts" WHERE "branchId" = ${branch.id} AND "shiftNumber" = 123`, "shifts_branchId_shiftNumber_key"],
        ["tenant exact customer phone", Prisma.sql`EXPLAIN (COSTS OFF) SELECT "id" FROM "customers" WHERE "tenantId" = ${tenant.id} AND "phone" = ${customer.phone}`, "customers_tenantId_phone_key"],
      ] as const;
      for (const [label, query, expected] of probes) {
        const plan = await tx.$queryRaw<Array<{ "QUERY PLAN": string }>>(query);
        const describe = plan.map((row) => row["QUERY PLAN"]).join(" ");
        assert.ok(describe.includes(expected), label + ": " + describe);
        console.log("INDEX eligible:", label, describe);
      }
    });
    console.log("PASS PostgreSQL: six result groups, narrow projections, branch/tenant and permission isolation, exact links");
  } finally {
    await db.onModuleDestroy();
  }
}

void run().catch((error) => { console.error(error); process.exitCode = 1; });
