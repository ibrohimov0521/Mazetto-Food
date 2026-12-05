import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  Prisma,
} from "@prisma/client";
import { PERMISSIONS } from "../../common/auth/permissions";
import {
  resolveRestaurantScope,
  resolveSoleActiveTenantId,
} from "../../common/auth/tenant-scope";
import { activeTableOrderStatuses } from "../tables/table-order-state";
import {
  MAX_ACTIVE_KITCHEN_TICKETS,
  trimKitchenQueue,
} from "../kitchen/kitchen-queue-window";
import { kitchenPosOrderVisibilityWhere } from "../kitchen/kitchen-order-visibility";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { resolveEffectiveBranchPaymentMethods } from "../payments/payment-method-resolution";
import { customerVisibleProductWhere } from "../customers/customer-catalog-visibility";
import { unavailableProductWhere } from "../orders/order-rules";
import { encodeBranchRevisionCursor } from "./realtime.service";

@Injectable()
export class RealtimeBootstrapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings?: SettingsService,
  ) {}

  async create(
    branchId: string | undefined,
    user: AuthenticatedUser,
    panel?: string,
    deviceHardwareId?: string,
  ) {
    if (panel !== undefined && panel !== "kitchen") {
      throw new BadRequestException("Snapshot panel noto'g'ri.");
    }
    const kitchenPanel = panel === "kitchen";
    if (branchId !== undefined && !branchId.trim()) {
      throw new BadRequestException("Filial tanlanishi shart.");
    }

    return this.prisma.$transaction(
      async (tx) => {
        const scope = await resolveRestaurantScope(tx, user, branchId);
        if (!scope.branchId) {
          throw new BadRequestException("Filial tanlanishi shart.");
        }
        const scopedBranchId = scope.branchId;
        const enabledCashierPaymentMethods = new Set(
          this.settings
            ? await this.settings.getCsv(
                "cashier_payment_methods",
                scope.tenantId,
                tx,
              )
            : ["CASH"],
        );
        const orderDisplayNumberStart = this.settings
          ? await this.settings.getInt(
              "order_display_number_start",
              scope.tenantId,
              tx,
            )
          : 101;

        const canViewKitchen = user.permissions.includes(
          PERMISSIONS.KITCHEN_VIEW,
        );
        const kitchenPosOrdersEnabled =
          kitchenPanel && this.settings
            ? await this.settings.getBool(
                "kitchen_pos_orders_enabled",
                scope.tenantId,
                tx,
              )
            : false;
        if (kitchenPanel && !canViewKitchen) {
          throw new ForbiddenException("Oshxona snapshoti uchun ruxsat yo'q.");
        }
        if (kitchenPanel && !user.employeeId) {
          throw new ForbiddenException(
            "Oshxona xodimi foydalanuvchiga ulanmagan.",
          );
        }
        const canUsePosCatalog =
          !kitchenPanel && user.permissions.includes(PERMISSIONS.POS_USE);
        const canViewMenu =
          !kitchenPanel &&
          (canUsePosCatalog ||
            user.permissions.includes(PERMISSIONS.MENU_VIEW));
        const canViewTables =
          !kitchenPanel &&
          (canUsePosCatalog ||
            user.permissions.includes(PERMISSIONS.TABLE_VIEW));
        const canViewTableOrders = user.permissions.includes(
          PERMISSIONS.TABLE_VIEW,
        );
        if (!kitchenPanel && !canViewMenu && !canViewTables) {
          throw new ForbiddenException("Offline snapshot uchun ruxsat yo'q.");
        }

        // Shared legacy menu rows are safe only while one active tenant exists.
        if (
          canViewMenu &&
          (await resolveSoleActiveTenantId(tx)) !== scope.tenantId
        ) {
          throw new ForbiddenException(
            "Umumiy menyu katalogi hali restoranlar bo'yicha ajratilmagan.",
          );
        }

        const branch = await tx.branch.findFirst({
          where: { id: scope.branchId, tenantId: scope.tenantId },
          select: {
            id: true,
            code: true,
            name: true,
            timezone: true,
            isActive: true,
            isTemporarilyClosed: true,
            acceptsOrders: true,
            deliveryEnabled: true,
            pickupEnabled: true,
            realtimeRevision: true,
          },
        });
        if (!branch) throw new NotFoundException("Branch not found");
        const device =
          canUsePosCatalog && deviceHardwareId?.trim()
            ? await tx.device.findFirst({
                where: {
                  hardwareId: deviceHardwareId.trim(),
                  branchId: branch.id,
                  isActive: true,
                  enrolledAt: { not: null },
                  branch: { tenantId: scope.tenantId },
                },
                select: { id: true },
              })
            : null;

        const [categories, products, configuredPaymentMethods, tables, halls] =
          await (async () => [
            canViewMenu
              ? await tx.category.findMany({
                  where: {
                    isActive: true,
                    OR: [{ branchId: scopedBranchId }, { branchId: null }],
                    products: {
                      some: {
                        ...customerVisibleProductWhere(),
                        isAvailable: true,
                        OR: [{ branchId: scopedBranchId }, { branchId: null }],
                        ...unavailableProductWhere(scopedBranchId),
                      },
                    },
                  },
                  orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                  select: {
                    id: true,
                    branchId: true,
                    parentId: true,
                    code: true,
                    name: true,
                    description: true,
                    imageUrl: true,
                    sortOrder: true,
                    miniCategories: {
                      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                      select: { id: true, name: true, icon: true },
                    },
                  },
                })
              : [],
            canViewMenu
              ? await tx.product.findMany({
                  where: {
                    ...customerVisibleProductWhere(),
                    isAvailable: true,
                    OR: [{ branchId: scopedBranchId }, { branchId: null }],
                    ...unavailableProductWhere(scopedBranchId),
                  },
                  orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                  select: {
                    id: true,
                    branchId: true,
                    categoryId: true,
                    miniCategoryId: true,
                    code: true,
                    name: true,
                    description: true,
                    imageUrl: true,
                    preparationTime: true,
                    sellingPrice: true,
                    isAvailable: true,
                    isRecommended: true,
                    isCombo: true,
                    sortOrder: true,
                    printerRouting: true,
                    category: {
                      select: { id: true, code: true, name: true },
                    },
                    variants: {
                      where: { isAvailable: true },
                      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                      select: {
                        id: true,
                        code: true,
                        name: true,
                        sellingPrice: true,
                        isDefault: true,
                        isAvailable: true,
                        sortOrder: true,
                      },
                    },
                    bundleItems: {
                      orderBy: { sortOrder: "asc" },
                      select: {
                        id: true,
                        componentCode: true,
                        componentName: true,
                        quantity: true,
                        unitLabel: true,
                        sortOrder: true,
                        componentProduct: {
                          select: { id: true, code: true, name: true },
                        },
                      },
                    },
                    modifiers: {
                      where: { modifier: { isActive: true } },
                      orderBy: { sortOrder: "asc" },
                      select: {
                        isRequired: true,
                        minSelect: true,
                        maxSelect: true,
                        sortOrder: true,
                        modifier: {
                          select: {
                            id: true,
                            code: true,
                            name: true,
                            description: true,
                            imageUrl: true,
                            price: true,
                            sortOrder: true,
                          },
                        },
                      },
                    },
                  },
                })
              : [],
            canUsePosCatalog
              ? await tx.paymentMethod.findMany({
                  where: {
                    OR: [{ branchId: scopedBranchId }, { branchId: null }],
                  },
                  orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                  select: {
                    branchId: true,
                    code: true,
                    name: true,
                    sortOrder: true,
                    isActive: true,
                  },
                })
              : [],
            canViewTables
              ? await tx.restaurantTable.findMany({
                  where: { branchId: scopedBranchId, isActive: true },
                  orderBy: [
                    { hall: { sortOrder: "asc" } },
                    { sortOrder: "asc" },
                    { number: "asc" },
                  ],
                  select: {
                    id: true,
                    branchId: true,
                    hallId: true,
                    code: true,
                    name: true,
                    number: true,
                    capacity: true,
                    status: true,
                    hall: { select: { id: true, name: true } },
                    ...(canViewTableOrders
                      ? {
                          orders: {
                            where: { status: { in: activeTableOrderStatuses } },
                            orderBy: { createdAt: "desc" },
                            select: {
                              id: true,
                              version: true,
                              orderNumber: true,
                              displayOrderNumber: true,
                              status: true,
                              isSupplemental: true,
                              parentOrderId: true,
                              supplementNumber: true,
                              total: true,
                              guestCount: true,
                              notes: true,
                              createdAt: true,
                              items: {
                                orderBy: { createdAt: "asc" },
                                select: {
                                  id: true,
                                  productId: true,
                                  variantId: true,
                                  productName: true,
                                  variantName: true,
                                  quantity: true,
                                  unitPrice: true,
                                  totalPrice: true,
                                  status: true,
                                  notes: true,
                                  modifierSnapshot: true,
                                },
                              },
                            },
                          },
                        }
                      : {}),
                  },
                })
              : [],
            canViewTables
              ? await tx.hall.findMany({
                  where: { branchId: scopedBranchId, isActive: true },
                  orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                  select: {
                    id: true,
                    branchId: true,
                    code: true,
                    name: true,
                    isActive: true,
                    sortOrder: true,
                  },
                })
              : [],
          ])();

        const kitchenQueue = kitchenPanel
          ? trimKitchenQueue(
              await tx.kitchenTicket.findMany({
                where: {
                  order: {
                    branchId: scope.branchId,
                    ...kitchenPosOrderVisibilityWhere(kitchenPosOrdersEnabled),
                    status: {
                      notIn: [
                        OrderStatus.SERVED,
                        OrderStatus.COMPLETED,
                        OrderStatus.CANCELLED,
                      ],
                    },
                  },
                  status: {
                    in: [
                      KitchenTicketStatus.NEW,
                      KitchenTicketStatus.ACCEPTED,
                      KitchenTicketStatus.COOKING,
                      KitchenTicketStatus.READY,
                    ],
                  },
                },
                orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
                take: MAX_ACTIVE_KITCHEN_TICKETS + 1,
                select: {
                  id: true,
                  ticketNumber: true,
                  status: true,
                  priority: true,
                  version: true,
                  revisionNumber: true,
                  isSupplement: true,
                  createdAt: true,
                  acceptedAt: true,
                  items: {
                    where: { status: OrderItemStatus.ACTIVE },
                    orderBy: { createdAt: "asc" },
                    select: {
                      id: true,
                      productName: true,
                      variantName: true,
                      quantity: true,
                      notes: true,
                      modifierSnapshot: true,
                      stationRouting: true,
                      printerNameSnapshot: true,
                    },
                  },
                  order: {
                    select: {
                      id: true,
                      branchId: true,
                      version: true,
                      total: true,
                      paymentStatus: true,
                      payments: {
                        select: {
                          amount: true,
                          status: true,
                          refunds: { select: { amount: true } },
                        },
                      },
                      orderNumber: true,
                      displayOrderNumber: true,
                      source: true,
                      type: true,
                      isSupplemental: true,
                      supplementNumber: true,
                      notes: true,
                      kitchenComment: true,
                      branch: { select: { name: true } },
                      table: { select: { number: true, name: true } },
                      items: {
                        where: { status: OrderItemStatus.ACTIVE },
                        orderBy: { createdAt: "asc" },
                        select: {
                          id: true,
                          productName: true,
                          variantName: true,
                          quantity: true,
                          notes: true,
                          modifierSnapshot: true,
                        },
                      },
                    },
                  },
                },
              }),
            )
          : undefined;

        const paymentMethods = resolveEffectiveBranchPaymentMethods(
          configuredPaymentMethods,
          scope.branchId,
        )
          .filter((method) => {
            const code = method.code.trim().toUpperCase();
            return method.isActive && enabledCashierPaymentMethods.has(code);
          })
          .sort((left, right) => left.sortOrder - right.sortOrder)
          .map(({ code, name }) => ({
            code: code.trim().toUpperCase(),
            name,
            active: true,
          }));

        return {
          schemaVersion: 2,
          generatedAt: new Date().toISOString(),
          tenantId: scope.tenantId,
          branchId: branch.id,
          branch: {
            id: branch.id,
            code: branch.code,
            name: branch.name,
            timezone: branch.timezone,
            isActive: branch.isActive,
            isTemporarilyClosed: branch.isTemporarilyClosed,
            acceptsOrders: branch.acceptsOrders,
            deliveryEnabled: branch.deliveryEnabled,
            pickupEnabled: branch.pickupEnabled,
          },
          ...(canViewMenu ? { menu: { categories, products } } : {}),
          ...(canViewTables ? { halls, tables } : {}),
          ...(kitchenQueue ? { kitchenQueue, kitchenPosOrdersEnabled } : {}),
          ...(canUsePosCatalog
            ? {
                catalog: {
                  branchId: branch.id,
                  orderDisplayNumberStart,
                  offlineDisplayNumberSuffix: device
                    ? `D${device.id.toUpperCase()}`
                    : null,
                  categories: categories.map(({ id, name }) => ({ id, name })),
                  products,
                  paymentMethods,
                  tables,
                },
              }
            : {}),
          cursor: encodeBranchRevisionCursor({
            [branch.id]: branch.realtimeRevision,
          }),
          ...(canUsePosCatalog
            ? {
                offlineCapabilities: {
                  queuedPaymentMethods: ["CASH"],
                  requiresServer: [
                    "card-payment",
                    "menu-changes",
                    "staff-management",
                  ],
                },
              }
            : {}),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
