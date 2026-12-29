import { deliveryDisplayCoverage } from "../settings/setting-rules";
import { KitchenService } from "../kitchen/kitchen.service";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { OrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import {} from "../../config/auth.config";
import { PrismaService } from "../../prisma/prisma.service";
import { BranchesService } from "../branches/branches.service";
import { TelegramCustomerAuthService } from "../telegram/telegram-customer-auth.service";
import { SettingsService } from "../settings/settings.service";
import { CustomerOrderEngineService } from "./customer-order-engine.service";
import {
  ListCustomerOrdersDto,
  ListCustomersDto,
  ListCustomerDirectoryDto,
  ListOnlineOrdersDto,
} from "./dto/list-customers.dto";
import {
  tenantVisibleCategoryWhere,
  tenantVisibleProductWhere,
} from "./customer-catalog-visibility";
import type {
  CustomerCheckoutQuoteDto,
  CreateOnlineOrderDto,
} from "./dto/customer.dto";
import {
  buildOrderSearchWhere,
  customerCancelRejection,
  customerOrderInclude,
  productInclude,
  toOrderStatus,
  withDerivedCustomerOrderStatus,
} from "./customer-shared";
import { updateCustomerOrderAddress } from "./customer-order-address";
import type { DeliveryLocationDto } from "./dto/delivery-location.dto";
import type { CancelCustomerOrderDto } from "./dto/cancel-customer-order.dto";
import { syncKitchenTickets } from "../kitchen/kitchen-status-sync";
import { ORDER_EVENTS, recordOrderEvent } from "../orders/order-events";
import { ensureCancellationReceipt } from "../receipts/receipt-writer";

/*
 * Tasdiqlash kodi cheklovlari SOZLAMA REESTRIDA (7-bosqich Q1).
 *
 * Ilgari bu qiymatlar shu faylda VA `telegram-customer-auth.service.ts` da takrorlangan edi: biri
 * o'zgartirilsa ikkinchisi ortda qolardi va hech narsa ogohlantirmasdi.
 * Endi ikkala yo'l ham bitta manbadan o'qiydi va o'zgarish deploysiz
 * qo'llanadi.
 */

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branchesService: BranchesService,
    private readonly kitchenService: KitchenService,
    private readonly jwtService: JwtService,
    private readonly customerOrderEngine: CustomerOrderEngineService,
    private readonly telegramCustomerAuthService: TelegramCustomerAuthService,
    private readonly settingsService: SettingsService,
  ) {}

  async listCategories(branchId: string | undefined, tenantId: string) {
    await this.branchesService.resolveCustomerTenantId(branchId, tenantId);
    return this.prisma.category.findMany({
      where: {
        isActive: true,
        tenantId,
        AND: [tenantVisibleCategoryWhere()],
        ...(branchId
          ? { OR: [{ branchId }, { branchId: null }] }
          : { OR: [{ branchId: null }, { branch: { tenantId } }] }),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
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
    });
  }

  async listBranches(tenantId: string) {
    const [branches, policy] = await Promise.all([
      this.branchesService.listCustomerBranches(tenantId),
      this.settingsService.getDeliveryPolicy(tenantId),
    ]);
    return branches.map((branch) => ({
      ...branch,
      ...(branch.deliveryEnabled && branch.coordinates
        ? deliveryDisplayCoverage(policy) : {}),
    }));
  }

  async listProducts(
    branchId: string | undefined,
    categoryId: string | undefined,
    tenantId: string,
  ) {
    await this.branchesService.resolveCustomerTenantId(branchId, tenantId);
    const branchScope = branchId
      ? { OR: [{ branchId }, { branchId: null }] }
      : { OR: [{ branchId: null }, { branch: { tenantId } }] };
    const categoryScope = branchId
      ? { OR: [{ branchId }, { branchId: null }] }
      : { OR: [{ branchId: null }, { branch: { tenantId } }] };

    return this.prisma.product.findMany({
      where: {
        tenantId,
        isAvailable: true,
        AND: [tenantVisibleProductWhere()],
        ...branchScope,
        category: { tenantId, isActive: true, AND: [tenantVisibleCategoryWhere()], ...categoryScope },
        ...this.branchesService.getUnavailableProductWhere(branchId),
        ...(categoryId ? { categoryId } : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: productInclude(),
    });
  }

  async getProduct(
    id: string,
    branchId: string | undefined,
    tenantId: string,
  ) {
    await this.branchesService.resolveCustomerTenantId(branchId, tenantId);
    const branchScope = branchId
      ? { OR: [{ branchId }, { branchId: null }] }
      : { OR: [{ branchId: null }, { branch: { tenantId } }] };
    const categoryScope = branchId
      ? { OR: [{ branchId }, { branchId: null }] }
      : { OR: [{ branchId: null }, { branch: { tenantId } }] };
    const product = await this.prisma.product.findFirst({
      where: {
        id,
        tenantId,
        isAvailable: true,
        AND: [tenantVisibleProductWhere()],
        ...branchScope,
        category: { tenantId, isActive: true, AND: [tenantVisibleCategoryWhere()], ...categoryScope },
        ...this.branchesService.getUnavailableProductWhere(branchId),
      },
      include: productInclude(),
    });

    if (!product) {
      throw new NotFoundException("Product not found");
    }

    return product;
  }

  getMe(customerId: string) {
    return this.prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        bonusBalance: true,
        createdAt: true,
      },
    });
  }

  async createOnlineOrder(customerId: string, dto: CreateOnlineOrderDto) {
    const result = await this.customerOrderEngine.createOnlineOrder(
      customerId,
      dto,
    );

    return result;
  }

  quoteCheckout(customerId: string, dto: CustomerCheckoutQuoteDto) {
    return this.customerOrderEngine.quoteCheckout(customerId, dto);
  }

  private favoriteProductScope(tenantId: string): Prisma.ProductWhereInput {
    const owned = { tenantId, OR: [{ branchId: null }, { branch: { tenantId } }] };
    return {
      ...owned, isAvailable: true, AND: [tenantVisibleProductWhere()],
      category: { ...owned, isActive: true, AND: [tenantVisibleCategoryWhere()] },
    };
  }

  async listFavorites(customerId: string, tenantId: string): Promise<{ productIds: string[] }> {
    const rows = await this.prisma.customerFavorite.findMany({
      where: { customerId, customer: { tenantId }, product: this.favoriteProductScope(tenantId) },
      orderBy: [{ createdAt: "desc" }, { productId: "asc" }],
      select: { productId: true },
    });
    return { productIds: rows.map(({ productId }) => productId) };
  }

  async setFavorite(customerId: string, tenantId: string, productId: string, favorite: boolean) {
    if (favorite) {
      // Both sides of the relation must belong to the trusted request tenant.
      // A composite unique key plus skipDuplicates makes repeat/concurrent PUTs safe.
      const [customer, product] = await Promise.all([
        this.prisma.customer.findFirst({ where: { id: customerId, tenantId }, select: { id: true } }),
        this.prisma.product.findFirst({ where: { id: productId, ...this.favoriteProductScope(tenantId) }, select: { id: true } }),
      ]);
      if (!customer || !product) throw new NotFoundException("Product not found");
      await this.prisma.customerFavorite.createMany({ data: [{ customerId, productId }], skipDuplicates: true });
    } else {
      // Removing a saved product must still work after that product is hidden.
      // Never touch another customer or restaurant's records.
      await this.prisma.customerFavorite.deleteMany({
        where: { customerId, productId, customer: { tenantId }, product: { tenantId } },
      });
    }
    return { productId, favorite };
  }

  async getRepeatProductIds(customerId: string, tenantId: string): Promise<{ productIds: string[] }> {
    // The Home reveal needs only identifiers. Never load a full profile,
    // order snapshot, price, staff history, contact, or delivery location.
    const ownedCatalog = { tenantId, OR: [{ branchId: null }, { branch: { tenantId } }] };
    const productScope: Prisma.ProductWhereInput = {
      ...ownedCatalog, isAvailable: true,
      category: { ...ownedCatalog, isActive: true },
    };
    const rows = await this.prisma.customer.findFirst({
      where: { id: customerId, tenantId },
      select: {
        favorites: {
          where: { product: productScope },
          orderBy: [{ createdAt: "desc" }, { productId: "asc" }],
          take: 20,
          select: { productId: true },
        },
        customerOrders: {
          where: {
            branch: { tenantId },
            order: { tenantId },
            OR: [
              { order: { status: OrderStatus.COMPLETED } },
              { type: "PICKUP", order: { status: OrderStatus.SERVED } },
            ],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 12,
          select: {
            order: {
              select: {
                items: {
                  where: { status: "ACTIVE", productId: { not: null }, product: productScope },
                  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                  take: 12,
                  select: { productId: true },
                },
              },
            },
          },
        },
      },
    });
    if (!rows) return { productIds: [] };
    // Keep both genuine signals in the first rows even when someone has
    // many favorites. Fill from either source if the other is exhausted.
    const favorites = rows.favorites.map(({ productId }) => productId);
    const previous = rows.customerOrders.flatMap(({ order }) =>
      order.items.flatMap(({ productId }) => productId ? [productId] : []),
    );
    const sources = [favorites.values(), previous.values()];
    const picks = new Set<string>();
    while (picks.size < 24) {
      let added = false;
      for (const source of sources) {
        for (const id of source) {
          if (picks.has(id)) continue;
          picks.add(id);
          added = true;
          break;
        }
        if (picks.size === 24) break;
      }
      if (!added) break;
    }
    return { productIds: [...picks] };
  }

  async getCustomerDashboard(customerId: string) {
    const customer = await this.prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      include: {
        customerOrders: {
          orderBy: { createdAt: "desc" },
          take: 20,
          include: customerOrderInclude(),
        },
        favorites: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                imageUrl: true,
                sellingPrice: true,
              },
            },
          },
        },
      },
    });

    return {
      ...customer,
      customerOrders: customer.customerOrders.map((customerOrder) =>
        withDerivedCustomerOrderStatus(customerOrder),
      ),
    };
  }

  /*
   * Mijoz buyurtmalari tarixi.
   *
   * MUAMMO (PHASE 6 H10). Ilgari bu yerda `take` yo'q edi va har chaqiruv
   * mijozning BUTUN tarixini ichki `items`/`payments` bilan tortardi. Tarix
   * biznes hajmi bilan cheksiz o'sadi, `/orders` sahifasi esa buyurtma
   * holati o'zgarganda uni qayta yuklaydi — ya'ni eng sodiq mijozning
   * so'rovi eng og'iri bo'lardi.
   *
   * Javob shakli ATAYLAB o'zgarmadi (hamon massiv): `customer-web`
   * `CustomerOrder[]` kutadi va bu tuzatish uni buzmasligi kerak. To'liq
   * sahifalash konverti keyingi ish.
   */
  async listCustomerOrders(customerId: string, query: ListCustomerOrdersDto) {
    const customerOrders = await this.prisma.customerOrder.findMany({
      where: { customerId },
      orderBy: { createdAt: "desc" },
      skip: query.offset,
      take: query.limit,
      include: customerOrderInclude({ includePayments: true }),
    });

    return customerOrders.map((customerOrder) =>
      withDerivedCustomerOrderStatus(customerOrder),
    );
  }

  async listActiveCustomerOrders(customerId: string, tenantId: string) {
    return this.prisma.customerOrder.findMany({
      where: { customerId, customer: { tenantId }, branch: { tenantId }, order: { tenantId },
        NOT: { OR: [{ order: { status: { in: [OrderStatus.COMPLETED, OrderStatus.CANCELLED] } } }, { type: "PICKUP", order: { status: OrderStatus.SERVED } }] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
      select: { id: true, type: true, order: { select: { status: true, orderNumber: true, displayOrderNumber: true } } },
    });
  }

  async getCustomerOrder(customerId: string, customerOrderId: string) {
    const customerOrder = await this.prisma.customerOrder.findFirst({
      where: {
        id: customerOrderId,
        customerId,
      },
      include: customerOrderInclude({ includePayments: true }),
    });

    if (!customerOrder) {
      throw new NotFoundException("Customer order not found");
    }

    return withDerivedCustomerOrderStatus(customerOrder);
  }

  /*
   * MIJOZNING O'ZI BUYURTMANI BEKOR QILISHI.
   *
   * Egasining qoidasi: oshxona tayyorlashni boshlagandan keyin bekor
   * qilish faqat qo'ng'iroq orqali. Shu sababli chegara `PREPARING`
   * dan OLDIN turadi (`customerCancelRejection`), va rad etish xabari
   * mijozga nima qilishini AYTADI — shunchaki "mumkin emas" demaydi.
   *
   * TRANZAKSIYA ichida: holat, bekor qilish izlari, oshxona chiptasi
   * va tarix yozuvi birgalikda yoziladi yoki umuman yozilmaydi.
   *
   * ZAXIRA QAYTARILMAYDI. Bu ataylab: mavjud xodim tomonidagi bekor
   * qilish ham zaxirani qaytarmaydi, ya'ni bu butun tizim bo'ylab
   * bir xil xatti-harakat. Uni faqat bir joyda tuzatish ombor hisobini
   * yana chalkashtirardi — alohida ish sifatida qilinishi kerak.
   */
  updateOrderAddress(customerId: string, tenantId: string, id: string, dto: DeliveryLocationDto) {
    return updateCustomerOrderAddress(this.prisma, customerId, tenantId, id, dto, "CUSTOMER_WEB");
  }

  async cancelCustomerOrder(
    customerId: string,
    customerOrderId: string,
    dto: CancelCustomerOrderDto,
  ) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const customerOrder = await tx.customerOrder.findFirst({
        where: { id: customerOrderId, customerId },
        select: { id: true, orderId: true },
      });

      if (!customerOrder) {
        throw new NotFoundException("Customer order not found");
      }

      /*
       * Qatorni QULFLASH: kassir yoki oshxona xuddi shu lahzada
       * holatni o'zgartirayotgan bo'lishi mumkin, va qulfsiz mijoz
       * allaqachon pishirilayotgan buyurtmani bekor qilib yuborardi.
       */
      await tx.$executeRaw`SELECT id FROM "orders" WHERE id = ${customerOrder.orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: customerOrder.orderId },
        select: { id: true, branchId: true, version: true, orderState: true, status: true, paymentStatus: true, tableId: true },
      });

      if (!order) {
        throw new NotFoundException("Order not found");
      }

      const rejection = customerCancelRejection(order);

      if (rejection) {
        throw new BadRequestException(rejection);
      }

      const reason = dto.reason?.trim();

      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CANCELLED,
          orderState: "CANCELLED",
          version: { increment: 1 },
          cancelledAt: new Date(),
          cancellationReason: reason
            ? `Mijoz bekor qildi: ${reason}`
            : "Mijoz bekor qildi",
        },
      });

      await recordOrderEvent(tx, {
        orderId: order.id,
        branchId: order.branchId,
        aggregateVersion: updated.version,
        eventType: ORDER_EVENTS.CANCELLED,
        actorType: "CUSTOMER",
        actorId: customerId,
        source: "CUSTOMER_WEB",
        previousState: order.orderState,
        newState: updated.orderState,
        payload: { fromStatus: order.status, toStatus: OrderStatus.CANCELLED },
        reasonCode: "CUSTOMER_CANCELLED",
      });

      await syncKitchenTickets(tx, order.id, OrderStatus.CANCELLED);
      await ensureCancellationReceipt(
        tx,
        order.id,
        reason ? `Mijoz bekor qildi: ${reason}` : "Mijoz bekor qildi",
      );

      /*
       * `OrderStatusHistory` da mijoz uchun alohida maydon yo'q
       * (faqat xodim va foydalanuvchi), shuning uchun aktor SABABDA
       * ochiq yoziladi. Sxemani o'zgartirish migratsiya talab qiladi
       * va alohida qaror.
       */
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: OrderStatus.CANCELLED,
          reason: reason
            ? `Mijoz bekor qildi: ${reason}`
            : "Mijoz bekor qildi",
        },
      });

      return tx.customerOrder.findFirst({
        where: { id: customerOrderId },
        include: customerOrderInclude({ includePayments: true }),
      });
    });

    if (!cancelled) {
      throw new NotFoundException("Customer order not found");
    }

    this.kitchenService.emitOrderStatusChanged(cancelled.order);
    return withDerivedCustomerOrderStatus(cancelled);
  }

  async listCustomers(query: ListCustomersDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);

    return this.prisma.customer.findMany({
      where: {
        tenantId,
        ...(branchId ? { customerOrders: { some: { branchId } } } : {}),
      },
      orderBy: { createdAt: "desc" },
      skip: query.offset,
      take: query.limit,
      include: {
        _count: { select: { customerOrders: true, favorites: true } },
      },
    });
  }

  async getCustomerDirectory(query: ListCustomerDirectoryDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const search = query.search?.trim();
    const literal = search?.replace(/[\\%_]/g, "\\$&");
    const phone = search && /^[+\d(). -]+$/.test(search) ? search.replace(/\D/g, "") : "";
    const rows = await this.prisma.customer.findMany({
      where: {
        ...(query.customerId ? { id: query.customerId } : {}),
        tenantId,
        ...(branchId ? { customerOrders: { some: { branchId } } } : {}),
        ...(query.channel === "TELEGRAM" ? { telegramUserId: { not: null } } : {}),
        ...(query.channel === "WEB" ? { telegramUserId: null } : {}),
        ...(literal ? { OR: [
          { name: { contains: literal, mode: "insensitive" } },
          { email: { contains: literal, mode: "insensitive" } },
          ...(phone ? [{ phone: { contains: phone } }] : []),
        ] } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: query.offset,
      take: query.limit + 1,
      // Never send password hashes/session secrets to the directory client.
      select: {
        id: true, name: true, phone: true, email: true, telegramUserId: true,
        telegramLinkedAt: true, bonusBalance: true, createdAt: true,
        _count: { select: { customerOrders: true, favorites: true } },
      },
    });
    return { items: rows.slice(0, query.limit), hasMore: rows.length > query.limit };
  }

  async deleteCustomersBulk(ids: string[], user: AuthenticatedUser) {
    const uniqueIds = [...new Set((ids ?? []).filter((id) => typeof id === "string" && id.trim()))];
    if (!uniqueIds.length) throw new BadRequestException("Kamida bitta mijoz tanlanishi kerak");

    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const customers = await this.prisma.customer.findMany({
      where: {
        id: { in: uniqueIds },
        tenantId,
        ...(branchId ? { customerOrders: { some: { branchId } } } : {}),
      },
      select: {
        id: true,
        name: true,
        _count: { select: { customerOrders: true } },
      },
    });
    if (customers.length !== uniqueIds.length) {
      throw new NotFoundException("Tanlangan mijozlarning biri topilmadi yoki filial doirasida emas");
    }

    const blocked = customers.filter((customer) => customer._count.customerOrders > 0);
    if (blocked.length) {
      throw new BadRequestException(
        `Buyurtma tarixi bor mijozlarni o'chirib bo'lmaydi: ${blocked.map((customer) => customer.name).join(", ")}`,
      );
    }

    await this.prisma.customer.deleteMany({
      where: { id: { in: uniqueIds }, tenantId },
    });
    return { deleted: true, count: uniqueIds.length, ids: uniqueIds };
  }

  async listOnlineOrders(query: ListOnlineOrdersDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );
    /*
     * HOLAT va QIDIRUV endi HAQIQATAN ishlaydi.
     *
     * `ListOnlineOrdersDto` bu ikki maydonni allaqachon e'lon qilgan,
     * lekin bu metod ularni E'TIBORSIZ qoldirardi — admin paneldagi
     * qidiruv faqat joriy sahifa ichida ishlaydi deb ogohlantirishga
     * majbur bo'lardi, va holat filtri umuman hech narsa qilmasdi.
     *
     * `buildOrderSearchWhere` kuryer ro'yxatida allaqachon ishlatiladi:
     * buyurtma raqami, mijoz ismi/telefoni, manzil va taom nomi.
     */
    const status = toOrderStatus(query.status);
    const search = query.search?.trim();
    const orderFilters: Prisma.OrderWhereInput[] = [];

    if (status) orderFilters.push({ status });
    if (search) orderFilters.push(buildOrderSearchWhere(search));

    const customerOrders = await this.prisma.customerOrder.findMany({
      where: {
        branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
        ...(orderFilters.length ? { order: { AND: orderFilters } } : {}),
      },
      orderBy: { createdAt: "desc" },
      skip: query.offset,
      take: query.limit,
      include: {
        customer: true,
        branch: true,
        order: { include: { items: true, kitchenTickets: true } },
      },
    });

    return customerOrders.map((customerOrder) =>
      withDerivedCustomerOrderStatus(customerOrder),
    );
  }

  async getTelegramStats(user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
    );
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const linkedCustomerWhere: Prisma.CustomerWhereInput = {
      tenantId,
      telegramUserId: { not: null },
      telegramChatId: { not: null },
      ...(branchId ? { customerOrders: { some: { branchId } } } : {}),
    };
    const telegramOrderWhere: Prisma.OrderWhereInput = {
      tenantId,
      source: "TELEGRAM",
      ...(branchId ? { branchId } : {}),
    };
    const recentOrderWhere: Prisma.OrderWhereInput = {
      ...telegramOrderWhere,
      createdAt: { gte: since },
    };
    const successfulOrderStatuses = [
      OrderStatus.CONFIRMED,
      OrderStatus.PREPARING,
      OrderStatus.READY,
      OrderStatus.SERVED,
      OrderStatus.COMPLETED,
    ];
    const successfulPaymentStatuses = [
      PaymentStatus.PAID,
      PaymentStatus.SUCCESS,
      PaymentStatus.PARTIALLY_REFUNDED,
    ];
    const botUserMetrics = branchId
      ? Promise.resolve(null)
      : Promise.all([
          this.prisma.telegramBotUser.count({ where: { tenantId } }),
          this.prisma.telegramBotUser.count({
            where: { tenantId, isBlocked: false },
          }),
          this.prisma.telegramBotUser.count({
            where: {
              tenantId,
              isBlocked: false,
              lastSeenAt: { gte: since },
            },
          }),
          this.prisma.telegramBotUser.count({
            where: { tenantId, isBlocked: true },
          }),
          this.prisma.telegramBotUser.count({
            where: { tenantId, isBlocked: null },
          }),
        ]);

    const [
      linkedCustomers,
      telegramOrders,
      recentOrders,
      recentStatuses,
      recentPayments,
      botUserCounts,
    ] = await Promise.all([
      this.prisma.customer.count({ where: linkedCustomerWhere }),
      this.prisma.order.count({ where: telegramOrderWhere }),
      this.prisma.order.count({ where: recentOrderWhere }),
      this.prisma.order.groupBy({
        by: ["type", "status"],
        where: recentOrderWhere,
        _count: { _all: true },
      }),
      this.prisma.payment.aggregate({
        where: {
          status: { in: successfulPaymentStatuses },
          paidAt: { gte: since },
          order: {
            ...telegramOrderWhere,
            status: { in: successfulOrderStatuses },
          },
        },
        _sum: { amount: true },
      }),
      botUserMetrics,
    ]);

    // Keep legacy aggregate intact for separately deployed older POS clients.
    const byStatus = new Map<OrderStatus, number>();
    for (const row of recentStatuses) {
      byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + row._count._all);
    }

    return {
      linkedCustomers,
      totalBotUsers: botUserCounts?.[0] ?? null,
      botUsers: botUserCounts?.[1] ?? null,
      activeBotUsers30Days: botUserCounts?.[2] ?? null,
      blockedBotUsers: botUserCounts?.[3] ?? null,
      unknownBotUserStatus: botUserCounts?.[4] ?? null,
      telegramOrders,
      recentOrders,
      recentPaidAmount: (
        recentPayments._sum.amount ?? new Prisma.Decimal(0)
      ).toString(),
      recentStatuses: Array.from(byStatus, ([status, count]) => ({ status, count })),
      recentStatusesByType: recentStatuses.map((entry) => ({
        type: entry.type,
        status: entry.status,
        count: entry._count._all,
      })),
    };
  }

  async getCustomerStats(user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const customerWhere = {
      tenantId,
      ...(branchId ? { customerOrders: { some: { branchId } } } : {}),
    };
    const orderWhere = {
      branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
    };
    const [customers, orders, bonus] = await Promise.all([
      this.prisma.customer.count({ where: customerWhere }),
      this.prisma.customerOrder.count({ where: orderWhere }),
      this.prisma.customer.aggregate({
        where: customerWhere,
        _sum: { bonusBalance: true },
      }),
    ]);

    return {
      customers,
      onlineOrders: orders,
      bonusLiability: bonus._sum.bonusBalance ?? new Prisma.Decimal(0),
    };
  }
}
