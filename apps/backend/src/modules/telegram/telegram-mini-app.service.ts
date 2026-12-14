import { TelegramInteractiveCheckout } from "./telegram-interactive-checkout.service";
import {
  telegramChatOrderLabel,
  telegramMenuUrl,
  telegramWidgetEnabled,
} from "./telegram-menu-config";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { deflateSync } from "node:zlib";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import { PrismaService } from "../../prisma/prisma.service";
import { CourierTrackingService } from "../customers/courier-tracking.service";
import { customerVisibleProductWhere } from "../customers/customer-catalog-visibility";
import { TelegramCartService } from "./telegram-cart.service";
import { customerCallbackPrefix } from "./telegram-customer-presentation";
import {
  resolveTelegramPhotoUrl,
  TelegramCustomerApiError,
  TelegramCustomerScreenService,
} from "./telegram-customer-screen.service";
import { buildTelegramMenuWidget } from "./telegram-menu-widget";

const featuredCodes = [
  "CLASSIC_BURGER",
  "CLASSIC_LAVASH",
  "FRESH_HOT_DOG",
  "NUGGETS",
  "DONER_PLATE",
];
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
const legacyMenuCallback = z.object({
  id: z.string().min(1).max(100),
  data: z.literal(`${customerCallbackPrefix}:menu`),
  from: privateActor.shape.from,
  message: z.object({
    chat: privateActor.shape.chat,
    reply_markup: z.object({
      inline_keyboard: z.array(
        z.array(
          z.object({
            text: z.string(),
            callback_data: z.string().optional(),
          }),
        ),
      ),
    }),
  }),
});
const widgetQuery = privateActor.extend({
  id: z.string().min(1).max(100),
  data: z
    .string()
    .min(1)
    .refine((value) => Buffer.byteLength(value) <= 64),
  type: z.object({ type: z.literal("data") }).optional(),
});

function widgetSendFailure(error: unknown): string {
  if (!(error instanceof TelegramCustomerApiError)) {
    return error instanceof Error && error.name === "TimeoutError"
      ? "timeout"
      : "transport";
  }
  let description = "";
  try {
    const response = z
      .object({ description: z.string() })
      .safeParse(JSON.parse(error.responseBody));
    if (response.success) description = response.data.description;
  } catch {
    // A proxy can return a non-JSON error response.
  }
  const code = description.match(
    /\b(?:INPUT_MEDIA_WIDGET|WIDGET|BUTTON|CHAT)_[A-Z_]{2,60}\b/,
  )?.[0];
  if (code) return `HTTP ${error.status} ${code}`;
  if (/chat not found/i.test(description))
    return `HTTP ${error.status} chat_not_found`;
  if (/not supported|not allowed|unsupported/i.test(description))
    return `HTTP ${error.status} unsupported`;
  return `HTTP ${error.status}`;
}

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
  private readonly logger = new Logger(TelegramMiniAppService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cart: TelegramCartService,
    private readonly screen: TelegramCustomerScreenService,
    private readonly checkout?: TelegramInteractiveCheckout,
  ) {}

  private appUrl() {
    return telegramMenuUrl();
  }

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
      select: { id: true, name: true },
    });
  }

  private async webActor(body: unknown, trustedTenantId: string) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!this.appUrl() || !token)
      throw new NotFoundException("Telegram menyusi hozir yopiq.");
    const params = webRequest.safeParse(body);
    if (!params.success)
      throw new UnauthorizedException("Menyuni Telegram botidan oching.");
    const userId = validateTelegramMiniAppUser(params.data.initData, token);
    const tenantId = await resolveSoleActiveTenantId(this.prisma);
    if (tenantId !== trustedTenantId)
      throw new NotFoundException("Telegram menyusi topilmadi.");
    return { tenantId, customer: await this.findCustomer(tenantId, userId) };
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
      select: { ...selectProduct, description: true },
    });
    return {
      products: rows.map((row) => ({ ...menuProduct(row), description: row.description ?? null })),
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
    action: "options" | "quote" | "confirm" | "orders" | "order" | "tracking",
    body: unknown,
    trustedTenantId: string,
  ) {
    const { tenantId, customer } = await this.webActor(body, trustedTenantId);
    if (!customer || !this.checkout)
      throw new UnauthorizedException(
        "Telefon raqamingizni Telegram botida bog‘lang.",
      );
    if (action === "tracking" || action === "order") {
      const payload = z.object({ orderId: id }).safeParse(body);
      if (!payload.success) throw new BadRequestException("Buyurtma raqamini tekshiring.");
      if (action === "order") return this.checkout.orderDetails(tenantId, customer, payload.data.orderId);
      return CourierTrackingService.read(this.prisma, payload.data.orderId, customer.id, tenantId);
    }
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

  async handleUpdate(update: unknown, tenantId: string): Promise<boolean> {
    if (typeof update !== "object" || update === null) return false;
    const appUrl = this.appUrl();
    if (!appUrl) return false;

    if ("widget_query" in update) {
      const query = widgetQuery.safeParse(update.widget_query);
      if (!query.success) return false;
      const { chat, from, id: queryId, data } = query.data;
      if (chat.id !== from.id) return false;
      let result: object;
      try {
        if (!telegramWidgetEnabled())
          throw new BadRequestException("Tezkor menyu vaqtincha yopiq.");
        if (
          /^(?:cart(?::|$)|orders$|quote:|confirm:|edit:|location:)/.test(
            data,
          ) &&
          this.checkout
        ) {
          const customer = await this.findCustomer(tenantId, String(from.id));
          result = customer
            ? await this.checkout.widgetAction(
                tenantId,
                customer,
                data,
                String(chat.id),
              )
            : {
                message: "Telefon raqamingizni botdagi tugma orqali bog‘lang.",
              };
        } else {
          result = await this.addFromWidget(tenantId, String(from.id), data);
        }
      } catch (error) {
        result = {
          message:
            error instanceof BadRequestException ||
            error instanceof NotFoundException ||
            error instanceof ConflictException
              ? error.message
              : "Qayta urinib ko‘ring.",
          accepted: false,
        };
      }
      await this.screen.telegramRequest("answerWidgetQuery", {
        widget_query_id: queryId,
        data: JSON.stringify(result),
      });
      return true;
    }

    if ("callback_query" in update) {
      if (!telegramWidgetEnabled()) return false;
      const parsed = legacyMenuCallback.safeParse(update.callback_query);
      if (!parsed.success) return false;
      const { data, from, id: callbackId, message } = parsed.data;
      if (
        message.chat.id !== from.id ||
        !message.reply_markup.inline_keyboard.some((row) =>
          row.some(
            (button) =>
              button.text === "💬 Chatda buyurtma" &&
              button.callback_data === data,
          ),
        )
      )
        return false;
      await this.screen.telegramRequest("answerCallbackQuery", {
        callback_query_id: callbackId,
      });
      await this.sendMenu(String(message.chat.id), tenantId, appUrl);
      return true;
    }

    if (!("message" in update)) return false;
    const message = privateActor
      .extend({ text: z.string() })
      .safeParse(update.message);
    if (!message.success || message.data.chat.id !== message.data.from.id)
      return false;
    const text = message.data.text.trim();
    if (
      text !== "/miniapp" &&
      !(
        telegramWidgetEnabled() &&
        ["🍽 Menyu", telegramChatOrderLabel].includes(text)
      )
    )
      return false;
    await this.sendMenu(String(message.data.chat.id), tenantId, appUrl);
    return true;
  }

  async offerAfterStart(update: unknown, tenantId: string) {
    const appUrl = this.appUrl();
    if (
      !appUrl ||
      !telegramWidgetEnabled() ||
      typeof update !== "object" ||
      update === null ||
      !("message" in update)
    )
      return;
    const message = privateActor
      .extend({ text: z.literal("/start") })
      .safeParse(update.message);
    if (!message.success || message.data.chat.id !== message.data.from.id)
      return;
    await this.sendMenu(String(message.data.chat.id), tenantId, appUrl);
  }

  private async sendMenu(
    chatId: string,
    tenantId: string,
    appUrl: string,
  ): Promise<void> {
    const reply_markup = {
      inline_keyboard: [
        [
          {
            text: "Mini App · To‘liq menyu",
            web_app: { url: appUrl },
          },
        ],
        [
          {
            text: "Matnli menyu",
            callback_data: `${customerCallbackPrefix}:menu`,
          },
        ],
      ],
    };

    if (telegramWidgetEnabled()) {
      const rows = await this.prisma.product.findMany({
        where: {
          ...this.productsWhere(tenantId),
          branchId: null,
          code: { in: featuredCodes },
        },
        select: selectProduct,
      });
      const products = featuredCodes
        .flatMap((code) => rows.filter((row) => row.code === code).slice(0, 1))
        .map(menuProduct)
        .filter(
          (product) =>
            product.variants.length <= 5 && product.modifiers.length <= 5,
        );
      const html = buildTelegramMenuWidget(products);
      if (html) {
        try {
          await this.screen.telegramRequest("sendWidget", {
            chat_id: chatId,
            html,
            allow_queries: true,
            caption: "Mazetto Food · Chatda buyurtma",
            reply_markup,
          });
          return;
        } catch (error) {
          const bytes = Buffer.byteLength(html);
          const compressed = deflateSync(html, { level: 9 }).length;
          this.logger.warn(
            `Telegram Widget delivery failed: ${widgetSendFailure(error)} (HTML ${bytes} bytes, compressed ${compressed} bytes)`,
          );
        }
      } else {
        this.logger.warn(
          "Telegram Widget delivery skipped: no compatible menu layout",
        );
      }
    }
    await this.screen.telegramRequest("sendMessage", {
      chat_id: chatId,
      text: telegramWidgetEnabled()
        ? "Chat ichidagi karta vaqtincha ochilmadi. Buyurtma uchun quyidagi menyulardan birini tanlang."
        : "Mazetto menyusini oching.",
      reply_markup,
    });
  }

  private async addFromWidget(tenantId: string, userId: string, input: string) {
    const match =
      /^([A-Za-z0-9_-]{1,26}):([a-f0-9]{8}):([0-4]):([1-9][0-9]?):([0-9a-z]{0,10}):([a-f0-9]{12})$/.exec(
        input,
      );
    if (!match || !telegramWidgetEnabled())
      throw new BadRequestException("Tezkor menyuni qayta oching.");
    const [
      ,
      productId = "",
      revision = "",
      variantIndex = "",
      quantity = "",
      modifierCodes = "",
      operationKey = "",
    ] = match;
    const customer = await this.findCustomer(tenantId, userId);
    if (!customer)
      return {
        message: "Telefon raqamingizni botdagi tugma orqali bog‘lang.",
        accepted: false,
      };
    const row = await this.prisma.product.findFirst({
      where: {
        ...this.productsWhere(tenantId),
        id: productId,
        branchId: null,
        code: { in: featuredCodes },
      },
      select: selectProduct,
    });
    if (!row) throw new NotFoundException("Mahsulot hozir mavjud emas.");
    const product = menuProduct(row);
    if (
      !product.revision.startsWith(revision) ||
      modifierCodes.length !== product.modifiers.length * 2 ||
      Number(variantIndex) >= Math.max(1, product.variants.length)
    )
      throw new BadRequestException(
        "Menyu o‘zgardi. Mini App tugmasidan yangilang.",
      );
    const parsed = selection.safeParse({
      productId,
      revision: product.revision,
      variantId: product.variants[Number(variantIndex)]?.id ?? null,
      quantity: Number(quantity),
      operationKey,
      modifiers: product.modifiers.map((item, index) => ({
        modifierId: item.id,
        quantity: parseInt(modifierCodes.slice(index * 2, index * 2 + 2), 36),
      })),
    });
    if (!parsed.success)
      throw new BadRequestException("Mahsulot tanlovi yaroqsiz.");
    await this.addSelection(tenantId, customer.id, parsed.data, row);
    return { message: "Savatga qo‘shildi", accepted: true };
  }
}
