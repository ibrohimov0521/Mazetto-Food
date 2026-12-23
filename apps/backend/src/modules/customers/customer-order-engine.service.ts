import { withBranchCommerceWrite } from "../orders/commerce-write-admission";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  CustomerOrderAttemptStatus,
  CustomerOrderType,
  OrderItemStatus,
  OrderSource,
  OrderState,
  OrderStatus,
  OrderType,
  Prisma,
} from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { BranchesService } from "../branches/branches.service";
import { KitchenService } from "../kitchen/kitchen.service";
import { allocateDisplayOrderNumber } from "../orders/order-display-number";
import {
  createOrderNumber as createBusinessOrderNumber,
  withUniqueConstraintRetry,
} from "../orders/order-rules";
import { createModifierSnapshot as createOrderModifierSnapshot } from "../orders/order-guards";
import { OrdersService } from "../orders/orders.service";
import { ORDER_EVENTS, recordOrderEvent } from "../orders/order-events";
import { tenantVisibleProductWhere, tenantVisibleCategoryWhere } from "./customer-catalog-visibility";
import { comparableSetCandidate, exactSetComparison } from "./customer-set-comparison";
import type {
  CustomerCheckoutQuoteDto,
  CreateOnlineOrderDto,
  OnlineOrderItemDto,
  OnlineOrderModifierDto,
} from "./dto/customer.dto";
import { OnlineOrderTypeDto, OnlinePaymentMethodDto } from "./dto/customer.dto";
import {
  normalizeDeliveryLocation,
  deliveryAddressText,
} from "./delivery-location";
import { deliveryDistanceKm } from "./delivery-distance";
import { normalizeCustomerPhone } from "./customer-phone";
import { SettingsService } from "../settings/settings.service";

type TransactionClient = Prisma.TransactionClient;
type ModifierSnapshot = {
  id: string;
  code: string;
  name: string;
  quantity: string;
  unitPrice: string;
  totalPrice: string;
};
type CustomerOrderAttemptRecord = {
  id: string;
  status: CustomerOrderAttemptStatus;
  requestHash: string;
  customerOrderId: string | null;
  createdAt: Date;
  expiresAt: Date;
};
type CustomerOrderAttemptReservation = CustomerOrderAttemptRecord & {
  created: boolean;
};

const CUSTOMER_ORDER_ATTEMPT_WAIT_MS = 15000;
const operationalCustomerPaymentMethods = [
  OnlinePaymentMethodDto.CASH,
] as const;

@Injectable()
export class CustomerOrderEngineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branchesService: BranchesService,
    private readonly kitchenService: KitchenService,
    private readonly ordersService: OrdersService,
    private readonly settings: SettingsService,
  ) {}

  async createOnlineOrder(
    customerId: string,
    dto: CreateOnlineOrderDto,
    options?: {
      source?: OrderSource;
      orderNumberPrefix?: string;
      expectedTotal?: string;
      beforeCreate?: (tx: TransactionClient) => Promise<void>;
    },
  ) {
    let kitchenTicket: Awaited<
      ReturnType<KitchenService["createTicketForOrder"]>
    > | null = null;
    const deliveryLocation =
      dto.type === OnlineOrderTypeDto.DELIVERY && dto.deliveryLocation
        ? normalizeDeliveryLocation(dto.deliveryLocation)
        : undefined;
    const deliveryAddress =
      dto.type === OnlineOrderTypeDto.DELIVERY
        ? deliveryLocation
          ? deliveryAddressText(deliveryLocation)
          : dto.address?.trim()
        : undefined;
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
    });

    if (!customer) {
      throw new NotFoundException("Customer not found");
    }
    if (dto.type === OnlineOrderTypeDto.DELIVERY) {
      const deliveryFeature = await this.prisma.tenantFeature.findUnique({
        where: { tenantId_code: { tenantId: customer.tenantId, code: "DELIVERY" } },
        select: { isEnabled: true },
      });
      if (!deliveryFeature?.isEnabled) {
        throw new ForbiddenException("Bu restoranda yetkazib berish o‘chirilgan.");
      }
    }

    await this.branchesService.assertCustomerBranchAcceptsOrder(
      dto.branchId,
      dto.type,
      customer.tenantId,
    );
    const requestHash = this.hashCheckoutRequest(dto);

    this.assertCustomerPaymentMethodSupported(dto.paymentMethod);

    const attempt = dto.idempotencyKey
      ? await this.reserveCustomerOrderAttempt(
          customerId,
          dto.idempotencyKey,
          requestHash,
          await this.settings.getInt(
            "customer_order_attempt_ttl_hours",
            customer.tenantId,
          ),
        )
      : null;

    if (attempt?.customerOrderId) {
      return this.getCustomerOrderResult(this.prisma, attempt.customerOrderId);
    }

    try {
      if (dto.type === OnlineOrderTypeDto.DELIVERY && !deliveryAddress) {
        throw new BadRequestException("Delivery address is required");
      }

      // Tranzaksiyadan OLDIN: sozlama o'qishi kesh yoki bazaga borishi mumkin.
      const deliveryFee = await this.resolveDeliveryFee(
        customer.tenantId,
        dto.type,
        dto.branchId,
        deliveryLocation,
      );
      const orderDisplayNumberStart = await this.settings.getInt(
        "order_display_number_start",
        customer.tenantId,
      );

      const correlationId = randomUUID();
      const createOrder = () =>
        this.prisma.$transaction(
          async (tx) => {
            await options?.beforeCreate?.(tx);
            const orderSource = options?.source ?? OrderSource.WEB;
            const displayOrder = await allocateDisplayOrderNumber(
              tx,
              customer.tenantId,
              orderSource,
              undefined,
              orderDisplayNumberStart,
            );
            const order = await tx.order.create({
              data: {
                tenantId: customer.tenantId,
                branchId: dto.branchId,
                orderNumber: createBusinessOrderNumber(
                  options?.orderNumberPrefix ?? "WEB",
                ),
                ...displayOrder,
                source: orderSource,
                type:
                  dto.type === OnlineOrderTypeDto.DELIVERY
                    ? OrderType.DELIVERY
                    : OrderType.TAKEAWAY,
                status: OrderStatus.NEW,
                customerName: dto.name ?? customer.name,
                customerPhone: dto.phone
                  ? normalizeCustomerPhone(dto.phone)
                  : customer.phone,
                deliveryAddress: deliveryAddress ?? null,
                ...(deliveryLocation ? { deliveryLocation } : {}),
                notes: dto.notes ?? null,
                kitchenComment:
                  dto.type === OnlineOrderTypeDto.DELIVERY
                    ? `Delivery: ${deliveryAddress}`
                    : "Pickup order",
              },
            });

            let subtotal = new Prisma.Decimal(0);
            for (const item of dto.items) {
              const snapshot = await this.createItemSnapshot(
                tx,
                dto.branchId,
                item,
                customer.tenantId,
              );
              subtotal = subtotal.add(snapshot.totalPrice);
              await tx.orderItem.create({
                data: {
                  orderId: order.id,
                  productId: item.productId,
                  variantId: item.variantId ?? null,
                  productName: snapshot.productName,
                  variantName: snapshot.variantName ?? null,
                  quantity: snapshot.quantity,
                  unitPrice: snapshot.unitPrice,
                  totalPrice: snapshot.totalPrice,
                  modifierSnapshot: snapshot.modifiers,
                  notes: item.notes ?? null,
                },
              });
            }

            const pricing = this.composeCustomerOrderPricing(
              subtotal,
              deliveryFee,
            );
            if (options?.expectedTotal !== undefined && pricing.total.toFixed(2) !== options.expectedTotal) {
              throw new ConflictException("Narx o‘zgardi. Yangi hisobni ko‘rib chiqing.");
            }
            await this.recalculateOrderTotals(
              tx,
              order.id,
              pricing.deliveryFee,
            );
            await tx.orderStatusHistory.create({
              data: {
                orderId: order.id,
                toStatus: OrderStatus.NEW,
                reason:
                  options?.source === OrderSource.TELEGRAM
                    ? "Telegram order created"
                    : "Online order created",
              },
            });

            await recordOrderEvent(tx, {
              orderId: order.id,
              branchId: dto.branchId,
              aggregateVersion: order.version,
              eventType: ORDER_EVENTS.PLACED,
              actorType: "CUSTOMER",
              actorId: customerId,
              source:
                options?.source === OrderSource.TELEGRAM
                  ? "TELEGRAM"
                  : "CUSTOMER_WEB",
              newState: OrderState.PLACED,
              payload: { legacyStatus: OrderStatus.NEW, type: order.type },
              reasonCode:
                options?.source === OrderSource.TELEGRAM
                  ? "TELEGRAM_ORDER_CREATED"
                  : "ONLINE_ORDER_CREATED",
              correlationId,
              idempotencyKey: dto.idempotencyKey,
            });

            const confirmed =
              await this.ordersService.confirmOrderForPreparation(tx, {
                orderId: order.id,
                reason:
                  options?.source === OrderSource.TELEGRAM
                    ? "Telegram order accepted for preparation"
                    : "Online order accepted for preparation",
                source:
                  options?.source === OrderSource.TELEGRAM
                    ? "TELEGRAM"
                    : "CUSTOMER_WEB",
                correlationId,
                idempotencyKey: dto.idempotencyKey,
                reasonCode: "ONLINE_ORDER_ACCEPTED",
              });

            const customerOrder = await tx.customerOrder.create({
              data: {
                customerId,
                branchId: dto.branchId,
                orderId: order.id,
                type:
                  dto.type === OnlineOrderTypeDto.DELIVERY
                    ? CustomerOrderType.DELIVERY
                    : CustomerOrderType.PICKUP,
                paymentMethod: dto.paymentMethod,
                deliveryAddress: deliveryAddress ?? null,
                ...(deliveryLocation ? { deliveryLocation } : {}),
                notes: dto.notes ?? null,
              },
            });

            await tx.notificationOutbox.create({
              data: {
                tenantId: customer.tenantId,
                dedupeKey: `staff_new_order:${order.id}`,
                kind: "staff_new_order",
                orderId: order.id,
              },
            });

            if (orderSource === OrderSource.TELEGRAM) {
              // Commit the first customer status with the order, never in the webhook/checkout response.
              await tx.notificationOutbox.create({
                data: {
                  tenantId: customer.tenantId,
                  dedupeKey: `customer_status:created:${order.id}`,
                  kind: "customer_status",
                  orderId: order.id,
                  payload: { status: OrderStatus.CONFIRMED },
                },
              });
            }

            if (attempt) {
              await tx.customerOrderAttempt.update({
                where: { id: attempt.id },
                data: {
                  status: CustomerOrderAttemptStatus.COMPLETED,
                  customerOrderId: customerOrder.id,
                  completedAt: new Date(),
                },
              });
            }

            kitchenTicket = confirmed.kitchenTicket;
            const operationalOrder = await tx.order.findUnique({
              where: { id: order.id },
              include: { items: true, kitchenTickets: true },
            });

            return {
              customerOrder: this.withDerivedCustomerOrderStatus({
                ...customerOrder,
                order: operationalOrder,
              }),
              order: operationalOrder,
            };
          },
          { timeout: 15000 },
        );
      const result = await withUniqueConstraintRetry(() =>
        withBranchCommerceWrite(dto.branchId, createOrder),
      );

      this.kitchenService.emitOrderCreated(result.order);
      this.kitchenService.emitOrderConfirmed(result.order);

      if (kitchenTicket) {
        this.kitchenService.emitOrderSentToKitchen(kitchenTicket);
      }

      return result;
    } catch (error) {
      if (attempt?.created) {
        await this.releaseCustomerOrderAttempt(attempt.id);
      }

      throw error;
    }
  }

  async quoteCheckout(
    customerId: string,
    dto: CustomerCheckoutQuoteDto,
    includeItems = false,
  ) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, tenantId: true },
    });

    if (!customer) {
      throw new NotFoundException("Customer not found");
    }

    await this.branchesService.assertCustomerBranchAcceptsOrder(
      dto.branchId,
      dto.type,
      customer.tenantId,
    );

    const deliveryLocation =
      dto.type === OnlineOrderTypeDto.DELIVERY && dto.deliveryLocation
        ? normalizeDeliveryLocation(dto.deliveryLocation)
        : undefined;
    const deliveryFee = await this.resolveDeliveryFee(
      customer.tenantId,
      dto.type,
      dto.branchId,
      deliveryLocation,
    );

    const { subtotal, snapshots } = await this.prisma.$transaction((tx) =>
      this.calculateCustomerOrderPricing(tx, dto.branchId, dto.items, customer.tenantId),
    );
    const pricing = this.composeCustomerOrderPricing(subtotal, deliveryFee);
    // Only a requested comparison reads bundle candidates; the existing automatic quote
    // does no extra work and neither path changes the cart or payment.
    const needsSetVariant = Boolean(dto.compareSet && snapshots.some((item) => item.needsSetVariant));
    const setComparison = dto.compareSet
      ? needsSetVariant ? null : await this.compareCheckoutSet(dto, snapshots, subtotal, customer.tenantId).catch(() => undefined)
      : undefined;

    return {
      subtotal: pricing.subtotal.toFixed(2),
      ...(setComparison !== undefined ? { setComparison } : {}),
      ...(needsSetVariant ? { setComparisonStatus: "VARIANT_SELECTION_REQUIRED" as const } : {}),
      deliveryFee: pricing.deliveryFee.toFixed(2),
      total: pricing.total.toFixed(2),
      paymentMethods: this.customerPaymentMethods(),
      ...(includeItems ? { items: snapshots.map((item) => ({
        name: item.productName,
        variant: item.variantName ?? null,
        quantity: item.quantity.toNumber(),
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: item.totalPrice.toFixed(2),
        modifiers: item.modifiers.map((modifier) => ({
          name: modifier.name,
          quantity: Number(modifier.quantity),
          price: modifier.unitPrice,
        })),
      })) } : {}),
    };
  }

  private async compareCheckoutSet(
    dto: CustomerCheckoutQuoteDto,
    snapshots: readonly Awaited<ReturnType<CustomerOrderEngineService["createItemSnapshot"]>>[],
    subtotal: Prisma.Decimal,
    tenantId: string,
  ) {
    const lines = dto.items.map((item, index) => ({
      productId: item.productId,
      variantId: snapshots[index]?.variantId ?? null,
      legacyComparable: snapshots[index]?.legacySetComparable ?? false,
      quantity: item.quantity,
      comparable: Boolean(snapshots[index]?.setComparable)
        && !item.notes?.trim() && !(item.modifiers?.length),
    }));
    const ids = [...new Set(lines.map(({ productId }) => productId))];
    if (ids.length < 2 || ids.length > 12 || lines.some(({ comparable }) => !comparable)) return null;
    // Branch has already been authorized against the customer's tenant. The exact
    // component IDs also came from the successfully quoted cart, not names/codes.
    const candidates = await this.prisma.product.findMany({
      where: {
        tenantId,
        isCombo: true,
        isAvailable: true,
        AND: [tenantVisibleProductWhere()],
        OR: [{ branchId: dto.branchId }, { branchId: null }],
        category: { tenantId, isActive: true, AND: [tenantVisibleCategoryWhere()], OR: [{ branchId: dto.branchId }, { branchId: null }] },
        ...this.branchesService.getUnavailableProductWhere(dto.branchId),
        modifiers: { none: {} },
        bundleItems: {
          some: { componentProductId: { in: ids } },
          every: { componentProductId: { in: ids } },
        },
      },
      select: {
        id: true,
        name: true,
        sellingPrice: true,
        variants: { select: { sellingPrice: true, isDefault: true, isAvailable: true }, take: 2 },
        bundleItems: { select: { componentProductId: true, componentVariantId: true, quantity: true, unitLabel: true } },
      },
      orderBy: [{ sellingPrice: "asc" }, { id: "asc" }],
      take: 20,
    });
    return exactSetComparison(lines, subtotal, candidates.flatMap(comparableSetCandidate));
  }

  private async reserveCustomerOrderAttempt(
    customerId: string,
    idempotencyKey: string,
    requestHash: string,
    ttlHours: number,
  ): Promise<CustomerOrderAttemptReservation> {
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

    try {
      const attempt = await this.prisma.customerOrderAttempt.create({
        data: {
          customerId,
          idempotencyKey,
          requestHash,
          expiresAt,
        },
        select: this.customerOrderAttemptSelect(),
      });

      return { ...attempt, created: true };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
        throw error;
      }

      if (error.code !== "P2002") {
        throw error;
      }
    }

    const existing = await this.waitForCustomerOrderAttempt(
      customerId,
      idempotencyKey,
      requestHash,
    );

    if (!existing) {
      return this.reserveCustomerOrderAttempt(
        customerId,
        idempotencyKey,
        requestHash,
        ttlHours,
      );
    }

    return { ...existing, created: false };
  }

  private async waitForCustomerOrderAttempt(
    customerId: string,
    idempotencyKey: string,
    requestHash: string,
  ): Promise<CustomerOrderAttemptRecord | null> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < CUSTOMER_ORDER_ATTEMPT_WAIT_MS) {
      const existing = await this.prisma.customerOrderAttempt.findUnique({
        where: {
          customerId_idempotencyKey: {
            customerId,
            idempotencyKey,
          },
        },
        select: this.customerOrderAttemptSelect(),
      });

      if (!existing) {
        break;
      }

      if (existing.requestHash !== requestHash) {
        throw new ConflictException(
          "Idempotency key was already used with a different checkout request",
        );
      }

      if (existing.customerOrderId) {
        if (existing.status !== CustomerOrderAttemptStatus.COMPLETED) {
          await this.prisma.customerOrderAttempt.update({
            where: { id: existing.id },
            data: {
              status: CustomerOrderAttemptStatus.COMPLETED,
              completedAt: new Date(),
            },
          });
        }

        return existing;
      }

      if (this.isStalePendingAttempt(existing)) {
        if (await this.deleteStaleCustomerOrderAttempt(existing.id)) {
          return null;
        }

        continue;
      }

      if (existing.expiresAt.getTime() <= Date.now()) {
        throw new ConflictException(
          "Previous checkout attempt expired. Please submit again with a new idempotency key.",
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const stale = await this.prisma.customerOrderAttempt.findUnique({
      where: {
        customerId_idempotencyKey: {
          customerId,
          idempotencyKey,
        },
      },
      select: this.customerOrderAttemptSelect(),
    });

    if (
      stale &&
      stale.requestHash === requestHash &&
      this.isStalePendingAttempt(stale)
    ) {
      if (await this.deleteStaleCustomerOrderAttempt(stale.id)) {
        return null;
      }

      const current = await this.prisma.customerOrderAttempt.findUnique({
        where: {
          customerId_idempotencyKey: {
            customerId,
            idempotencyKey,
          },
        },
        select: this.customerOrderAttemptSelect(),
      });

      if (!current) {
        return null;
      }

      if (current.requestHash !== requestHash) {
        throw new ConflictException(
          "Idempotency key was already used with a different checkout request",
        );
      }

      if (current.customerOrderId) {
        return current;
      }
    }

    throw new ConflictException(
      "Checkout is already being processed. Please wait and try again.",
    );
  }

  private isStalePendingAttempt(attempt: CustomerOrderAttemptRecord): boolean {
    return (
      attempt.status === CustomerOrderAttemptStatus.PENDING &&
      !attempt.customerOrderId &&
      attempt.expiresAt.getTime() <= Date.now()
    );
  }

  private async deleteStaleCustomerOrderAttempt(
    attemptId: string,
  ): Promise<boolean> {
    const result = await this.prisma.customerOrderAttempt.deleteMany({
      where: {
        id: attemptId,
        status: CustomerOrderAttemptStatus.PENDING,
        customerOrderId: null,
        expiresAt: { lte: new Date() },
      },
    });

    return result.count > 0;
  }

  private async releaseCustomerOrderAttempt(attemptId: string): Promise<void> {
    await this.prisma.customerOrderAttempt
      .deleteMany({
        where: {
          id: attemptId,
          status: CustomerOrderAttemptStatus.PENDING,
          customerOrderId: null,
        },
      })
      .catch(() => undefined);
  }

  private customerOrderAttemptSelect() {
    return {
      id: true,
      status: true,
      requestHash: true,
      customerOrderId: true,
      createdAt: true,
      expiresAt: true,
    } satisfies Prisma.CustomerOrderAttemptSelect;
  }

  private async getCustomerOrderResult(
    client: PrismaService | TransactionClient,
    customerOrderId: string,
  ) {
    const customerOrder = await client.customerOrder.findUniqueOrThrow({
      where: { id: customerOrderId },
      include: {
        order: { include: { items: true, kitchenTickets: true } },
      },
    });

    return {
      customerOrder: this.withDerivedCustomerOrderStatus(customerOrder),
      order: customerOrder.order,
    };
  }

  private hashCheckoutRequest(dto: CreateOnlineOrderDto): string {
    const payload = {
      branchId: dto.branchId,
      name: dto.name?.trim() ?? null,
      phone: dto.phone?.trim() ?? null,
      type: dto.type,
      address: dto.address?.trim() ?? null,
      ...(dto.deliveryLocation
        ? { deliveryLocation: normalizeDeliveryLocation(dto.deliveryLocation) }
        : {}),
      paymentMethod: dto.paymentMethod,
      notes: dto.notes?.trim() ?? null,
      items: dto.items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId ?? null,
        quantity: item.quantity,
        notes: item.notes?.trim() ?? null,
        modifiers: (item.modifiers ?? []).map((modifier) => ({
          modifierId: modifier.modifierId,
          quantity: modifier.quantity ?? 1,
        })),
      })),
    };

    return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  }

  private async createItemSnapshot(
    tx: TransactionClient,
    branchId: string,
    dto: OnlineOrderItemDto,
    tenantId: string,
  ) {
    if (!tenantId) throw new ForbiddenException("Tenant ownership must be resolved before pricing");
    const product = await tx.product.findFirst({
      where: {
        id: dto.productId,
        tenantId,
        isAvailable: true,
        AND: [tenantVisibleProductWhere()],
        OR: [{ branchId }, { branchId: null }],
        category: { tenantId, isActive: true, AND: [tenantVisibleCategoryWhere()], OR: [{ branchId }, { branchId: null }] },
        ...this.branchesService.getUnavailableProductWhere(branchId),
      },
      include: { variants: true },
    });

    if (!product) {
      throw new NotFoundException("Product not found or unavailable");
    }

    const variant = dto.variantId
      ? product.variants.find(
          (candidate) =>
            candidate.id === dto.variantId && candidate.isAvailable,
        )
      : product.variants.find(
          (candidate) => candidate.isDefault && candidate.isAvailable,
        );

    if (dto.variantId && !variant) {
      throw new NotFoundException("Product variant not found or unavailable");
    }

    const quantity = new Prisma.Decimal(dto.quantity);
    const unitPrice = variant?.sellingPrice ?? product.sellingPrice;
    const modifiers = await this.createModifierSnapshot(
      tx,
      product.id,
      dto.modifiers ?? [],
    );

    return {
      productName: product.name,
      variantName: variant?.name,
      quantity,
      unitPrice,
      totalPrice: unitPrice.add(this.modifierTotal(modifiers)).mul(quantity),
      modifiers,
      variantId: variant?.id ?? null,
      needsSetVariant: !product.isCombo && !dto.variantId && product.variants.length > 1 &&
        product.variants.some((candidate) => candidate.isAvailable),
      setComparable: !product.isCombo && modifiers.length === 0 &&
        (product.variants.length === 0 || (Boolean(variant) &&
          (product.variants.length === 1 || Boolean(dto.variantId)))),
      legacySetComparable: product.variants.length === 0
        || (product.variants.length === 1 && Boolean(variant?.isDefault) && Boolean(variant?.isAvailable)),
    };
  }

  private createModifierSnapshot(
    tx: TransactionClient,
    productId: string,
    modifiers: OnlineOrderModifierDto[],
  ): Promise<ModifierSnapshot[]> {
    return createOrderModifierSnapshot(tx, productId, modifiers);
  }

  private modifierTotal(modifiers: ModifierSnapshot[]) {
    return modifiers.reduce(
      (total, modifier) => total.add(new Prisma.Decimal(modifier.totalPrice)),
      new Prisma.Decimal(0),
    );
  }

  private async calculateCustomerOrderPricing(
    tx: TransactionClient,
    branchId: string,
    items: OnlineOrderItemDto[],
    tenantId: string,
  ) {
    const snapshots: Awaited<ReturnType<typeof this.createItemSnapshot>>[] = [];
    // Interactive transactions use one PostgreSQL connection. Serial reads
    // avoid overlapping `pg` queries on that connection and keep pricing
    // deterministic when several cart lines reference the same stock rows.
    for (const item of items) {
      snapshots.push(await this.createItemSnapshot(tx, branchId, item, tenantId));
    }
    const subtotal = snapshots.reduce(
      (total, item) => total.add(item.totalPrice),
      new Prisma.Decimal(0),
    );

    return { subtotal, snapshots };
  }

  private composeCustomerOrderPricing(
    subtotal: Prisma.Decimal,
    deliveryFee: Prisma.Decimal,
  ) {
    return {
      deliveryFee,
      subtotal,
      total: subtotal.add(deliveryFee),
    };
  }

  /*
   * Narx SOZLAMADAN olinadi, kodda emas — deploysiz o'zgartiriladi.
   *
   * Olib ketishda har doim 0: mijoz o'zi kelganda yetkazish xizmati yo'q.
   *
   * ATAYLAB tranzaksiyadan TASHQARIDA chaqiriladi. Sozlama Redis keshidan
   * o'qiladi, kesh bo'sh bo'lsa bazaga boradi; buni tranzaksiya ichida
   * qilish ochiq tranzaksiyani tashqi kutish vaqtiga bog'lab qo'yardi.
   */
  /*
   * Yetkazish narxi: belgilangan radius ICHIDA tekin, undan uzoqda
   * sozlamadagi qat'iy summa. Olib ketishda har doim 0.
   *
   * Masofa `delivery-distance.ts` dagi umumiy funksiyadan olinadi —
   * u `atan2` ishlatadi va sinovdan o'tgan. Ilgari bu yerda ikkinchi,
   * ichki Haversine nusxasi turardi va u `asin` ishlatardi: juda uzoq
   * nuqtalarda suzuvchi nuqta xatosi argumentni 1 dan kattaroq qilib
   * NaN berardi, va ikki nusxa vaqt o'tib ajralib ketardi.
   *
   * ATAYLAB TRANZAKSIYADAN TASHQARIDA: sozlama o'qishi Redis yoki
   * bazaga boradi.
   */
  deliveryPolicy(tenantId: string) {
    return this.settings.getDeliveryPolicy(tenantId);
  }

  private async resolveDeliveryFee(
    tenantId: string,
    type: OnlineOrderTypeDto,
    branchId: string,
    deliveryLocation?: { latitude: number; longitude: number },
  ): Promise<Prisma.Decimal> {
    if (type === OnlineOrderTypeDto.PICKUP) return new Prisma.Decimal(0);

    const policy = await this.settings.getDeliveryPolicy(tenantId);
    if (!deliveryLocation) {
      if (policy.tiers.length) throw new BadRequestException("Xaritadan yetkazish manzilini belgilang.");
      return new Prisma.Decimal(policy.legacyFlatFee);
    }

    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    const km = branch ? deliveryDistanceKm(branch, deliveryLocation, { precise: true }) : null;

    if (policy.tiers.length) {
      if (km === null) throw new BadRequestException("Filialning xaritadagi manzili sozlanmagan.");
      const tier = policy.tiers.find((row) => km <= row.maxKm + 1e-9);
      if (!tier) throw new BadRequestException("Manzil yetkazib berish hududidan tashqarida.");
      return new Prisma.Decimal(tier.fee);
    }

    return new Prisma.Decimal(km !== null && policy.legacyFreeMeters > 0 &&
      km * 1000 <= policy.legacyFreeMeters + 1e-6 ? 0 : policy.legacyFlatFee);
  }

  private async recalculateOrderTotals(
    tx: TransactionClient,
    orderId: string,
    deliveryFee: Prisma.Decimal,
  ): Promise<void> {
    const items = await tx.orderItem.findMany({
      where: { orderId, status: OrderItemStatus.ACTIVE },
      select: { totalPrice: true },
    });
    const subtotal = items.reduce(
      (total, item) => total.add(item.totalPrice),
      new Prisma.Decimal(0),
    );

    await tx.order.update({
      where: { id: orderId },
      data: {
        deliveryFeeTotal: deliveryFee,
        subtotal,
        total: subtotal.add(deliveryFee),
      },
    });
  }

  private assertCustomerPaymentMethodSupported(
    paymentMethod: OnlinePaymentMethodDto,
  ): void {
    if (!operationalCustomerPaymentMethods.includes(paymentMethod as never)) {
      throw new BadRequestException(
        "Payment method is not available for customer orders",
      );
    }
  }

  private customerPaymentMethods() {
    return operationalCustomerPaymentMethods.map((method) => ({
      code: method,
      label: method === OnlinePaymentMethodDto.CASH ? "Naqd" : method,
      status: "AVAILABLE",
    }));
  }

  private withDerivedCustomerOrderStatus<
    T extends { order?: { status: OrderStatus } | null },
  >(customerOrder: T): T & { status: string } {
    const type =
      "type" in customerOrder && typeof customerOrder.type === "string"
        ? customerOrder.type
        : undefined;

    return {
      ...customerOrder,
      status: this.toCustomerOrderStatus(
        customerOrder.order?.status ?? OrderStatus.NEW,
        type,
      ),
    };
  }

  private toCustomerOrderStatus(status: OrderStatus, type?: string): string {
    if (status === OrderStatus.SERVED && type === "DELIVERY") {
      return "READY";
    }

    return status;
  }
}
