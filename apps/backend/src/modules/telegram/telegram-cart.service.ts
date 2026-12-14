import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import {
  TelegramCustomerScreenService,
  type CustomerScreenTarget,
} from "./telegram-customer-screen.service";
import {
  cartModifierSignature,
  customerCallbackPrefix,
  escapeHtml,
  formatMoney,
  readCartModifiers,
} from "./telegram-customer-presentation";

/*
 * Telegram savatining MA'LUMOT qatlami: o'qish, narx hisoblash va
 * qulflash. Xabar chizish bu yerda EMAS — u buyurtma servisida qoladi.
 *
 * NIMA UCHUN AJRATILDI. Checkout oqimi savatni o'qishi kerak, lekin
 * savat o'qish buyurtma servisida yashardi — ya'ni checkout'ni alohida
 * chiqarish halqa bog'liqlik yaratardi. Endi ikkalasi ham shu servisga
 * pastga qarab bog'lanadi.
 */
export type TelegramCartAction = "dec" | "inc" | "remove";

@Injectable()
export class TelegramCartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly screen: TelegramCustomerScreenService,
  ) {}

  async getOrCreateCart(customerId: string) {
    const existing = await this.prisma.cart.findFirst({
      where: { customerId },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    });

    if (existing) {
      return existing;
    }

    return this.prisma.cart.create({
      data: { customerId },
      select: { id: true },
    });
  }

  /*
   * Tranzaksiya ichidagi nusxasi ATAYLAB alohida: `this.prisma` bilan
   * yaratilgan savat tranzaksiyaga KIRMAYDI va rollback bo'lganda
   * yetim qator bo'lib qolardi.
   */
  async getOrCreateCartForTransaction(
    tx: Prisma.TransactionClient,
    customerId: string,
  ): Promise<{ id: string }> {
    const existing = await tx.cart.findFirst({
      where: { customerId },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    });

    if (existing) {
      return existing;
    }

    return tx.cart.create({
      data: { customerId },
      select: { id: true },
    });
  }

  getCartWithItems(
    customerId: string,
    db: Pick<Prisma.TransactionClient, "cart"> = this.prisma,
  ) {
    return db.cart.findFirst({
      where: { customerId },
      orderBy: { updatedAt: "desc" },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
          include: {
            product: {
              select: {
                id: true,
                name: true,
                sellingPrice: true,
                modifiers: {
                  where: { modifier: { isActive: true } },
                  orderBy: { sortOrder: "asc" },
                  include: { modifier: true },
                },
              },
            },
            variant: { select: { id: true, name: true, sellingPrice: true } },
          },
        },
      },
    });
  }

  getCheckoutCart(customerId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTelegramCart(tx, customerId);
      return this.getCartWithItems(customerId, tx);
    });
  }

  async addCartItem(
    customerId: string,
    productId: string,
    variantId: string | null,
    quantity = 1,
    modifiers: Array<{ modifierId: string; quantity: number }> = [],
    operation?: { key: string; requestHash: string },
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTelegramCart(tx, customerId);
      const scope = "telegram-mini-cart:" + customerId;
      if (operation) {
        const previous = await tx.idempotencyRequest.findUnique({
          where: { scope_key: { scope, key: operation.key } },
        });
        if (previous) {
          if (previous.requestHash !== operation.requestHash) {
            throw new ConflictException(
              "Bu savat amali boshqa tanlov uchun ishlatilgan.",
            );
          }
          return;
        }
        const summary = await tx.telegramCheckoutSession.findFirst({
          where: { customerId, step: "SUMMARY", expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        if (summary) {
          throw new ConflictException(
            "Botdagi buyurtmani yakunlang yoki /cancel yuboring.",
          );
        }
        await tx.idempotencyRequest.create({
          data: {
            scope,
            key: operation.key,
            requestHash: operation.requestHash,
            correlationId: operation.key,
            status: "COMPLETED",
            completedAt: new Date(),
            expiresAt: new Date(),
          },
        });
      }
      const cart = await this.getOrCreateCartForTransaction(tx, customerId);
      await this.lockCartLine(tx, cart.id, productId, variantId);

      const existingItems = await tx.cartItem.findMany({
        where: {
          cartId: cart.id,
          productId,
          variantId,
          notes: null,
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quantity: true,
          modifierSnapshot: true,
        },
      });
      const existing = existingItems.find(
        (item) =>
          cartModifierSignature(readCartModifiers(item.modifierSnapshot)) ===
          cartModifierSignature(modifiers),
      );

      if (existing) {
        await tx.cartItem.update({
          where: { id: existing.id },
          data: {
            quantity: new Prisma.Decimal(existing.quantity).add(quantity),
          },
          select: { id: true },
        });
        return;
      }

      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          productId,
          variantId,
          quantity: new Prisma.Decimal(quantity),
          modifierSnapshot: modifiers.map(
            ({ modifierId, quantity: count }) => ({
              modifierId,
              quantity: count,
            }),
          ),
        },
        select: { id: true },
      });
    });
  }

  async changeQuantity(
    customerId: string,
    itemId: string,
    action: TelegramCartAction,
    expected?: number,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTelegramCart(tx, customerId);
      const cart = await this.getCartWithItems(customerId, tx);
      const item = cart?.items.find((row) => row.id === itemId);
      if (!item) return false;
      const current = Number(item.quantity);
      if (expected !== undefined && expected !== current) return false;
      if (action === "remove" || (action === "dec" && item.quantity.lte(1))) {
        await tx.cartItem.delete({ where: { id: item.id } });
        return true;
      }
      if (action === "inc" && current >= 99) return false;
      await tx.cartItem.update({
        where: { id: item.id },
        data: { quantity: item.quantity.add(action === "inc" ? 1 : -1) },
      });
      return true;
    });
  }

  async clearCart(customerId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTelegramCart(tx, customerId);
      const cart = await tx.cart.findFirst({
        where: { customerId },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      });
      if (!cart) return 0;
      const deleted = await tx.cartItem.deleteMany({
        where: { cartId: cart.id },
      });
      return deleted.count;
    });
  }

  /*
   * Narx SERVERDA hisoblanadi va modifikator narxlari bazadan JORIY
   * holatda o'qiladi — savatda saqlangan eski narx ishlatilmaydi.
   */
  async calculateCartTotals(
    items: NonNullable<
      Awaited<ReturnType<TelegramCartService["getCartWithItems"]>>
    >["items"],
  ) {
    const modifierIds = [
      ...new Set(
        items.flatMap((item) =>
          readCartModifiers(item.modifierSnapshot).map(
            (modifier) => modifier.modifierId,
          ),
        ),
      ),
    ];
    const modifiers = modifierIds.length
      ? await this.prisma.modifier.findMany({
          where: { id: { in: modifierIds }, isActive: true },
          select: { id: true, name: true, price: true },
        })
      : [];
    let total = new Prisma.Decimal(0);
    const details = items.map((item) => {
      const quantity = new Prisma.Decimal(item.quantity);
      // If a modifier is no longer active, the customer is not charged for it.
      const selectedModifiers = readCartModifiers(item.modifierSnapshot).flatMap((selected) => {
        const modifier = modifiers.find((candidate) => candidate.id === selected.modifierId);
        return modifier ? [{ name: modifier.name, quantity: selected.quantity, price: modifier.price.toString() }] : [];
      });
      const modifierTotal = selectedModifiers.reduce(
        (sum, selected) => sum.add(new Prisma.Decimal(selected.price).mul(selected.quantity)),
        new Prisma.Decimal(0),
      );
      const unitPrice = item.variant?.sellingPrice ?? item.product.sellingPrice;
      const lineTotal = unitPrice.add(modifierTotal).mul(quantity);
      total = total.add(lineTotal);
      return {
        id: item.id,
        productId: item.product.id,
        name: item.product.name,
        variant: item.variant?.name ?? null,
        quantity: quantity.toNumber(),
        unitPrice: unitPrice.toString(),
        lineTotal: lineTotal.toString(),
        modifiers: selectedModifiers,
      };
    });
    const lines = details.map((item) => {
      const modifierNames = item.modifiers.map((modifier) => modifier.name).join(", ");
      return [
        `${item.quantity}x <b>${escapeHtml(item.name)}</b>${item.variant ? ` ${escapeHtml(item.variant)}` : ""}`,
        modifierNames ? `  + ${escapeHtml(modifierNames)}` : "",
        `  ${formatMoney(new Prisma.Decimal(item.lineTotal))}`,
      ].filter(Boolean).join("\n");
    });

    return { lines, details, total };
  }

  /*
   * Bitta savat QATORI uchun qulf: bir mahsulotni ikki marta tez bosish
   * ikkita alohida qator yaratib yuborardi.
   */
  async lockCartLine(
    tx: Prisma.TransactionClient,
    cartId: string,
    productId: string,
    variantId: string | null,
  ): Promise<void> {
    await this.lockByKey(tx, [
      "telegram-cart-line",
      cartId,
      productId,
      variantId ?? "",
    ]);
  }

  /** Butun savat uchun qulf — checkout paytida qator qo'shilmasin. */
  async lockTelegramCart(
    tx: Prisma.TransactionClient,
    customerId: string,
  ): Promise<void> {
    await this.lockByKey(tx, ["telegram-cart", customerId]);
  }

  /*
   * `pg_advisory_xact_lock` ikkita 32-bitli butun son oladi, shuning uchun
   * kalit SHA-256 dan kesib olinadi. Qulf TRANZAKSIYA tugashi bilan
   * o'z-o'zidan bo'shaydi — qo'lda ochish kerak emas va xato yuz berganda
   * osilib qolmaydi.
   */
  private async lockByKey(
    tx: Prisma.TransactionClient,
    values: string[],
  ): Promise<void> {
    const hash = createHash("sha256").update(values.join(":")).digest();
    const firstKey = hash.readInt32BE(0);
    const secondKey = hash.readInt32BE(4);

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${firstKey}, ${secondKey})`;
  }

  /*
   * Savat EKRANI. Ma'lumot qatlami bilan bir joyda turadi, chunki u
   * faqat savatni o'qiydi va chizadi — buyurtma mantig'i yo'q.
   *
   * Buyurtma servisi ham, checkout oqimi ham shu metodni chaqiradi;
   * u buyurtma servisida qolganda checkout'ni ajratish halqa
   * bog'liqlik yaratardi.
   */
  async sendCart(
    target: CustomerScreenTarget,
    customer: { id: string },
  ): Promise<void> {
    const cart = await this.getCartWithItems(customer.id);
    if (!cart?.items.length) {
      await this.screen.renderCustomerScreen(target, {
        text: "🛒 Savatingiz bo'sh. Menyudan taom tanlang.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "🍽 Menyu",
                callback_data: `${customerCallbackPrefix}:menu`,
              },
            ],
            [
              {
                text: "🏠 Bosh menyu",
                callback_data: `${customerCallbackPrefix}:home`,
              },
            ],
          ],
        },
      });
      return;
    }
    const totals = await this.calculateCartTotals(cart.items);
    await this.screen.renderCustomerScreen(target, {
      text: [
        "🛒 <b>Savat</b>",
        "",
        ...totals.lines,
        "",
        `<b>Jami: ${formatMoney(totals.total)}</b>`,
      ].join("\n"),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          ...cart.items.map((item) => {
            const prefix = `${customerCallbackPrefix}:qty:${item.id}:`;
            const quantity = item.quantity.toString();
            return [
              {
                text: `− ${item.product.name.slice(0, 28)} (${quantity})`,
                callback_data: prefix + "dec:" + quantity,
              },
              ...(item.quantity.lt(99)
                ? [{ text: "+", callback_data: prefix + "inc:" + quantity }]
                : []),
              {
                text: "🗑 O‘chirish",
                callback_data: prefix + "remove:" + quantity,
              },
            ];
          }),
          [
            {
              text: "✅ Buyurtma berish",
              callback_data: `${customerCallbackPrefix}:checkout`,
            },
          ],
          [
            {
              text: "🗑 Savatni bo'shatish",
              callback_data: `${customerCallbackPrefix}:clear:ask`,
            },
          ],
          [
            {
              text: "🍽 Menyuga qaytish",
              callback_data: `${customerCallbackPrefix}:menu`,
            },
          ],
        ],
      },
    });
  }
}
