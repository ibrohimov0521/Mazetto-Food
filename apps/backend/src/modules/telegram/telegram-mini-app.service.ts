import { telegramMenuUrl } from "./telegram-menu-config";
import { updateCustomerOrderAddress } from "../customers/customer-order-address";
import { TelegramInteractiveCheckout, telegramDeliveryCoordinate } from "./telegram-interactive-checkout.service";

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import { PrismaService } from "../../prisma/prisma.service";
import { CourierTrackingService } from "../customers/courier-tracking.service";
import { customerVisibleProductWhere } from "../customers/customer-catalog-visibility";
import { TelegramCartService } from "./telegram-cart.service";
import {
  resolveTelegramPhotoUrl,
  TelegramCustomerScreenService,
} from "./telegram-customer-screen.service";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,36}$/);
const selection = z.object({
  productId: id,
  revision: z.string().regex(/^[a-f0-9]{12}$/),
  variantId: id.nullable(),
  quantity: z.number().int().min(1).max(99),
  modifiers: z
    .array(
      z.object({ modifierId: id, quantity: z.number().int().min(0).max(99) }),
    )
    .max(100),
  operationKey: z.string().regex(/^[A-Za-z0-9_-]{12,40}$/),
});
const webRequest = z.object({ initData: z.string().min(1).max(8192) });
const telegramId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const privateActor = z.object({
  from: z.object({ id: telegramId }),
  chat: z.object({ id: telegramId, type: z.literal("private") }),
});
const widgetQuery = privateActor.extend({
  id: z.string().min(1).max(100),
  data: z
    .string()
    .min(1)
    .refine((value) => Buffer.byteLength(value) <= 64),
  type: z.object({ type: z.literal("data") }).optional(),
});

export function validateTelegramMiniAppUser(
  initData: string,
  token: string,
  now = Date.now(),
): string {
  const data = new URLSearchParams(initData);
  const values = [...data.entries()];
  const hash = data.get("hash") ?? "";
  const stamp = data.get("auth_date") ?? "";
  if (
    values.length !== new Set(data.keys()).size ||
    !/^[0-9a-f]{64}$/.test(hash) ||
    !/^\d{1,12}$/.test(stamp) ||
    Number(stamp) * 1000 < now - 60 * 60 * 1000 ||
    Number(stamp) * 1000 > now + 30_000
  ) {
    throw new UnauthorizedException("Telegram oynasini yopib, qayta oching.");
  }
  const check = values
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = createHmac("sha256", key).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) {
    throw new UnauthorizedException("Telegram tasdiqlovi yaroqsiz.");
  }
  try {
    const user = z
      .object({ id: telegramId })
      .parse(JSON.parse(data.get("user") ?? ""));
    return String(user.id);
  } catch {
    throw new UnauthorizedException("Telegram hisobi aniqlanmadi.");
  }
}

function httpsUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

const selectProduct = {
  id: true,
  code: true,
  name: true,
  imageUrl: true,
  sellingPrice: true,
  category: { select: { id: true, name: true } },
  variants: {
    where: { isAvailable: true },
    orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, name: true, sellingPrice: true },
  },
  modifiers: {
    where: { modifier: { isActive: true } },
    orderBy: [{ sortOrder: "asc" }, { modifierId: "asc" }],
    select: {
      modifierId: true,
      isRequired: true,
      minSelect: true,
      maxSelect: true,
      modifier: { select: { name: true, price: true, imageUrl: true } },
    },
  },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof selectProduct }>;

function menuProduct(row: ProductRow) {
  const variants = row.variants.map((variant) => ({
    id: variant.id,
    name: variant.name,
    price: Number(variant.sellingPrice),
  }));
  const modifiers = row.modifiers.map((item) => {
    const min = Math.max(item.minSelect ?? 0, item.isRequired ? 1 : 0);
    return {
      id: item.modifierId,
      name: item.modifier.name,
      price: Number(item.modifier.price),
      imageUrl: item.modifier.imageUrl,
      min,
      max: Math.max(min, Math.min(99, item.maxSelect ?? 99)),
    };
  });
  const price = Number(row.sellingPrice);
  const revision = createHash("sha256")
    .update(JSON.stringify([price, variants, modifiers.map(({ id, name, price: modifierPrice, min, max }) => ({ id, name, price: modifierPrice, min, max }))]))
    .digest("hex")
    .slice(0, 12);
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    price,
    variants,
    modifiers,
    revision,
    imageUrl: row.imageUrl ? resolveTelegramPhotoUrl(row.imageUrl) : null,
  };
}

@Injectable()
export class TelegramMiniAppService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cart: TelegramCartService,
    private readonly screen: TelegramCustomerScreenService,
    private readonly checkout?: TelegramInteractiveCheckout,
  ) {}

  private botLink() {
    const url = httpsUrl(
      process.env.TELEGRAM_CUSTOMER_BOT_URL || process.env.TELEGRAM_BOT_URL,
    );
    if (
      url?.hostname !== "t.me" ||
      !/^\/[A-Za-z0-9_]{5,32}\/?$/.test(url.pathname)
    )
      return null;
    url.search = "";
    url.hash = "";
    return url.toString();
  }

  private productsWhere(tenantId: string): Prisma.ProductWhereInput {
    const ownCatalog = { OR: [{ branchId: null }, { branch: { tenantId } }] };
    return {
      isAvailable: true,
      AND: [customerVisibleProductWhere(), ownCatalog],
      category: { isActive: true, ...ownCatalog },
    };
  }

  private findCustomer(tenantId: string, userId: string) {
    return this.prisma.customer.findUnique({
      where: { tenantId_telegramUserId: { tenantId, telegramUserId: userId } },
      select: { id: true, name: true, phone: true },
    });
  }

  private async webIdentity(body: unknown, trustedTenantId: string) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!telegramMenuUrl() || !token)
      throw new NotFoundException("Telegram menyusi hozir yopiq.");
    const params = webRequest.safeParse(body);
    if (!params.success)
      throw new UnauthorizedException("Menyuni Telegram botidan oching.");
    const userId = validateTelegramMiniAppUser(params.data.initData, token);
    const tenantId = await resolveSoleActiveTenantId(this.prisma);
    if (tenantId !== trustedTenantId)
      throw new NotFoundException("Telegram menyusi topilmadi.");
    return { tenantId, userId };
  }

  private async webActor(body: unknown, trustedTenantId: string) {
    const { tenantId, userId } = await this.webIdentity(body, trustedTenantId);
    return { tenantId, customer: await this.findCustomer(tenantId, userId) };
  }

  async profile(body: unknown, trustedTenantId: string) {
    const { tenantId, userId } = await this.webIdentity(body, trustedTenantId);
    const profile = await this.prisma.customer.findUnique({
      where: { tenantId_telegramUserId: { tenantId, telegramUserId: userId } },
      select: {
        name: true,
        phone: true,
        addresses: {
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: 8,
          select: { id: true, label: true, location: true },
        },
        favorites: {
          where: { product: this.productsWhere(tenantId) },
          orderBy: [{ createdAt: "desc" }, { productId: "asc" }],
          take: 8,
          select: { productId: true, product: { select: { name: true } } },
        },
      },
    });
    if (!profile) return null;
    return {
      name: profile.name,
      phone: profile.phone,
      addresses: profile.addresses.map(({ id: addressId, label, location }) => ({
        id: addressId,
        label,
        // Display only the saved street string, never coordinates or delivery notes.
        address: location && typeof location === "object" && !Array.isArray(location)
          && typeof location.address === "string" ? location.address : null,
      })),
      favorites: profile.favorites.map(({ productId, product }) => ({ id: productId, name: product.name })),
    };
  }

  async marketingPreference(body: unknown, trustedTenantId: string) {
    const { tenantId, userId } = await this.webIdentity(body, trustedTenantId);
    const parsed = z.strictObject({
      initData: z.string(),
      enabled: z.boolean().optional(),
      expected: z.boolean().optional(),
    }).safeParse(body);
    if (!parsed.success || ((parsed.data.enabled === undefined) !== (parsed.data.expected === undefined))) {
      throw new BadRequestException("Reklama sozlamasini tekshiring.");
    }
    const { enabled, expected } = parsed.data;
    const subject = Prisma.sql`"tenantId" = ${tenantId} AND "telegramUserId" = ${userId}
      AND "chatId" = ${userId} AND "isBlocked" IS NOT TRUE`;
    if (enabled !== undefined && expected !== undefined) {
      const updated = await this.prisma.$executeRaw`UPDATE "telegram_bot_users"
        SET "marketingOptIn" = ${enabled}, "updatedAt" = now()
        WHERE ${subject} AND "marketingOptIn" = ${expected}`;
      if (!updated) throw new ConflictException("Sozlama o‘zgargan. Yangilab, qayta urinib ko‘ring.");
      return { available: true, enabled };
    }
    const [row] = await this.prisma.$queryRaw<{ marketingOptIn: boolean }[]>`
      SELECT "marketingOptIn" FROM "telegram_bot_users" WHERE ${subject}`;
    return { available: Boolean(row), enabled: row?.marketingOptIn ?? false };
  }

  async menu(body: unknown, trustedTenantId: string) {
    const { tenantId, customer } = await this.webActor(body, trustedTenantId);
    const rows = await this.prisma.product.findMany({
      where: this.productsWhere(tenantId),
      orderBy: [
        { category: { sortOrder: "asc" } },
        { sortOrder: "asc" },
        { id: "asc" },
      ],
      select: {
        ...selectProduct,
        description: true,
        isCombo: true,
        miniCategoryId: true,
        category: {
          select: {
            id: true,
            name: true,
            code: true,
            miniCategories: {
              orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
              select: { id: true, name: true, icon: true },
            },
          },
        },
      },
    });
    const categories = [...new Map(rows.map(({ category }) => [category.id, category])).values()];
    return {
      categories,
      products: rows.map((row) => ({
        ...menuProduct(row),
        category: { id: row.category.id, name: row.category.name },
        miniCategoryId: row.miniCategoryId ?? null,
        isCombo: row.isCombo,
        description: row.description ?? null,
      })),
      linked: Boolean(customer),
      botLink: this.botLink(),
      cart: customer ? await this.cartSummary(customer.id) : null,
    };
  }

  async addFromWeb(body: unknown, trustedTenantId: string) {
    const { tenantId, customer } = await this.webActor(body, trustedTenantId);
    if (!customer)
      throw new UnauthorizedException(
        "Avval Telegram botida telefon raqamingizni bog‘lang.",
      );
    const parsed = selection.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("Mahsulot tanlovi yaroqsiz.");
    await this.addSelection(tenantId, customer.id, parsed.data);
    return this.cartSummary(customer.id);
  }

  async viewCart(body: unknown, trustedTenantId: string) {
    const { customer } = await this.webActor(body, trustedTenantId);
    return customer ? this.cartSummary(customer.id) : null;
  }

  async changeQuantity(body: unknown, trustedTenantId: string) {
    const { customer } = await this.webActor(body, trustedTenantId);
    if (!customer)
      throw new UnauthorizedException(
        "Avval Telegram botida telefon raqamingizni bog‘lang.",
      );
    const parsed = z
      .object({
        itemId: id,
        operation: z.enum(["dec", "inc", "remove"]),
        expected: z.number().positive().max(9_999_999.999),
      })
      .safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("Savat qatorini qayta tanlang.");
    const { itemId, operation, expected } = parsed.data;
    const changed = await this.cart.changeQuantity(
      customer.id,
      itemId,
      operation,
      expected,
    );
    return { ...(await this.cartSummary(customer.id)), changed };
  }

  async webCheckout(
    action: "options" | "quote" | "confirm" | "orders" | "order" | "tracking" | "address" | "active",
    body: unknown,
    trustedTenantId: string,
  ) {
    const { tenantId, customer } = await this.webActor(body, trustedTenantId);
    if (!customer || !this.checkout)
      throw new UnauthorizedException(
        "Telefon raqamingizni Telegram botida bog‘lang.",
      );
    if (action === "address") {
      const payload = z.object({ orderId: id, location: telegramDeliveryCoordinate }).safeParse(body);
      if (!payload.success) throw new BadRequestException("Manzilni tekshiring.");
      return updateCustomerOrderAddress(this.prisma, customer.id, tenantId, payload.data.orderId, { ...payload.data.location, apartment: payload.data.location.apartment ?? "", entrance: payload.data.location.entrance ?? "", floor: payload.data.location.floor ?? "", landmark: payload.data.location.landmark ?? "", ...(payload.data.location.accuracyMeters === undefined ? {} : { accuracyMeters: payload.data.location.accuracyMeters }) } as import("../customers/dto/delivery-location.dto").DeliveryLocationDto, "TELEGRAM");
    }
    if (action === "tracking" || action === "order") {
      const payload = z.object({ orderId: id }).safeParse(body);
      if (!payload.success) throw new BadRequestException("Buyurtma raqamini tekshiring.");
      if (action === "order") return this.checkout.orderDetails(tenantId, customer, payload.data.orderId);
      return CourierTrackingService.read(this.prisma, payload.data.orderId, customer.id, tenantId);
    }
    if (action === "active") return this.checkout.webOrders(tenantId, customer, true);
    if (action === "orders") return this.checkout.webOrders(tenantId, customer);
    if (action === "options") return this.checkout.options(tenantId, customer);
    if (action === "quote")
      return this.checkout.quote(
        tenantId,
        customer,
        this.checkout.parseChoice(body),
        true,
      );
    const payload = z.object({ ref: z.string() }).safeParse(body);
    if (!payload.success)
      throw new BadRequestException("Hisobni qayta oching.");
    return this.checkout.confirm(customer, payload.data.ref);
  }

  private async cartSummary(customerId: string) {
    const cart = await this.cart.getCartWithItems(customerId);
    const items = cart?.items ?? [];
    const { total, details } = await this.cart.calculateCartTotals(items);
    return { total: total.toString(), items: details };
  }

  private async addSelection(
    tenantId: string,
    customerId: string,
    data: z.infer<typeof selection>,
    row?: ProductRow,
  ) {
    const current =
      row ??
      (await this.prisma.product.findFirst({
        where: { ...this.productsWhere(tenantId), id: data.productId },
        select: selectProduct,
      }));
    if (!current) throw new NotFoundException("Mahsulot hozir mavjud emas.");
    const product = menuProduct(current);
    if (product.revision !== data.revision)
      throw new BadRequestException("Menyu o‘zgardi. Uni qayta oching.");
    if (
      product.variants.length
        ? !product.variants.some((variant) => variant.id === data.variantId)
        : data.variantId !== null
    ) {
      throw new BadRequestException("Mahsulot turini qayta tanlang.");
    }
    const requested = new Map(
      data.modifiers.map((item) => [item.modifierId, item.quantity]),
    );
    if (
      requested.size !== data.modifiers.length ||
      [...requested.keys()].some(
        (key) => !product.modifiers.some((item) => item.id === key),
      )
    ) {
      throw new BadRequestException("Qo‘shimchalarni qayta tanlang.");
    }
    const modifiers = product.modifiers.flatMap((item) => {
      const quantity = requested.get(item.id) ?? item.min;
      if (quantity < item.min || quantity > item.max)
        throw new BadRequestException("Qo‘shimcha miqdori yaroqsiz.");
      return quantity ? [{ modifierId: item.id, quantity }] : [];
    });
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify([
          data.productId,
          data.variantId,
          data.quantity,
          modifiers,
        ]),
      )
      .digest("hex");
    await this.cart.addCartItem(
      customerId,
      data.productId,
      data.variantId,
      data.quantity,
      modifiers,
      { key: data.operationKey, requestHash },
    );
  }

  async handleUpdate(update: unknown): Promise<boolean> {
    if (typeof update !== "object" || update === null || !("widget_query" in update)) return false;
    const query = widgetQuery.safeParse(update.widget_query);
    if (!query.success || query.data.chat.id !== query.data.from.id) return false;
    // Messages sent before the rollout can no longer add, quote or confirm.
    await this.screen.telegramRequest("answerWidgetQuery", {
      widget_query_id: query.data.id,
      data: JSON.stringify({
        accepted: false,
        message: "Chatda buyurtma berish yopildi. Mini App’ni /menu orqali oching.",
      }),
    });
    return true;
  }
}
