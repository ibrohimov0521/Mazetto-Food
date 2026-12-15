import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import { SettingsService } from "../settings/settings.service";
import { normalizeCustomerPhone } from "../customers/customer-phone";
import { TelegramCustomerOrderingService } from "./telegram-customer-ordering.service";
import { customerCallbackPrefix } from "./telegram-customer-presentation";
import { telegramChatOrderLabel, telegramMenuUrl } from "./telegram-menu-config";

type TelegramSender = {
  id?: number | string;
  first_name?: string;
  username?: string;
};

type TelegramMessage = {
  message_id?: number;
  chat?: { id?: number | string; type?: string };
  from?: TelegramSender & { last_name?: string };
  text?: string;
  contact?: {
    phone_number?: string;
    user_id?: number | string;
    first_name?: string;
    last_name?: string;
  };
  location?: {
    latitude?: number;
    longitude?: number;
    horizontal_accuracy?: number;
  };
};
type TelegramCallbackQuery = {
  id?: string;
  data?: string;
  message?: {
    chat?: { id?: number | string; type?: string };
    message_id?: number;
  };
  from?: TelegramSender;
};
type TelegramChatMemberUpdate = {
  chat?: { id?: number | string; type?: string };
  from?: { id?: number | string };
  new_chat_member?: { status?: string };
};

type TelegramUpdate = {
  callback_query?: TelegramCallbackQuery;
  message?: TelegramMessage;
  my_chat_member?: TelegramChatMemberUpdate;
};
type TelegramApiResponse = {
  ok?: boolean;
  description?: string;
};

type VerificationDelivery =
  | {
      channel: "TELEGRAM";
      status: "SENT";
      message: string;
      botUrl?: string;
    }
  | {
      channel: "TELEGRAM";
      status: "TELEGRAM_LINK_REQUIRED";
      message: string;
      botUrl?: string;
    }
  | {
      channel: "TELEGRAM";
      status: "PENDING_INTEGRATION";
      message: string;
      botUrl?: string;
    };

/*
 * Tasdiqlash kodi cheklovlari SOZLAMA REESTRIDA (7-bosqich Q1).
 *
 * Ilgari bu uch qiymat shu faylda VA `customers.service.ts` da takrorlangan
 * edi. Endi ikkala yo'l ham bitta manbadan o'qiydi.
 */

@Injectable()
export class TelegramCustomerAuthService {
  private readonly logger = new Logger(TelegramCustomerAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramCustomerOrderingService: TelegramCustomerOrderingService,
    private readonly settingsService: SettingsService,
  ) {}

  async deliverVerificationCode(params: {
    tenantId: string;
    phone: string;
    code: string;
  }): Promise<VerificationDelivery> {
    if (!this.hasBotToken()) {
      return this.withBotUrl({
        channel: "TELEGRAM",
        status: "PENDING_INTEGRATION",
        message:
          "Telegram tasdiqlash hozircha sozlanmagan. Bot token production muhitida kiritilishi kerak.",
      });
    }

    const customer = await this.prisma.customer.findUnique({
      where: {
        tenantId_phone: { tenantId: params.tenantId, phone: params.phone },
      },
      select: { telegramChatId: true },
    });

    if (!customer?.telegramChatId) {
      return this.withBotUrl({
        channel: "TELEGRAM",
        status: "TELEGRAM_LINK_REQUIRED",
        message:
          "Telefon raqam Telegram bilan bog'lanmagan. MAZETTO botga o'tib /start bosing va telefon raqamingizni yuboring.",
      });
    }

    await this.sendVerificationCode(customer.telegramChatId, params.code);

    return this.withBotUrl({
      channel: "TELEGRAM",
      status: "SENT",
      message: "Tasdiqlash kodi Telegram orqali yuborildi.",
    });
  }

  async handleWebhookUpdate(update: unknown) {
    const tenantId = await resolveSoleActiveTenantId(this.prisma);
    const telegramUpdate = this.toTelegramUpdate(update);

    if (telegramUpdate.my_chat_member) {
      await this.recordBotMembership(tenantId, telegramUpdate.my_chat_member);
      return { ok: true, handled: true };
    }

    const callback = telegramUpdate.callback_query;
    const message = telegramUpdate.message;
    await this.recordBotInteraction(tenantId, message, callback);

    if (!message) {
      if (!callback?.data?.startsWith(`${customerCallbackPrefix}:`)) {
        return { ok: true, handled: false };
      }
    }

    try {
      if (callback?.data?.startsWith(`${customerCallbackPrefix}:`)) {
        const chat = callback.message?.chat;
        if (!chat || !callback.from || !this.isOwnPrivateChat(chat, callback.from.id)) {
          if (callback.id) await this.telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
          return { ok: true, handled: true };
        }
        // Historical bot messages remain clickable; only read-only actions may
        // reach the old router. In particular, confirm and order:repeat never place or edit a cart.
        const action = callback.data.slice(customerCallbackPrefix.length + 1);
        if (/^(?:orders|branches|profile|order:detail:[A-Za-z0-9_-]+)$/.test(action)) {
          await this.telegramCustomerOrderingService.handleCustomerCallback(callback);
        } else {
          if (callback.id) await this.telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
          await this.sendStartOrMainMenu({ chat, from: callback.from }, tenantId);
        }
        return { ok: true, handled: true };
      }

      if (!message || !this.isOwnPrivateChat(message.chat, message.from?.id)) {
        return { ok: true, handled: false };
      }

      if (message.contact) {
        await this.handleContactMessage(message, tenantId);
        return { ok: true, handled: true };
      }

      const text = message.text?.trim() ?? "";
      const command = text.startsWith("/") ? text.split(/\s+/, 1)[0]?.toLowerCase().replace(/@[A-Za-z0-9_]+$/, "") : undefined;
      if (command === "/reklama_on" || command === "/reklama_off") {
        const telegramId = String(message.from?.id);
        const sequence = message.message_id;
        if (typeof sequence !== "number" || !Number.isInteger(sequence) || sequence < 1 || sequence > 2147483647) {
          throw new BadRequestException("Buyruqni qayta yuboring.");
        }
        const optIn = command === "/reklama_on";
        const changed = await this.prisma.$executeRaw`UPDATE "telegram_bot_users"
          SET "marketingOptIn" = ${optIn}, "marketingPreferenceMessageId" = ${sequence}
          WHERE "tenantId" = ${tenantId} AND "telegramUserId" = ${telegramId}
            AND "chatId" = ${telegramId} AND "marketingPreferenceMessageId" < ${sequence}`;
        if (changed) await this.telegramRequest("sendMessage", {
          chat_id: telegramId,
          text: optIn
            ? "Mazetto aksiyalariga obuna bo‘ldingiz. To‘xtatish: /reklama_off"
            : "Reklama xabarlari o‘chirildi. Buyurtma holati xabarlari davom etadi.",
        });
        return { ok: true, handled: true };
      }
      const oldKeyboard =
        ["🍽 Menyu", telegramChatOrderLabel, "💬 Chatda buyurtma", "🏠 Bosh menyu"].includes(text) ||
        /^🛒 Savat(?: \(\d+\))?$/.test(text);
      if (
        oldKeyboard || message.location || text === "Menyuni ochish" ||
        ["/start", "/miniapp", "/menu", "/buy", "/cart", "/checkout", "/cancel"].includes(command ?? "")
      ) {
        await this.sendStartOrMainMenu(message, tenantId, oldKeyboard || Boolean(message.location));
        return { ok: true, handled: true };
      }
      const readOnly = new Map([
        ["📦 Buyurtmalarim", "/orders"],
        ["📍 Filial", "/branches"],
        ["👤 Profil", "/profile"],
      ]);
      const safeCommand = readOnly.get(text) ?? command;
      if (safeCommand && ["/orders", "/branches", "/profile", "/help", "/support", "/terms"].includes(safeCommand)) {
        await this.telegramCustomerOrderingService.handleCustomerCommand(message, safeCommand);
        return { ok: true, handled: true };
      }

    } catch (error) {
      if (error instanceof BadRequestException) {
        this.logger.warn(error.message);
      } else {
        this.logger.error(
          "Telegram customer auth handling failed",
          error instanceof Error ? error.stack : String(error),
        );
      }
      const chatId = message?.chat?.id ?? callback?.message?.chat?.id;

      if (callback?.id) {
        await this.answerCustomerCallbackError(callback.id, error);
      } else if (message?.contact) {
        await this.sendCustomerAuthError(chatId);
      } else {
        await this.sendCustomerInteractionError(chatId, error);
      }
      return { ok: true, handled: true };
    }

    return { ok: true, handled: false };
  }

  private async recordBotInteraction(
    tenantId: string,
    message: TelegramMessage | undefined,
    callback: TelegramCallbackQuery | undefined,
  ): Promise<void> {
    const chat = message?.chat ?? callback?.message?.chat;
    const sender = message?.from ?? callback?.from;
    const userId = sender?.id;
    if (chat?.type !== "private" || !chat.id || !userId || String(chat.id) !== String(userId)) return;

    const username = typeof sender?.username === "string" && /^[A-Za-z0-9_]{1,64}$/.test(sender.username)
      ? sender.username : null;
    const displayName = typeof sender?.first_name === "string"
      ? sender.first_name.trim().slice(0, 80) || null : null;
    await this.upsertBotUser(
      tenantId, String(userId), String(chat.id), false, { displayName, username },
    );
  }

  private async recordBotMembership(
    tenantId: string,
    update: TelegramChatMemberUpdate,
  ): Promise<void> {
    const chat = update.chat;
    const userId = update.from?.id;
    if (chat?.type !== "private" || !chat.id || !userId) return;

    const status = update.new_chat_member?.status;
    const isBlocked = status === "kicked" || status === "left";
    await this.upsertBotUser(
      tenantId,
      String(userId),
      String(chat.id),
      isBlocked,
    );
  }

  private async upsertBotUser(
    tenantId: string,
    telegramUserId: string,
    chatId: string,
    isBlocked: boolean,
    profile?: { displayName: string | null; username: string | null },
  ): Promise<void> {
    const now = new Date();
    try {
      await this.prisma.telegramBotUser.upsert({
        where: {
          tenantId_telegramUserId: { tenantId, telegramUserId },
        },
        create: {
          tenantId,
          telegramUserId,
          chatId,
          firstSeenAt: now,
          lastSeenAt: now,
          isBlocked,
          ...profile,
        },
        update: { chatId, lastSeenAt: now, isBlocked, ...profile },
      });
    } catch {
      // Statistics must not interrupt customer ordering if telemetry is unavailable.
      this.logger.warn("Telegram bot user activity could not be recorded.");
    }
  }

  private async handleContactMessage(
    message: TelegramMessage,
    tenantId: string,
  ): Promise<void> {
    const ttlMinutes = await this.settingsService.getInt(
      "customer_code_ttl_minutes",
      tenantId,
    );
    const chatId = this.requiredTelegramId(message.chat?.id, "chat id");
    const fromId = this.requiredTelegramId(message.from?.id, "user id");
    const contactUserId = message.contact?.user_id
      ? String(message.contact.user_id)
      : fromId;

    if (contactUserId !== fromId) {
      await this.telegramRequest("sendMessage", {
        chat_id: chatId,
        text: "Iltimos, faqat o'zingizning telefon raqamingizni yuboring.",
      });
      return;
    }

    const phone = normalizeCustomerPhone(message.contact?.phone_number ?? "");
    const displayName = this.displayName(message);
    const now = new Date();

    const { challenge } = await this.prisma.$transaction(async (tx) => {
      await this.assertCanCreateChallenge(tx, tenantId, phone);
      const linkedToOtherPhone = await tx.customer.findFirst({
        where: { tenantId, telegramUserId: fromId, phone: { not: phone } },
        select: { phone: true },
      });

      if (linkedToOtherPhone) {
        throw new BadRequestException(
          "Bu Telegram account boshqa telefon raqamga bog'langan.",
        );
      }

      const customer = await tx.customer.upsert({
        where: { tenantId_phone: { tenantId, phone } },
        update: {
          name: displayName,
          telegramUserId: fromId,
          telegramChatId: chatId,
          telegramLinkedAt: now,
        },
        create: {
          tenantId,
          name: displayName,
          phone,
          telegramUserId: fromId,
          telegramChatId: chatId,
          telegramLinkedAt: now,
        },
        select: { id: true, phone: true },
      });

      await this.expireActiveChallenges(tx, tenantId, customer.phone);
      const code = this.generateVerificationCode();
      const challenge = await tx.customerVerificationChallenge.create({
        data: {
          tenantId,
          customerId: customer.id,
          phone: customer.phone,
          codeHash: await bcrypt.hash(code, 12),
          expiresAt: new Date(Date.now() + ttlMinutes * 60 * 1000),
        },
        select: { id: true },
      });

      return { customer, challenge: { ...challenge, code } };
    });

    // Phone linking is committed at this point. The Mini App does not need
    // the web-login code, so a notification hiccup must not hide its entry.
    try {
      await this.sendVerificationCode(chatId, challenge.code);
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
    }
    await this.sendMiniAppEntry(chatId);
  }

  private isOwnPrivateChat(chat: TelegramMessage["chat"], userId: number | string | undefined) {
    return chat?.type === "private" && userId !== undefined && String(chat.id) === String(userId);
  }

  private async sendStartOrMainMenu(message: TelegramMessage, tenantId: string, clearKeyboard = false) {
    const chatId = message.chat?.id;
    if (!chatId || !this.hasBotToken()) return;
    const fromId = message.from?.id ? String(message.from.id) : undefined;
    const linkedCustomer = fromId
      ? await this.prisma.customer.findUnique({
          where: { tenantId_telegramUserId: { tenantId, telegramUserId: fromId } },
          select: { id: true },
        })
      : null;

    if (linkedCustomer) {
      // Telegram cannot combine ReplyKeyboardRemove and an inline Web App button.
      // Retire the persistent legacy keyboard only when the customer comes from it.
      if (clearKeyboard) {
        await this.telegramRequest("sendMessage", {
          chat_id: String(chatId),
          text: "Chatda buyurtma berish olib tashlandi.",
          reply_markup: { remove_keyboard: true },
        }).catch(() => undefined);
      }
      await this.sendMiniAppEntry(String(chatId));
      return;
    }
    await this.telegramRequest("sendMessage", {
      chat_id: String(chatId),
      text: "MAZETTO FOOD profilini ulash uchun telefon raqamingizni yuboring.\n\nAksiya xabarlarini istamasangiz, /reklama_off yuboring.",
      reply_markup: {
        keyboard: [[{ text: "📱 Telefon raqamni yuborish", request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
  }

  private async sendMiniAppEntry(chatId: string) {
    const url = telegramMenuUrl();
    await this.telegramRequest("sendMessage", {
      chat_id: chatId,
      text: url
        ? "Buyurtma berish uchun menyuni oching. Buyurtma holati shu chatga yuboriladi.\n\nAksiya xabarlarini istamasangiz, /reklama_off yuboring."
        : "Menyu hozircha ochilmayapti. Birozdan keyin /menu orqali qayta urinib ko‘ring.\n\nAksiya xabarlarini istamasangiz, /reklama_off yuboring.",
      reply_markup: url
        ? { inline_keyboard: [[{ text: "Menyuni ochish", web_app: { url } }]] }
        : { remove_keyboard: true },
    });
  }

  private async sendVerificationCode(
    chatId: string,
    code: string,
  ): Promise<void> {
    try {
      await this.telegramRequest(
        "sendMessage",
        {
          chat_id: chatId,
          text: [
            "MAZETTO FOOD tasdiqlash kodi:",
            "",
            `<b>${this.escapeHtml(code)}</b>`,
            "",
            "Kod 10 daqiqa amal qiladi. Uni web sahifadagi tasdiqlash oynasiga kiriting.",
          ].join("\n"),
          parse_mode: "HTML",
          reply_markup: { remove_keyboard: true },
        },
        { maxAttempts: 2, timeoutMs: 5_000 },
      );
    } catch (error) {
      this.logger.warn(
        `Customer verification code delivery failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      throw new ServiceUnavailableException(
        "Telegram orqali tasdiqlash kodi hozir yuborilmadi. Bir ozdan keyin qayta urinib ko'ring.",
      );
    }
  }

  private async sendCustomerAuthError(
    chatId: number | string | undefined,
  ): Promise<void> {
    if (!chatId || !this.hasBotToken()) {
      return;
    }

    await this.telegramRequest("sendMessage", {
      chat_id: String(chatId),
      text: "Telefon raqamni bog'lashda xatolik bo'ldi. Iltimos, /start bosib qayta urinib ko'ring.",
    }).catch(() => undefined);
  }

  private async sendCustomerInteractionError(
    chatId: number | string | undefined,
    error: unknown,
  ): Promise<void> {
    if (!chatId || !this.hasBotToken()) {
      return;
    }

    await this.telegramRequest("sendMessage", {
      chat_id: String(chatId),
      text: this.customerInteractionErrorMessage(error),
    }).catch(() => undefined);
  }

  private customerInteractionErrorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);

    if (message.includes("Branch is not accepting orders now")) {
      return "Filial hozir buyurtma qabul qilmayapti. Iltimos, ish vaqtida qayta urinib ko'ring.";
    }

    if (message.includes("Delivery is not available for this branch")) {
      return "Bu filialda yetkazib berish hozircha mavjud emas. Iltimos, olib ketishni tanlang.";
    }

    if (message.includes("Pickup is not available for this branch")) {
      return "Bu filialda olib ketish hozircha mavjud emas. Iltimos, yetkazib berishni tanlang.";
    }

    if (message.includes("Branch not found")) {
      return "Tanlangan filial topilmadi. Iltimos, filialni qayta tanlang.";
    }

    return "Amalni bajarishda xatolik bo'ldi. Iltimos, bosh menyudan qayta urinib ko'ring.";
  }

  private async telegramRequest(
    method: string,
    payload: unknown,
    options: { maxAttempts?: number; timeoutMs?: number } = {},
  ): Promise<void> {
    const token = process.env.TELEGRAM_BOT_TOKEN;

    if (!token) {
      return;
    }

    const maxAttempts = options.maxAttempts ?? 1;
    const timeoutMs = options.timeoutMs ?? 8_000;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await fetch(
          `https://api.telegram.org/bot${token}/${method}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
          },
        );

        if (!response.ok) {
          const body = await response.text();
          throw new Error(
            `Telegram ${method} failed with ${response.status}: ${body}`,
          );
        }

        const result = (await response.json().catch(() => null)) as TelegramApiResponse | null;
        if (result?.ok !== true) {
          throw new Error(
            `Telegram ${method} rejected the request: ${result?.description ?? "invalid API response"}`,
          );
        }

        return;
      } catch (error) {
        if (attempt >= maxAttempts || !this.isTransientNetworkError(error)) {
          throw error;
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  private isTransientNetworkError(error: unknown): boolean {
    if (
      error instanceof TypeError ||
      (error instanceof Error &&
        ["AbortError", "TimeoutError"].includes(error.name))
    ) {
      return true;
    }

    const cause = error instanceof Error
      ? (error as Error & { cause?: unknown }).cause
      : null;
    if (!cause || typeof cause !== "object" || !("code" in cause)) {
      return false;
    }

    return [
      "EAI_AGAIN",
      "ECONNRESET",
      "ETIMEDOUT",
      "ENETUNREACH",
      "EHOSTUNREACH",
    ].includes(String(cause.code));
  }

  private async answerCustomerCallbackError(
    callbackQueryId: string,
    error: unknown,
  ): Promise<void> {
    await this.telegramRequest("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      text: this.customerInteractionErrorMessage(error),
      show_alert: false,
    }).catch(() => undefined);
  }

  private async assertCanCreateChallenge(
    tx: Prisma.TransactionClient,
    tenantId: string,
    phone: string,
  ): Promise<void> {
    const [windowSeconds, requestLimit] = await Promise.all([
      this.settingsService.getInt("customer_code_request_window_seconds", tenantId),
      this.settingsService.getInt("customer_code_request_limit", tenantId),
    ]);
    const recentRequests = await tx.customerVerificationChallenge.count({
      where: {
        tenantId,
        phone,
        createdAt: {
          gte: new Date(Date.now() - windowSeconds * 1000),
        },
      },
    });

    if (recentRequests >= requestLimit) {
      throw new BadRequestException(
        "Too many verification code requests. Please wait before trying again.",
      );
    }
  }

  private async expireActiveChallenges(
    tx: Prisma.TransactionClient,
    tenantId: string,
    phone: string,
  ): Promise<void> {
    const now = new Date();

    await tx.customerVerificationChallenge.updateMany({
      where: {
        tenantId,
        phone,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
  }

  private displayName(message: TelegramMessage): string {
    const parts = [
      message.contact?.first_name ?? message.from?.first_name,
      message.contact?.last_name ?? message.from?.last_name,
    ]
      .filter(Boolean)
      .map((part) => String(part).trim())
      .filter(Boolean);

    return (
      parts.join(" ") ||
      normalizeCustomerPhone(message.contact?.phone_number ?? "")
    );
  }

  private requiredTelegramId(
    value: number | string | undefined,
    label: string,
  ): string {
    if (value === undefined || value === null || String(value).trim() === "") {
      throw new BadRequestException(`Telegram ${label} is missing`);
    }

    return String(value);
  }

  private toTelegramUpdate(update: unknown): TelegramUpdate {
    return update && typeof update === "object"
      ? (update as TelegramUpdate)
      : {};
  }

  private generateVerificationCode(): string {
    return randomInt(100000, 1000000).toString();
  }

  private hasBotToken(): boolean {
    return Boolean(process.env.TELEGRAM_BOT_TOKEN);
  }

  private customerBotUrl(): string | undefined {
    return (
      process.env.TELEGRAM_CUSTOMER_BOT_URL || process.env.TELEGRAM_BOT_URL
    );
  }

  private withBotUrl(delivery: VerificationDelivery): VerificationDelivery {
    const botUrl = this.customerBotUrl();

    return botUrl ? { ...delivery, botUrl } : delivery;
  }

  private escapeHtml(value: string): string {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }
}
