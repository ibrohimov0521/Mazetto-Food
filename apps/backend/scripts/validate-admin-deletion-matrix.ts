import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

type Surface = {
  name: string;
  controller: string;
  controllerPattern: RegExp;
  service: string;
  servicePattern: RegExp;
  ui: string;
  uiPattern: RegExp;
};

const surfaces: Surface[] = [
  {
    name: "mahsulotlar",
    controller: "apps/backend/src/modules/menu/menu.controller.ts",
    controllerPattern: /@Delete\("products\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/menu/menu.service.ts",
    servicePattern: /permanentlyDeleteProducts\(/,
    ui: "apps/pos-web/components/admin/admin-catalog.tsx",
    uiPattern: /\/menu\/products\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "kategoriyalar",
    controller: "apps/backend/src/modules/menu/menu.controller.ts",
    controllerPattern: /@Delete\("categories\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/menu/menu.service.ts",
    servicePattern: /permanentlyDeleteCategories\(/,
    ui: "apps/pos-web/components/admin/admin-categories.tsx",
    uiPattern: /\/menu\/categories\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "modifikatorlar",
    controller: "apps/backend/src/modules/menu/menu.controller.ts",
    controllerPattern: /@Delete\("modifiers\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/menu/menu.service.ts",
    servicePattern: /permanentlyDeleteModifiers\(/,
    ui: "apps/pos-web/components/admin/admin-modifiers.tsx",
    uiPattern: /\/menu\/modifiers\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "xodimlar",
    controller: "apps/backend/src/modules/staff/staff.controller.ts",
    controllerPattern: /@Delete\("bulk"\)/,
    service: "apps/backend/src/modules/staff/staff.service.ts",
    servicePattern: /deleteStaffBulk\(/,
    ui: "apps/pos-web/components/admin/admin-staff.tsx",
    uiPattern: /\/staff\/bulk[\s\S]*method: "DELETE"/,
  },
  {
    name: "mijozlar",
    controller: "apps/backend/src/modules/customers/customers.controller.ts",
    controllerPattern: /@Delete\("customers\/bulk"\)/,
    service: "apps/backend/src/modules/customers/customers.service.ts",
    servicePattern: /deleteCustomersBulk\(/,
    ui: "apps/pos-web/components/admin/admin-customers.tsx",
    uiPattern: /\/customers\/bulk[\s\S]*method: "DELETE"/,
  },
  {
    name: "qurilmalar",
    controller: "apps/backend/src/modules/devices/devices.controller.ts",
    controllerPattern: /@Delete\("bulk"\)/,
    service: "apps/backend/src/modules/devices/devices.service.ts",
    servicePattern: /deleteDevices\(/,
    ui: "apps/pos-web/components/admin/admin-devices.tsx",
    uiPattern: /\/devices\/bulk[\s\S]*method: "DELETE"/,
  },
  {
    name: "printerlar",
    controller: "apps/backend/src/modules/printers/printers.controller.ts",
    controllerPattern: /@Delete\("bulk"\)/,
    service: "apps/backend/src/modules/printers/printers.service.ts",
    servicePattern: /deletePrinters\(/,
    ui: "apps/pos-web/app/(shell)/admin/printers/page.tsx",
    uiPattern: /\/printers\/bulk[\s\S]*method: "DELETE"/,
  },
  {
    name: "filiallar",
    controller: "apps/backend/src/modules/branches/branches.controller.ts",
    controllerPattern: /@Delete\("bulk\/permanent"\)/,
    service: "apps/backend/src/modules/branches/branches.service.ts",
    servicePattern: /permanentlyDeleteBranches\(/,
    ui: "apps/pos-web/components/admin/admin-branches.tsx",
    uiPattern: /\/branches\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "zallar",
    controller: "apps/backend/src/modules/tables/tables.controller.ts",
    controllerPattern: /@Delete\("halls\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/tables/tables.service.ts",
    servicePattern: /permanentlyDeleteHalls\(/,
    ui: "apps/pos-web/components/admin/admin-branch-workspace.tsx",
    uiPattern: /\/halls\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "stollar",
    controller: "apps/backend/src/modules/tables/tables.controller.ts",
    controllerPattern: /@Delete\("tables\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/tables/tables.service.ts",
    servicePattern: /permanentlyDeleteTables\(/,
    ui: "apps/pos-web/components/admin/admin-branch-workspace.tsx",
    uiPattern: /\/tables\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "rollar",
    controller: "apps/backend/src/modules/roles/roles.controller.ts",
    controllerPattern: /@Delete\("roles\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/roles/roles.service.ts",
    servicePattern: /permanentlyDeleteRoles\(/,
    ui: "apps/pos-web/components/admin/admin-roles.tsx",
    uiPattern: /\/roles\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "supplierlar",
    controller: "apps/backend/src/modules/suppliers/suppliers.controller.ts",
    controllerPattern: /@Delete\("bulk"\)/,
    service: "apps/backend/src/modules/suppliers/suppliers.service.ts",
    servicePattern: /deleteSuppliersBulk\(/,
    ui: "apps/pos-web/components/admin/admin-suppliers.tsx",
    uiPattern: /\/suppliers\/bulk[\s\S]*method: "DELETE"/,
  },
  {
    name: "ingredientlar va omborlar",
    controller: "apps/backend/src/modules/inventory/inventory.controller.ts",
    controllerPattern: /@Delete\("ingredients\/bulk\/permanent"\)[\s\S]*@Delete\("warehouses\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/inventory/inventory.service.ts",
    servicePattern: /permanentlyDeleteIngredients\([\s\S]*permanentlyDeleteWarehouses\(/,
    ui: "apps/pos-web/components/admin/admin-inventory.tsx",
    uiPattern: /\/inventory\/\$\{kind\}\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "xarajat kategoriyalari",
    controller: "apps/backend/src/modules/expenses/expenses.controller.ts",
    controllerPattern: /@Delete\("categories\/bulk\/permanent"\)/,
    service: "apps/backend/src/modules/expenses/expenses.service.ts",
    servicePattern: /permanentlyDeleteCategories\(/,
    ui: "apps/pos-web/components/admin/admin-expenses.tsx",
    uiPattern: /\/expenses\/categories\/bulk\/permanent[\s\S]*method: "DELETE"/,
  },
  {
    name: "homepage slaydlar va aksiyalar",
    controller: "apps/backend/src/modules/homepage/homepage.controller.ts",
    controllerPattern: /@Delete\("hero-slides\/bulk"\)[\s\S]*@Delete\("promotions\/bulk"\)/,
    service: "apps/backend/src/modules/homepage/homepage.service.ts",
    servicePattern: /deleteHeroSlidesBulk\([\s\S]*deletePromotionsBulk\(/,
    ui: "apps/pos-web/components/admin/admin-homepage.tsx",
    uiPattern: /pendingDelete\.kind[\s\S]*\/bulk[\s\S]*method: "DELETE"/,
  },
];

for (const surface of surfaces) {
  const controller = read(surface.controller);
  const service = read(surface.service);
  const ui = read(surface.ui);
  assert.match(controller, surface.controllerPattern, `${surface.name}: controller delete endpointi yo'q`);
  assert.match(service, surface.servicePattern, `${surface.name}: service permanent/bulk delete yo'q`);
  assert.match(ui, surface.uiPattern, `${surface.name}: UI delete amali yo'q`);
}

// Old Desktop clients retain a read-only receipt delete route; newer clients archive.
const receiptsController = read("apps/backend/src/modules/receipts/receipts.controller.ts");
assert.match(receiptsController, /@Delete\("bulk"\)\s*@Permissions\(PERMISSIONS\.RECEIPT_PRINT\)/);
assert.match(receiptsController, /@Patch\("bulk\/archive"\)\s*@Permissions\(PERMISSIONS\.ADMIN_ACCESS, PERMISSIONS\.RECEIPT_VIEW, PERMISSIONS\.RECEIPT_PRINT\)/);
const receiptsService = read("apps/backend/src/modules/receipts/receipts.service.ts");
const receiptProtection = receiptsService.match(/^ {2}async deleteReceipts\([\s\S]*?(?=^ {2}async setReceiptsArchived\()/m)?.[0];
assert.ok(receiptProtection, "cheklar: read-only compatibility route missing");
assert.match(receiptProtection, /Promise<never>/);
assert.match(receiptProtection, /resolveRestaurantScope\(this\.prisma, user\)/);
assert.match(receiptProtection, /code: "RECEIPT_HISTORY_PROTECTED"/);
assert.doesNotMatch(receiptProtection, /\.(?:\$(?:transaction|executeRaw|queryRaw)\w*|(?:create|update|delete|upsert)\w*)\s*\(/);
const receiptArchive = receiptsService.match(/^ {2}async setReceiptsArchived\([\s\S]*?(?=^ {2}private async restoreMissingPrintJobs\()/m)?.[0];
assert.ok(receiptArchive, "cheklar: archive mutation missing");
assert.doesNotMatch(receiptArchive, /tx\.(?:receipt|printJob|payment)\.(?:create|update|delete|upsert)\w*\s*\(/);
const receiptsUi = read("apps/pos-web/components/admin/admin-receipts.tsx");
assert.match(receiptsUi, /\/receipts\/bulk\/archive[\s\S]*method: "PATCH"/);
assert.doesNotMatch(receiptsUi, /method:\s*["']DELETE["']/);


// Older installed clients retain the route, but it may only reject deletion.
const ordersController = read("apps/backend/src/modules/orders/orders.controller.ts");
assert.match(
  ordersController,
  /@Delete\("bulk"\)\s*@Permissions\(PERMISSIONS\.ORDER_UPDATE\)[\s\S]*?return this\.ordersService\.permanentlyDeleteOrders\(dto\.ids, user\);/,
  "buyurtmalar: legacy delete route must keep its permission and scoped service",
);
const ordersService = read("apps/backend/src/modules/orders/orders.service.ts");
const orderProtection = ordersService.match(
  /^ {2}async permanentlyDeleteOrders\([\s\S]*?(?=^ {2}async getOrder\()/m,
)?.[0];
assert.ok(orderProtection, "buyurtmalar: protected legacy service is missing");
assert.match(orderProtection, /Promise<never>/);
assert.match(orderProtection, /resolveRestaurantTenantId\(this\.prisma, user\)/);
assert.match(orderProtection, /resolveBranchScope\(user\)/);
assert.match(orderProtection, /this\.prisma\.order\.findMany\(\{[\s\S]*?id: \{ in: uniqueIds \}[\s\S]*?branch: \{ tenantId \}[\s\S]*?\.\.\.\(branchId \? \{ branchId \} : \{\}\)/);
assert.match(orderProtection, /if \(orders\.length !== uniqueIds\.length\)\s+throw new NotFoundException\(/);
assert.match(orderProtection, /throw new ConflictException\(\{\s*code: "ORDER_HISTORY_PROTECTED"/);
assert.doesNotMatch(
  orderProtection,
  /\.(?:\$(?:transaction|executeRaw|queryRaw)\w*|(?:create|update|delete|upsert)\w*)\s*\(/,
  "buyurtmalar: the compatibility route must not run a transaction or write any data",
);
const ordersUi = read("apps/pos-web/components/admin/admin-orders.tsx");
assert.doesNotMatch(
  ordersUi, /method:\s*["']DELETE["']|permanentlyDeleteSelected|Bazadan o(?:&apos;|['’])chirish/i,
  "buyurtmalar: destructive order history control must not return",
);
assert.match(
  ordersUi, /apiFetch(?:<[^>]+>)?\(\s*"\/orders\/bulk\/status",\s*\{\s*method: "PATCH"/,
  "buyurtmalar: the distinct bulk status action must remain available",
);

for (const path of [
  "apps/pos-web/components/admin/admin-audit.tsx",
  "apps/pos-web/components/admin/admin-payments.tsx",
  "apps/pos-web/components/admin/admin-shifts.tsx",
]) {
  const source = read(path);
  assert.doesNotMatch(source, /method:\s*["']DELETE["']/, `${path}: tarixiy yozuvlarni o'chirish UI'si bo'lmasin`);
}

console.info(`Admin deletion matrix passed (${surfaces.length} mutable surfaces; immutable history protected)`);

function read(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), "utf8");
}
