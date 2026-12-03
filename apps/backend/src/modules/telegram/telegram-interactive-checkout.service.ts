import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { OrderSource, Prisma } from "@prisma/client";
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
import { readCartModifiers } from "./telegram-customer-presentation";

const expiryMs = 5 * 60 * 1000;
const coordinate = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  address: z.string().trim().min(3).max(200),
  house: z.string().trim().min(1).max(40),
  apartment: z.string().max(20).optional(),
  entrance: z.string().max(20).optional(),
  floor: z.string().max(20).optional(),
  landmark: z.string().max(120).optional(),
  source: z.enum(["map", "gps"]),
});

const selection = z
  .object({
    branchId: z.string().min(1).max(40),
    addressId: z.string().min(1).max(80).optional(),
    location: coordinate.optional(),
  })
  .refine((value) => !(value.addressId && value.location));

type Customer = { id: string; name: string };
type Choice = z.infer<typeof selection>;
type Cart = NonNullable<
  Awaited<ReturnType<TelegramCartService["getCartWithItems"]>>
>;
type Preview = { branches: string[]; addresses: string[] };
type Quote = { dto: CreateOnlineOrderDto; revision: string; total: string };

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
  ) {}

  async options(tenantId: string, customer: Customer) {
    const [branches, addresses, feature] = await Promise.all([
      this.branches.listCustomerBranches(tenantId),
      this.prisma.customerAddress.findMany({
        where: { customerId: customer.id },
        orderBy: { updatedAt: "desc" },
        select: { id: true, label: true },
      }),
      this.prisma.tenantFeature.findUnique({
        where: { tenantId_code: { tenantId, code: "DELIVERY" } },
        select: { isEnabled: true },
      }),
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
        }))
        .filter((branch) => branch.pickup || branch.delivery),
      addresses: delivery ? addresses : [],
      delivery,
    };
  }

  async tracking(customer: Customer, limit = 10) {
    const rows = await this.prisma.customerOrder.findMany({
      where: { customerId: customer.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: {
        type: true,
        order: {
          select: { orderNumber: true, displayOrderNumber: true, status: true },
        },
      },
    });
    return rows.map(({ type, order }) => ({
      number: order.displayOrderNumber ?? order.orderNumber,
      status: orderStatusLabel(order.status, type),
    }));
  }

  parseChoice(value: unknown): Choice {
    const input = selection.safeParse(value);
    if (!input.success)
      throw new BadRequestException("Filial va manzilni tekshiring.");
    return input.data;
  }

  async quote(tenantId: string, customer: Customer, choice: Choice) {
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
      const parsed = coordinate.safeParse(location);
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
    const price = await this.orders.quoteCheckout(customer.id, dto);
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
      status: orderStatusLabel(result.order.status, quote.dto.type),
    };
  }

  async widgetAction(tenantId: string, customer: Customer, command: string) {
    if (command === "orders")
      return { orders: await this.tracking(customer, 3) };
    if (command === "cart") {
      const cart = await this.cart.getCartWithItems(customer.id);
      const options = await this.options(tenantId, customer);
      const ref = randomBytes(9).toString("base64url");
      const branches = options.branches.slice(0, 4);
      const addresses = options.addresses.slice(0, 3);
      await this.cache.setJson(
        this.key(customer, "view", ref),
        {
          branches: branches.map((branch) => branch.id),
          addresses: addresses.map((address) => address.id),
        } satisfies Preview,
        expiryMs,
      );
      return {
        view: ref,
        count: cart?.items.length ?? 0,
        items: (cart?.items ?? [])
          .slice(0, 4)
          .map(
            (item) =>
              Number(item.quantity) + " × " + item.product.name.slice(0, 22),
          ),
        branches: branches.map((branch) => [
          branch.name.slice(0, 28),
          branch.pickup,
          branch.delivery,
        ]),
        addresses: addresses.map((address) => address.label.slice(0, 22)),
      };
    }
    const [action, ref, branch, address] = command.split(":");
    if (!ref || !/^[A-Za-z0-9_-]{12}$/.test(ref))
      throw new BadRequestException("Savatni qayta oching.");
    if (action === "confirm")
      return { order: await this.confirm(customer, ref) };
    const view = await this.cache.getJson<Preview>(
      this.key(customer, "view", ref),
    );
    const branchId = view?.branches[Number(branch)];
    const addressId =
      address === "-" ? undefined : view?.addresses[Number(address)];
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

  private key(customer: Customer, kind: "quote" | "view", ref: string) {
    return "telegram:menu:checkout:" + customer.id + ":" + kind + ":" + ref;
  }
}
