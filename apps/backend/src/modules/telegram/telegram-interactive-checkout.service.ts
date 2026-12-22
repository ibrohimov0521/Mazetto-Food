import { deliveryDisplayCoverage } from "../settings/setting-rules";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { CustomerOrderType, OrderItemStatus, OrderSource, OrderStatus, Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { RedisCacheService } from "../../cache/redis-cache.service";
import { orderStatusLabel } from "../../common/utils/order-status-label";
import { PrismaService } from "../../prisma/prisma.service";
import { BranchesService } from "../branches/branches.service";
import { CustomerOrderEngineService } from "../customers/customer-order-engine.service";
import {
  OnlineOrderTypeDto,
  OnlinePaymentMethodDto,
  type CreateOnlineOrderDto,
} from "../customers/dto/customer.dto";
import {
  deliveryAddressText,
  normalizeDeliveryLocation,
} from "../customers/delivery-location";
import { TelegramCartService } from "./telegram-cart.service";
import { TelegramCheckoutService } from "./telegram-checkout.service";
import { readCartModifiers } from "./telegram-customer-presentation";

const expiryMs = 5 * 60 * 1000;
export const telegramDeliveryCoordinate = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  address: z.string().trim().min(3).max(200),
  house: z.string().trim().min(1).max(40),
  apartment: z.string().max(20).optional(),
  entrance: z.string().max(20).optional(),
  floor: z.string().max(20).optional(),
  landmark: z.string().max(120).optional(),
  source: z.enum(["map", "gps"]),
  accuracyMeters: z.number().min(0).max(100000).optional(),
});

const selection = z
  .object({
    branchId: z.string().min(1).max(40),
    addressId: z.string().min(1).max(80).optional(),
    location: telegramDeliveryCoordinate.optional(),
    compareSet: z.boolean().optional(),
  })
  .refine((value) => !(value.addressId && value.location));

type Customer = { id: string; name: string; phone?: string | null };
type Choice = z.infer<typeof selection>;
type Cart = NonNullable<
  Awaited<ReturnType<TelegramCartService["getCartWithItems"]>>
>;
type Preview = {
  branches: string[];
  addresses: string[];
  lines?: { id: string; quantity: number }[];
  page?: number;
};
type Quote = { dto: CreateOnlineOrderDto; revision: string; total: string };

const webOrderSelect = {
  id: true,
  type: true,
  createdAt: true,
  order: { select: { orderNumber: true, displayOrderNumber: true, status: true, total: true } },
} satisfies Prisma.CustomerOrderSelect;

function webOrderSummary(row: Prisma.CustomerOrderGetPayload<{ select: typeof webOrderSelect }>) {
  return {
    id: row.id,
    type: row.type,
    createdAt: row.createdAt,
    total: row.order.total.toFixed(2),
    number: row.order.displayOrderNumber ?? row.order.orderNumber,
    status: orderStatusLabel(row.order.status, row.type),
    statusCode: row.order.status,
  };
}

const modifierPresentation = z.object({
  name: z.string().min(1).max(300),
  quantity: z.coerce.number().positive().finite(),
  unitPrice: z.string().regex(/^\d+(?:\.\d+)?$/),
});

function readOrderModifierPresentation(snapshot: Prisma.JsonValue | null) {
  if (!Array.isArray(snapshot)) return [];
  return snapshot.flatMap((raw) => {
    const result = modifierPresentation.safeParse(raw);
    return result.success ? [{ name: result.data.name, quantity: result.data.quantity, price: result.data.unitPrice }] : [];
  });
}

const widgetPageSize = 3;

function widgetLabel(value: string, maxBytes: number) {
  let label = "";
  for (const character of value) {
    if (Buffer.byteLength(JSON.stringify(label + character)) > maxBytes - 3)
      return label + "…";
    label += character;
  }
  return label;
}

function revision(cart: Cart) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        cart.id,
        cart.items.map((item) => [
          item.id,
          item.productId,
          item.variantId,
          item.quantity.toString(),
          item.updatedAt,
          item.modifierSnapshot,
          item.notes,
        ]),
      ]),
    )
    .digest("hex");
}

@Injectable()
export class TelegramInteractiveCheckout {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
    private readonly cart: TelegramCartService,
    private readonly orders: CustomerOrderEngineService,
    private readonly cache: RedisCacheService,
    private readonly chatCheckout?: TelegramCheckoutService,
  ) {}

  async options(tenantId: string, customer: Customer) {
    const [branches, addresses, feature, policy] = await Promise.all([
      this.branches.listCustomerBranches(tenantId),
      this.prisma.customerAddress.findMany({
        where: { customerId: customer.id },
        orderBy: { updatedAt: "desc" },
        select: { id: true, label: true, location: true },
      }),
      this.prisma.tenantFeature.findUnique({
        where: { tenantId_code: { tenantId, code: "DELIVERY" } },
        select: { isEnabled: true },
      }),
      this.orders.deliveryPolicy(tenantId),
    ]);
    const delivery = Boolean(feature?.isEnabled);
    return {
      branches: branches
        .filter((branch) => branch.acceptsOrders && branch.isOpen)
        .map((branch) => ({
          id: branch.id,
          name: branch.name,
          pickup: branch.pickupEnabled,
          delivery: delivery && branch.deliveryEnabled,
          ...(branch.coordinates ? { coordinates: branch.coordinates } : {}),
          ...(delivery && branch.deliveryEnabled && branch.coordinates
            ? deliveryDisplayCoverage(policy) : {}),
        }))
        .filter((branch) => branch.pickup || branch.delivery),
      addresses: delivery ? addresses : [],
      delivery,
      ...(customer.phone ? { recipientPhone: customer.phone } : {}),
    };
  }

  async tracking(customer: Customer, limit = 10) {
    const rows = await this.prisma.customerOrder.findMany({
      where: { customerId: customer.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: {
        id: true,
        type: true,
        order: {
          select: { orderNumber: true, displayOrderNumber: true, status: true },
        },
      },
    });
    return rows.map(({ id, type, order }) => ({
      id,
      type,
      number: order.displayOrderNumber ?? order.orderNumber,
      status: orderStatusLabel(order.status, type),
      statusCode: order.status,
    }));
  }

  async webOrders(tenantId: string, customer: Customer, onlyActive = false) {
    // A busy customer's recent completed orders must not hide an earlier active order.
    const terminal: Prisma.CustomerOrderWhereInput = {
      OR: [
        { order: { status: { in: [OrderStatus.COMPLETED, OrderStatus.CANCELLED] } } },
        { type: CustomerOrderType.PICKUP, order: { status: OrderStatus.SERVED } },
      ],
    };
    const scoped = { customerId: customer.id, order: { tenantId } };
    const list = (history: boolean) => this.prisma.customerOrder.findMany({
      where: { ...scoped, AND: history ? terminal : { NOT: terminal } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
      select: webOrderSelect,
    });
    if (onlyActive) return (await list(false)).map(webOrderSummary);
    const [active, history] = await Promise.all([list(false), list(true)]);
    return [...active, ...history].map(webOrderSummary);
  }

  async orderDetails(tenantId: string, customer: Customer, orderId: string) {
    const row = await this.prisma.customerOrder.findFirst({
      where: { id: orderId, customerId: customer.id, order: { tenantId } },
      select: {
        ...webOrderSelect,
        deliveryAddress: true,
        deliveryLocation: true,
        paymentMethod: true,
        branch: { select: { name: true, address: true, phone: true } },
        order: { select: {
          ...webOrderSelect.order.select,
          subtotal: true,
          deliveryFeeTotal: true,
          statusHistory: { take: 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { toStatus: true, createdAt: true } },
          items: {
            where: { status: OrderItemStatus.ACTIVE },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: { productName: true, variantName: true, quantity: true, unitPrice: true, totalPrice: true, modifierSnapshot: true },
          },
        } },
      },
    });
    if (!row) throw new NotFoundException("Buyurtma topilmadi.");
    const latestEvent = row.order.statusHistory?.[0];
    return {
      ...webOrderSummary(row),
      ...(latestEvent?.toStatus === row.order.status ? { statusUpdatedAt: latestEvent.createdAt } : {}),
      address: row.type === CustomerOrderType.DELIVERY ? row.deliveryAddress : row.branch.address,
      deliveryLocation: row.deliveryLocation,
      branchName: row.branch.name,
      supportPhone: row.branch.phone,
      paymentMethod: row.paymentMethod,
      subtotal: row.order.subtotal.toFixed(2),
      deliveryFee: row.order.deliveryFeeTotal.toFixed(2),
      items: row.order.items.map((item) => ({
        name: item.productName,
        variant: item.variantName,
        quantity: item.quantity.toNumber(),
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: item.totalPrice.toFixed(2),
        modifiers: readOrderModifierPresentation(item.modifierSnapshot),
      })),
    };
  }

  parseChoice(value: unknown): Choice {
    const input = selection.safeParse(value);
    if (!input.success)
      throw new BadRequestException("Filial va manzilni tekshiring.");
    return input.data;
  }

  async quote(tenantId: string, customer: Customer, choice: Choice, includeItems = false) {
    const cart = await this.cart.getCheckoutCart(customer.id);
    if (!cart?.items.length) throw new BadRequestException("Savat bo‘sh.");
    const type =
      choice.addressId || choice.location
        ? OnlineOrderTypeDto.DELIVERY
        : OnlineOrderTypeDto.PICKUP;
    let deliveryLocation:
      | ReturnType<typeof normalizeDeliveryLocation>
      | undefined;
    if (type === OnlineOrderTypeDto.DELIVERY) {
      const options = await this.options(tenantId, customer);
      if (
        !options.branches.some(
          (branch) => branch.id === choice.branchId && branch.delivery,
        )
      ) {
        throw new BadRequestException("Bu filial manzilga yetkazib bermaydi.");
      }
      const location =
        choice.location ??
        (choice.addressId &&
          (
            await this.prisma.customerAddress.findUnique({
              where: {
                customerId_id: {
                  customerId: customer.id,
                  id: choice.addressId,
                },
              },
              select: { location: true },
            })
          )?.location);
      const parsed = telegramDeliveryCoordinate.safeParse(location);
      if (!parsed.success)
        throw new BadRequestException("Manzilni qayta tanlang.");
      const {
        latitude,
        longitude,
        address,
        house,
        source,
        apartment,
        entrance,
        floor,
        landmark,
      } = parsed.data;
      deliveryLocation = normalizeDeliveryLocation({
        latitude,
        longitude,
        address,
        house,
        source,
        ...(apartment ? { apartment } : {}),
        ...(entrance ? { entrance } : {}),
        ...(floor ? { floor } : {}),
        ...(landmark ? { landmark } : {}),
      });
    }
    const ref = randomBytes(9).toString("base64url");
    const dto: CreateOnlineOrderDto = {
      idempotencyKey: "tg-menu:" + ref,
      branchId: choice.branchId,
      type,
      name: customer.name,
      paymentMethod: OnlinePaymentMethodDto.CASH,
      items: cart.items.map((item) => ({
        productId: item.productId,
        ...(item.variantId ? { variantId: item.variantId } : {}),
        quantity: Number(item.quantity),
        modifiers: readCartModifiers(item.modifierSnapshot),
        ...(item.notes ? { notes: item.notes } : {}),
      })),
      ...(deliveryLocation
        ? { deliveryLocation, address: deliveryAddressText(deliveryLocation) }
        : {}),
    };
    const price = await this.orders.quoteCheckout(customer.id, { ...dto, compareSet: includeItems && choice.compareSet === true }, includeItems);
    await this.cache.setJson(
      this.key(customer, "quote", ref),
      { dto, revision: revision(cart), total: price.total } satisfies Quote,
      expiryMs,
    );
    return {
      ref,
      ...price,
      delivery: type === OnlineOrderTypeDto.DELIVERY,
      address: dto.address ?? null,
    };
  }

  async confirm(customer: Customer, ref: string) {
    if (!/^[A-Za-z0-9_-]{12}$/.test(ref))
      throw new BadRequestException("Hisobni qayta oching.");
    const quote = await this.cache.getJson<Quote>(
      this.key(customer, "quote", ref),
    );
    if (!quote)
      throw new BadRequestException(
        "Hisob muddati tugadi. Savatni qayta oching.",
      );
    const result = await this.orders.createOnlineOrder(customer.id, quote.dto, {
      source: OrderSource.TELEGRAM,
      orderNumberPrefix: "TG",
      expectedTotal: quote.total,
      beforeCreate: async (tx: Prisma.TransactionClient) => {
        await this.cart.lockTelegramCart(tx, customer.id);
        const cart = await this.cart.getCartWithItems(customer.id, tx);
        if (!cart || revision(cart) !== quote.revision)
          throw new ConflictException("Savat o‘zgardi. Yangi hisobni oching.");
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      },
    });
    if (!result.order)
      throw new ConflictException("Buyurtmalar ro‘yxatini tekshiring.");
    return {
      number: result.order.displayOrderNumber ?? result.order.orderNumber,
      id: result.customerOrder.id,
      type: quote.dto.type,
      status: orderStatusLabel(result.order.status, quote.dto.type),
      statusCode: result.order.status,
    };
  }

  async widgetAction(
    tenantId: string,
    customer: Customer,
    command: string,
    chatId?: string,
  ) {
    if (command === "orders")
      return { orders: await this.tracking(customer, 3) };
    if (command === "cart") return this.widgetCart(tenantId, customer);
    const [action, ref, branch, address] = command.split(":");
    if (action === "cart" && /^[0-9]{1,6}$/.test(ref ?? ""))
      return this.widgetCart(tenantId, customer, Number(ref));

    if (!ref || !/^[A-Za-z0-9_-]{12}$/.test(ref))
      throw new BadRequestException("Savatni qayta oching.");
    if (action === "confirm")
      return { order: await this.confirm(customer, ref) };
    const view = await this.cache.getJson<Preview>(
      this.key(customer, "view", ref),
    );
    if (action === "edit") {
      const line = /^[0-2]$/.test(branch ?? "")
        ? view?.lines?.[Number(branch)]
        : undefined;
      if (
        !line ||
        (address !== "inc" && address !== "dec" && address !== "remove")
      )
        throw new BadRequestException("Savatni qayta oching.");
      const changed = await this.cart.changeQuantity(
        customer.id,
        line.id,
        address,
        line.quantity,
      );
      return {
        ...(await this.widgetCart(tenantId, customer, view?.page ?? 0)),
        ...(changed
          ? {}
          : { notice: "Savat yangilandi. Qatorni qayta tanlang." }),
      };
    }
    const branchId = /^[0-3]$/.test(branch ?? "")
      ? view?.branches[Number(branch)]
      : undefined;
    if (action === "location" && branchId && chatId && this.chatCheckout) {
      const { branches } = await this.options(tenantId, customer);
      const selected = branches.find(
        (item) => item.id === branchId && item.delivery,
      );
      if (!selected)
        throw new BadRequestException("Filial hozir yetkazib bermayapti.");
      await this.chatCheckout.requestWidgetDeliveryLocation(
        { chatId },
        customer,
        selected,
      );
      return {
        message: "Bot chatida «Lokatsiyamni yuborish» tugmasini bosing.",
      };
    }
    const addressId = /^[0-2]$/.test(address ?? "")
      ? view?.addresses[Number(address)]
      : undefined;
    if (action !== "quote" || !branchId || (address !== "-" && !addressId))
      throw new BadRequestException("Filial va manzilni qayta tanlang.");
    const quote = await this.quote(tenantId, customer, {
      branchId,
      ...(addressId ? { addressId } : {}),
    });
    return {
      quote: { ...quote, address: quote.address?.slice(0, 100) ?? null },
    };
  }

  private async widgetCart(
    tenantId: string,
    customer: Customer,
    page?: number,
  ) {
    const [cart, options] = await Promise.all([
      this.cart.getCartWithItems(customer.id),
      this.options(tenantId, customer),
    ]);
    const items = cart?.items ?? [];
    const lastPage = Math.max(0, Math.ceil(items.length / widgetPageSize) - 1);
    const currentPage = Math.min(page ?? 0, lastPage);
    const pageItems = items.slice(
      currentPage * widgetPageSize,
      (currentPage + 1) * widgetPageSize,
    );
    const branches = options.branches.slice(0, 4);
    const addresses = options.addresses.slice(0, 3);
    const ref = randomBytes(9).toString("base64url");
    const lines = pageItems.map((item) => ({
      id: item.id,
      quantity: Number(item.quantity),
    }));
    await this.cache.setJson(
      this.key(customer, "view", ref),
      {
        branches: branches.map((branch) => branch.id),
        addresses: addresses.map((address) => address.id),
        lines,
        page: currentPage,
      } satisfies Preview,
      expiryMs,
    );
    return {
      view: ref,
      count: items.length,
      items:
        page === undefined
          ? items
              .slice(0, 4)
              .map(
                (item) =>
                  Number(item.quantity) +
                  " × " +
                  widgetLabel(item.product.name, 44),
              )
          : pageItems.map((item) => [
              widgetLabel(
                [item.product.name, item.variant?.name]
                  .filter(Boolean)
                  .join(" · "),
                52,
              ),
              Number(item.quantity),
            ]),
      ...(page === undefined
        ? {}
        : {
            page: currentPage,
            lastPage,
            total: (
              await this.cart.calculateCartTotals(items)
            ).total.toString(),
          }),
      branches: branches.map((branch) => [
        widgetLabel(branch.name, 52),
        branch.pickup,
        branch.delivery,
      ]),
      addresses: addresses.map((address) => widgetLabel(address.label, 48)),
    };
  }

  private key(customer: Customer, kind: "quote" | "view", ref: string) {
    return "telegram:menu:checkout:" + customer.id + ":" + kind + ":" + ref;
  }
}
