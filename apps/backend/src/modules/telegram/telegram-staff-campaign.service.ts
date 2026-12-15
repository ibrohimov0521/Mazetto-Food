import { HttpException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { hasPermission } from "../../common/auth/authorization";
import { PERMISSIONS } from "../../common/auth/permissions";
import { resolveRestaurantTenantId, resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { RedisService } from "../../redis/redis.service";
import { TenantMembershipAuthService } from "../auth/tenant-membership-auth.service";
import { TelegramCampaignService, type CampaignSelection } from "./telegram-campaign.service";
import { TelegramCampaignWorker } from "./telegram-campaign.worker";
import { TelegramCustomerScreenService } from "./telegram-customer-screen.service";
import {
  downloadStaffCampaignFile,
  staffCampaignContent,
  type StaffCampaignCallback,
  type StaffCampaignMedia,
  type StaffCampaignMessage,
} from "./telegram-staff-campaign-media";

type Draft = {
  token: string;
  requestId: string;
  step: "content" | "audience" | "pick" | "confirm" | "sending";
  body: string;
  media: StaffCampaignMedia | null;
  page: number;
  query: string;
  selected: string[];
  visible: string[];
  confirmation?: { selection: CampaignSelection; count: number; digest: string };
  sendingUntil?: number;
};
type Button = { text: string; callback_data: string };

const adminCampaignPrefix = "ad:";
const pageSize = 8;
const draftSeconds = 30 * 60;
const denied = "Reklama yuborish uchun admin panelda Telegram ID biriktirilgan va umumiy boshqaruv ruxsati bo‘lishi kerak.";

const replaceDraftScript = `
  local current = redis.call('GET', KEYS[1]) or ''
  if current ~= ARGV[1] then return 0 end
  if ARGV[2] == '' then
    redis.call('DEL', KEYS[1])
  else
    redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  end
  return 1
`;

export function isStaffCampaignCommand(text?: string) {
  return /^\/reklama(?:@[A-Za-z0-9_]+)?$/i.test(text?.trim() ?? "");
}

export function isStaffCampaignCallback(data?: string) {
  return data?.startsWith(adminCampaignPrefix) ?? false;
}

export function canSendStaffCampaign(user?: AuthenticatedUser) {
  return user?.isGlobalScope === true &&
    user.roles.some(role => role === "ADMIN" || role === "SUPER_ADMIN") &&
    hasPermission(user, PERMISSIONS.HOMEPAGE_MANAGE);
}

function privateChat(chat: StaffCampaignMessage["chat"], from: StaffCampaignMessage["from"]): string | null {
  const id = String(from?.id ?? "");
  return chat?.type === "private" && /^[1-9]\d{0,19}$/.test(id) && id === String(chat.id) ? id : null;
}

function token() {
  return randomBytes(10).toString("base64url");
}

@Injectable()
export class TelegramStaffCampaignService {
  private readonly botToken = process.env.TELEGRAM_STAFF_BOT_TOKEN;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly campaigns: TelegramCampaignService,
    private readonly worker: TelegramCampaignWorker,
    private readonly screen: TelegramCustomerScreenService,
    private readonly memberships: TenantMembershipAuthService,
  ) {}

  async resolveActor(userId?: string) {
    if (!userId) return undefined;
    const tenantId = await resolveSoleActiveTenantId(this.prisma);
    const actor = await this.memberships.resolve(userId, tenantId);
    return actor && canSendStaffCampaign(actor) ? actor : undefined;
  }

  async handleMessage(message: StaffCampaignMessage, actor?: AuthenticatedUser) {
    const command = isStaffCampaignCommand(message.text);
    const chatId = privateChat(message.chat, message.from);
    if (!chatId || !this.botToken) return command;
    if (!actor || !canSendStaffCampaign(actor)) {
      if (command) await this.render(chatId, denied);
      return command;
    }

    const key = await this.key(actor, chatId);
    const redis = this.redis.getClient();
    if (!redis) {
      if (command) await this.render(chatId, "Reklama qoralamasi vaqtincha ochilmadi.");
      return command;
    }
    const raw = await redis.get(key);
    if (command) {
      await this.begin(chatId, key, raw);
      return true;
    }
    if (!raw || message.text?.startsWith("/")) return false;

    const draft = JSON.parse(raw) as Draft;
    if (draft.step === "content") {
      try {
        const content = staffCampaignContent(message);
        const next = { ...draft, ...content, step: "audience" as const };
        if (await this.save(key, raw, next)) await this.showAudience(chatId, next);
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        await this.render(chatId, error.message);
      }
      return true;
    }

    if (draft.step === "pick" && message.text?.trim()) {
      draft.query = message.text.trim().slice(0, 96);
      draft.page = 1;
      await this.showPage(chatId, key, raw, draft, actor);
      return true;
    }
    if (draft.step !== "sending") {
      await this.render(chatId, "Qoralama tayyor. Qabul qiluvchilarni yuqoridagi tugmalardan tanlang.");
    }
    return true;
  }

  async handleCallback(callback: StaffCampaignCallback, actor?: AuthenticatedUser) {
    const chatId = privateChat(callback.message?.chat, callback.from);
    if (!chatId || !actor || !canSendStaffCampaign(actor) || !this.botToken) {
      await this.screen.answerCallbackWithToken(this.botToken, callback, denied, true);
      return;
    }
    const key = await this.key(actor, chatId);
    const data = callback.data ?? "";
    if (data === "ad:start") {
      await this.screen.answerCallbackWithToken(this.botToken, callback);
      await this.begin(chatId, key, await this.current(key), callback.message?.message_id);
      return;
    }

    const raw = await this.current(key);
    const draft = raw ? JSON.parse(raw) as Draft : null;
    const [, revision, action] = data.split(":");
    const messageId = callback.message?.message_id;
    if (!raw || !draft || revision !== draft.token) {
      await this.screen.answerCallbackWithToken(this.botToken, callback, "Bu oyna eskirgan. Joriy qoralamadan foydalaning.", true);
      return;
    }
    await this.screen.answerCallbackWithToken(this.botToken, callback);
    if (!action || draft.step === "sending") return;

    if (action === "cancel") {
      if (await this.save(key, raw, null)) await this.render(chatId, "Reklama qoralamasi bekor qilindi.", [], messageId);
      return;
    }
    if (action === "audience" && (draft.step === "pick" || draft.step === "confirm")) {
      draft.step = "audience";
      delete draft.confirmation;
      if (await this.save(key, raw, draft)) await this.showAudience(chatId, draft, messageId);
      return;
    }
    if (draft.step === "audience" && action === "all") {
      await this.showConfirmation(chatId, key, raw, draft, actor, { mode: "ALL" }, messageId);
      return;
    }
    if (draft.step === "audience" && action === "pick") {
      draft.step = "pick";
      await this.showPage(chatId, key, raw, draft, actor, messageId);
      return;
    }
    if (draft.step === "pick") {
      if (action === "selected" && draft.selected.length) {
        await this.showConfirmation(chatId, key, raw, draft, actor, { mode: "SELECTED", ids: draft.selected }, messageId);
        return;
      }
      if (action === "next") draft.page += 1;
      else if (action === "prev") draft.page = Math.max(1, draft.page - 1);
      else if (action === "clear") { draft.query = ""; draft.page = 1; }
      else if (/^u[0-7]$/.test(action)) {
        const id = draft.visible[Number(action.slice(1))];
        if (!id) return;
        draft.selected = draft.selected.includes(id)
          ? draft.selected.filter(item => item !== id) : [...draft.selected, id];
      } else return;
      await this.showPage(chatId, key, raw, draft, actor, messageId);
      return;
    }
    if (action === "send" && draft.step === "confirm" && draft.confirmation) {
      await this.queueCampaign(chatId, key, raw, draft, actor, messageId);
    }
  }

  private async key(actor: AuthenticatedUser, chatId: string) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, actor);
    return "mazetto:staff-campaign:" + tenantId + ":" + actor.id + ":" + chatId;
  }

  private current(key: string) {
    const redis = this.redis.getClient();
    if (!redis) throw new ServiceUnavailableException("Reklama qoralamasi vaqtincha ochilmadi.");
    return redis.get(key);
  }

  private async save(key: string, previous: string | null, next: Draft | null) {
    const redis = this.redis.getClient();
    if (!redis) throw new ServiceUnavailableException("Reklama qoralamasi vaqtincha ochilmadi.");
    if (next) next.token = token();
    return await redis.eval(replaceDraftScript, 1, key, previous ?? "", next ? JSON.stringify(next) : "", draftSeconds) === 1;
  }

  private async begin(chatId: string, key: string, raw: string | null, messageId?: number) {
    const previous = raw ? JSON.parse(raw) as Draft : null;
    if (previous?.step === "sending" && (previous.sendingUntil ?? 0) > Date.now()) {
      await this.render(chatId, "Reklama navbatga joylanmoqda.");
      return;
    }
    const draft: Draft = {
      token: "", requestId: randomUUID(), step: "content", body: "", media: null,
      page: 1, query: "", selected: [], visible: [],
    };
    if (!await this.save(key, raw, draft)) return;
    await this.render(chatId, "Reklama uchun bitta matn, rasm yoki MP4 video yuboring. Video 8 MB gacha.", [
      [this.button(draft, "Bekor qilish", "cancel")],
    ], messageId);
  }

  private showAudience(chatId: string, draft: Draft, messageId?: number) {
    const summary = [draft.body.slice(0, 500), draft.media?.name].filter(Boolean).join("\n");
    return this.render(chatId, summary + "\n\nKimlarga yuborilsin?", [
      [this.button(draft, "Barchaga", "all")],
      [this.button(draft, "Qabul qiluvchilarni tanlash", "pick")],
      [this.button(draft, "Bekor qilish", "cancel")],
    ], messageId);
  }

  private async showPage(chatId: string, key: string, raw: string, draft: Draft, actor: AuthenticatedUser, messageId?: number) {
    const audience = await this.campaigns.list(actor, { q: draft.query, page: draft.page, scope: "eligible" }, pageSize);
    draft.visible = audience.rows.map(row => row.id);
    if (!await this.save(key, raw, draft)) return;
    const rows = audience.rows.map((row, index) => {
      const name = (row.name || (row.username ? "@" + row.username : "Foydalanuvchi " + row.id.slice(-8))).replace(/[\r\n]/g, " ").slice(0, 46);
      return [this.button(draft, (draft.selected.includes(row.id) ? "✓ " : "+ ") + name, "u" + index)];
    });
    const navigation = [];
    if (draft.page > 1) navigation.push(this.button(draft, "‹ Oldingi", "prev"));
    if (draft.page * pageSize < audience.total) navigation.push(this.button(draft, "Keyingi ›", "next"));
    if (navigation.length) rows.push(navigation);
    if (draft.query) rows.push([this.button(draft, "Qidiruvni tozalash", "clear")]);
    if (draft.selected.length) rows.push([this.button(draft, "Tanlanganlar (" + draft.selected.length + ")", "selected")]);
    rows.push([this.button(draft, "Ortga", "audience"), this.button(draft, "Bekor qilish", "cancel")]);
    const text = (draft.query ? "Qidiruv: " + draft.query + "\n" : "") +
      audience.total + " ta topildi · " + draft.selected.length + " ta tanlangan\n" +
      (audience.rows.length ? "Tanlash uchun ismni bosing. Qidirish uchun shu chatga ism yoki username yozing."
        : "Mos qabul qiluvchi topilmadi. Qidiruvni o‘zgartiring.");
    await this.render(chatId, text, rows, messageId);
  }

  private async showConfirmation(chatId: string, key: string, raw: string, draft: Draft, actor: AuthenticatedUser, selection: CampaignSelection, messageId?: number) {
    try {
      const preview = await this.campaigns.preview(actor, selection);
      draft.step = "confirm";
      draft.confirmation = { ...preview, selection };
      if (!await this.save(key, raw, draft)) return;
      const excerpt = [draft.body.slice(0, 500), draft.media?.name].filter(Boolean).join("\n");
      await this.render(chatId, excerpt + "\n\n" + preview.count + " ta qabul qiluvchiga yuborilsinmi?", [
        [this.button(draft, "Tasdiqlash va yuborish (" + preview.count + ")", "send")],
        [this.button(draft, "Ortga", "audience"), this.button(draft, "Bekor qilish", "cancel")],
      ], messageId);
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      await this.render(chatId, error.message);
    }
  }

  private async queueCampaign(chatId: string, key: string, raw: string, draft: Draft, actor: AuthenticatedUser, messageId?: number) {
    const confirmation = draft.confirmation;
    if (!confirmation || !this.botToken) return;
    draft.step = "sending";
    draft.sendingUntil = Date.now() + 45_000;
    if (!await this.save(key, raw, draft)) return;
    const sending = JSON.stringify(draft);
    try {
      const file = draft.media ? await downloadStaffCampaignFile(this.botToken, draft.media) : undefined;
      await this.campaigns.create(actor, {
        requestId: draft.requestId,
        digest: confirmation.digest,
        selection: JSON.stringify(confirmation.selection),
        body: draft.body,
      }, file);
    } catch (error) {
      draft.step = "audience";
      delete draft.confirmation;
      delete draft.sendingUntil;
      if (await this.save(key, sending, draft)) {
        await this.render(chatId, error instanceof HttpException ? error.message : "Reklama navbatiga yozib bo‘lmadi.");
        await this.showAudience(chatId, draft, messageId);
      }
      return;
    }
    void this.worker.tick();
    await this.save(key, sending, null).catch(() => undefined);
    await this.render(chatId, confirmation.count + " ta qabul qiluvchi uchun reklama navbatga qo‘yildi.", [
      [{ text: "Yangi reklama", callback_data: "ad:start" }],
    ], messageId);
  }

  private button(draft: Draft, text: string, action: string): Button {
    return { text, callback_data: adminCampaignPrefix + draft.token + ":" + action };
  }

  private render(chatId: string, text: string, rows: Button[][] = [], messageId?: number) {
    const target = messageId === undefined ? { chatId } : { chatId, messageId };
    return this.screen.renderWithToken(this.botToken, target, { text, reply_markup: { inline_keyboard: rows } });
  }
}
