import { Body, Controller, ForbiddenException, Logger, Param, Post, UnauthorizedException } from "@nestjs/common";
import { resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import { PrismaService } from "../../prisma/prisma.service";
import { Public } from "../../common/decorators/public.decorator";
import { RequiresTenantFeature } from "../../common/decorators/tenant-feature.decorator";
import { TelegramCustomerAuthService } from "./telegram-customer-auth.service";
import { TelegramOrderNotificationService } from "./telegram-order-notification.service";
import { TelegramMiniAppService } from "./telegram-mini-app.service";
import { TelegramStaffService } from "./telegram-staff.service";

type TelegramDiagnosticMessage = {
  chat?: {
    id?: number | string;
    title?: string;
    type?: string;
  };
  from?: {
    id?: number | string;
  };
  text?: string;
};
type TelegramDiagnosticUpdate = {
  message?: TelegramDiagnosticMessage;
};

@RequiresTenantFeature("TELEGRAM_ORDERS")
@Controller("telegram")
export class TelegramController {
  private readonly logger = new Logger(TelegramController.name);
  constructor(
    private readonly telegramCustomerAuthService: TelegramCustomerAuthService,
    private readonly telegramOrderNotificationService: TelegramOrderNotificationService,
    private readonly prisma: PrismaService,
    private readonly telegramStaffService?: TelegramStaffService,
    private readonly miniApp?: TelegramMiniAppService,
  ) {}

  @Public()
  @Post("webhook/:secret")
  async handleWebhook(@Param("secret") secret: string, @Body() update: unknown) {
    this.assertWebhookSecret(secret, process.env.TELEGRAM_WEBHOOK_SECRET);

    // Diagnostic commands belong to the customer bot when sent to its webhook;
    // handle them before customer auth/ordering so a partial test double or a
    // normal customer update can never turn /staffid into a generic error.
    if (await this.handleStaffChatIdDiagnostic(update, process.env.TELEGRAM_BOT_TOKEN, {
      includeMyId: false,
    })) {
      return { ok: true, handled: true };
    }

    const tenantId = await this.activeTenantId();
    if (!tenantId) {
      return { ok: true, handled: false };
    }

    try {
      if (await this.miniApp?.handleUpdate(update, tenantId)) {
        return { ok: true, handled: true };
      }
    } catch {
      this.logger.warn("Could not send interactive Telegram menu response.");
    }

    const customerResult =
      await this.telegramCustomerAuthService.handleWebhookUpdate(update);

    if (customerResult.handled) {
      try {
        await this.miniApp?.offerAfterStart(update, tenantId);
      } catch {
        this.logger.warn("Could not send Telegram welcome menu.");
      }
      return customerResult;
    }

    return this.telegramOrderNotificationService.handleWebhook(secret, update);
  }

  @Public()
  @Post("staff-webhook/:secret")
  async handleStaffWebhook(@Param("secret") secret: string, @Body() update: unknown) {
    this.assertWebhookSecret(secret, process.env.TELEGRAM_STAFF_WEBHOOK_SECRET);
    if (await this.handleStaffChatIdDiagnostic(update, process.env.TELEGRAM_STAFF_BOT_TOKEN, {
      includeMyId: true,
    })) {
      return { ok: true, handled: true };
    }
    if (!(await this.activeTenantId())) {
      return { ok: true, handled: false };
    }
    return (
      (await this.telegramStaffService?.handleWebhookUpdate(update)) ??
      { ok: true, handled: false }
    );
  }

  private assertWebhookSecret(secret: string, expectedSecret: string | undefined): void {

    if (!expectedSecret || secret !== expectedSecret) {
      throw new UnauthorizedException("Invalid Telegram webhook secret");
    }
  }

  private async activeTenantId(): Promise<string | null> {
    try {
      return await resolveSoleActiveTenantId(this.prisma);
    } catch (error) {
      if (error instanceof ForbiddenException) return null;
      throw error;
    }
  }

  private async handleStaffChatIdDiagnostic(
    update: unknown,
    token = process.env.TELEGRAM_BOT_TOKEN,
    options: { includeMyId: boolean } = { includeMyId: true },
  ): Promise<boolean> {
    const message = this.toTelegramDiagnosticUpdate(update).message;

    if (!message?.chat?.id || !this.isDiagnosticCommand(message.text, options)) {
      return false;
    }

    if (this.isMyIdCommand(message.text)) {
      const telegramUserId = message.from?.id;
      await this.telegramRequest("sendMessage", {
        chat_id: message.chat.id,
        text:
          telegramUserId === undefined || telegramUserId === null
            ? "Telegram foydalanuvchi ID topilmadi. Botga shaxsiy chatdan /myid yuboring."
            : `Sizning Telegram ID: ${telegramUserId}\n\nBu raqamni Admin boshqaruv → Xodimlar → Telegram foydalanuvchi ID maydoniga kiriting.`,
      }, token);
      return true;
    }

    await this.telegramRequest("sendMessage", {
      chat_id: message.chat.id,
      text: [
        "MAZETTO Staff",
        `Chat ID: ${message.chat.id}`,
        `Chat type: ${message.chat.type ?? "unknown"}`,
        ...(message.chat.title ? [`Title: ${message.chat.title}`] : []),
      ].join("\n"),
    }, token);

    return true;
  }

  private isStaffIdCommand(text: string | undefined): boolean {
    return /^\/staffid(?:@[A-Za-z0-9_]+)?$/.test(text?.trim() ?? "");
  }

  private isDiagnosticCommand(
    text: string | undefined,
    options: { includeMyId: boolean },
  ): boolean {
    return this.isStaffIdCommand(text) || (options.includeMyId && this.isMyIdCommand(text));
  }

  private isMyIdCommand(text: string | undefined): boolean {
    return /^\/myid(?:@[A-Za-z0-9_]+)?$/.test(text?.trim() ?? "");
  }

  private toTelegramDiagnosticUpdate(update: unknown): TelegramDiagnosticUpdate {
    return update && typeof update === "object" ? (update as TelegramDiagnosticUpdate) : {};
  }

  private async telegramRequest(method: string, payload: unknown, requestToken = process.env.TELEGRAM_BOT_TOKEN): Promise<void> {
    const token = requestToken;
    if (!token) {
      return;
    }

    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(`Telegram ${method} failed with ${response.status}`);
    }
  }
}
