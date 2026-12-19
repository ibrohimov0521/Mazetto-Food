import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { OrderSource, Prisma } from "@prisma/client";
import { isPlatformRoleCode, restaurantUserWhere } from "../../common/auth/access-scope";
import { assertPermission, hasPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";

const groupPermissions = {
  products: PERMISSIONS.MENU_VIEW,
  orders: PERMISSIONS.ORDER_VIEW,
  receipts: PERMISSIONS.RECEIPT_VIEW,
  customers: PERMISSIONS.CUSTOMER_VIEW,
  staff: PERMISSIONS.STAFF_VIEW,
  shifts: PERMISSIONS.SHIFT_VIEW_BRANCH,
} as const;
type Kind = keyof typeof groupPermissions;
type SearchItem = { id: string; title: string; href: string; subtitle?: string };
type SearchGroup = { kind: Kind; items: SearchItem[] };
export const SEARCH_PERMISSIONS = Object.values(groupPermissions);
const LIMIT = 4;

function item(id: string, title: string, page: string, subtitle?: string): SearchItem {
  return { id, title, href: page + encodeURIComponent(id), ...(subtitle ? { subtitle } : {}) };
}

function reference(text: string) {
  // A leading # on receipts or order display numbers is not stored.
  const number = text.replace(/^#\s*/, "").toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{0,63}$/.test(number) ? number : null;
}

function intRef(text: string) {
  if (!/^\d{1,10}$/.test(text)) return null;
  const number = Number(text);
  return number > 0 && number <= 2_147_483_647 ? number : null;
}

@Injectable()
export class AdminSearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(rawQuery: string, actor: AuthenticatedUser): Promise<{ groups: SearchGroup[] }> {
    // Defend service callers as well as HTTP routes.
    assertPermission(actor, PERMISSIONS.ADMIN_ACCESS);
    if (!actor.roles.length || actor.roles.some(isPlatformRoleCode)) {
      throw new ForbiddenException("Restaurant staff only");
    }
    const allowed = (kind: Kind) =>
      hasPermission(actor, groupPermissions[kind]) &&
      (kind !== "customers" || !actor.tenantFeatures || actor.tenantFeatures.includes("CUSTOMER_WEB"));
    if (!Object.keys(groupPermissions).some((kind) => allowed(kind as Kind))) return { groups: [] };

    const query = rawQuery.trim();
    if (query.length < 2 || query.length > 64 || Array.from(query).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
      throw new BadRequestException("Qidiruv 2–64 belgidan iborat bo‘lishi kerak");
    }
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, actor);
    if (!actor.tenantId) {
      const activeTenant = await this.prisma.restaurantTenant.findFirst({
        where: { id: tenantId, status: "ACTIVE" }, select: { id: true },
      });
      if (!activeTenant) throw new ForbiddenException("Restaurant is not active");
    }
    const branch = { tenantId, ...(branchId ? { id: branchId } : {}) };
    const scoped = { branch, ...(branchId ? { branchId } : {}) };
    // Prefix search is literal; % and _ are not user-specified wildcards.
    const literal = query.replace(/[\\%_]/g, "\\$&");
    const startsWith = { startsWith: literal, mode: "insensitive" as const };
    const key = reference(query);
    const phone = /^[+\d ()-]+$/.test(query) ? query.replace(/\D/g, "") : "";
    const fullPhone = phone.length >= 10 && phone.length <= 15 ? "+" + phone : null;
    const numeric = key ? intRef(key) : null;
    // Display sequences restart daily. Full references remain unrestricted by date.
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - 90);
    cutoff.setUTCHours(0, 0, 0, 0);
    const display = key?.match(/^(TG|WEB)?(\d{1,10})$/);
    const displaySequence = display?.[2] ? intRef(display[2]) : null;
    const source = display?.[1] === "TG" ? OrderSource.TELEGRAM
      : display?.[1] === "WEB" ? OrderSource.WEB : OrderSource.POS;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Static SQL (no query text) limits resource use on the shared register database.
        await tx.$executeRaw(Prisma.raw("SET LOCAL statement_timeout = '600ms'"));
        const groups: SearchGroup[] = [];
        const add = (kind: Kind, items: SearchItem[]) => {
          if (items.length) groups.push({ kind, items });
        };
        const canSeeGlobalStaff = allowed("staff") && actor.roles.includes("SUPER_ADMIN") && !branchId;
        let singleTenant = false;
        if (allowed("products") || canSeeGlobalStaff) {
          const tenants = await tx.restaurantTenant.findMany({
            where: { status: "ACTIVE" }, take: 2, select: { id: true },
          });
          singleTenant = tenants.length === 1 && tenants[0]?.id === tenantId;
        }
        // Unowned legacy catalogue rows cannot safely be attributed in a
        // multi-tenant database. Existing product detail also fails closed.
        if (allowed("products") && singleTenant) {
          const productScope = { OR: [scoped, { branchId: null }] };
          const rows = await tx.product.findMany({
            where: { AND: [
              productScope,
              { category: productScope },
              { OR: [{ name: startsWith }, ...(key ? [{ code: key }] : [])] },
            ] },
            orderBy: [{ name: "asc" }, { id: "asc" }], take: LIMIT,
            select: { id: true, name: true, code: true },
          });
          const href = hasPermission(actor, PERMISSIONS.MENU_EDIT) ? "/admin/products/" : "/admin/products?productId=";
          add("products", rows.map((row) => item(row.id, row.name, href, row.code)));
        }
        if (allowed("orders") && key) {
          const rows = await tx.order.findMany({
            where: { tenantId, ...scoped, OR: [
              { orderNumber: key },
              ...(displaySequence ? [{
                source, displayOrderSequence: displaySequence, displayOrderDate: { gte: cutoff },
              }] : []),
            ] },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: LIMIT,
            select: { id: true, orderNumber: true, displayOrderNumber: true, branch: { select: { name: true } } },
          });
          add("orders", rows.map((row) => item(row.id, "#" + (row.displayOrderNumber ?? row.orderNumber), "/admin/orders/", row.branch.name)));
        }
        if (allowed("receipts") && key) {
          const rows = await tx.receipt.findMany({
            where: { receiptNumber: key, ...scoped, order: { tenantId, ...scoped } },
            take: LIMIT, select: { id: true, receiptNumber: true, branch: { select: { name: true } } },
          });
          add("receipts", rows.map((row) => item(row.id, row.receiptNumber, "/admin/receipts?receiptId=", row.branch.name)));
        }
        if (allowed("customers")) {
          const rows = await tx.customer.findMany({
            where: {
              tenantId,
              ...(branchId ? { customerOrders: { some: { branchId, order: { tenantId, branchId } } } } : {}),
              ...(fullPhone ? { phone: fullPhone } : { name: startsWith }),
            },
            orderBy: [{ name: "asc" }, { id: "asc" }], take: LIMIT,
            select: { id: true, name: true },
          });
          add("customers", rows.map((row) => item(row.id, row.name, "/admin/customers?customerId=")));
        }
        if (allowed("staff")) {
          const showUnassigned = canSeeGlobalStaff && singleTenant;
          const rows = await tx.user.findMany({
            where: { AND: [
              restaurantUserWhere,
              ...(actor.roles.includes("SUPER_ADMIN") ? [] : [{ roles: { none: { role: { code: "SUPER_ADMIN" } } } }]),
              { tenantMemberships: { some: {
                tenantId,
                OR: [scoped, ...(showUnassigned ? [{ branchId: null }] : [])],
              } } },
              { OR: [{ employee: scoped }, ...(showUnassigned ? [{ employee: null }] : [])] },
              fullPhone ? { phone: fullPhone } : { OR: [
                { displayName: startsWith },
                ...(key ? [{ employee: { ...scoped, employeeCode: key } }] : []),
              ] },
            ] },
            orderBy: [{ displayName: "asc" }, { id: "asc" }], take: LIMIT,
            select: { id: true, displayName: true, employee: { select: { employeeCode: true } } },
          });
          const href = hasPermission(actor, PERMISSIONS.STAFF_UPDATE) ? "/admin/staff/" : "/admin/staff?staffId=";
          add("staff", rows.map((row) => item(row.id, row.displayName ?? row.employee?.employeeCode ?? "Xodim", href)));
        }
        if (allowed("shifts") && numeric !== null) {
          const rows = await tx.shift.findMany({
            where: { shiftNumber: numeric, ...scoped },
            orderBy: [{ openedAt: "desc" }, { id: "desc" }], take: LIMIT,
            select: { id: true, shiftNumber: true, branch: { select: { name: true } } },
          });
          add("shifts", rows.map((row) => item(row.id, "Smena #" + row.shiftNumber, "/admin/shifts/history?shiftId=", row.branch.name)));
        }
        return { groups };
      }, { maxWait: 750, timeout: 2200 });
    } catch {
      // General HTTP logging receives the exception stack; Prisma errors can
      // include submitted arguments. Never pass the raw query to the logger.
      throw new ServiceUnavailableException("Qidiruv band. Qayta urinib ko‘ring.");
    }
  }
}
