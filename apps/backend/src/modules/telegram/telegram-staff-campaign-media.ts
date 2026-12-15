import { BadRequestException, FileTypeValidator, ServiceUnavailableException } from "@nestjs/common";
import { CAMPAIGN_FILE_MAX, CAMPAIGN_FILE_TYPES, CAMPAIGN_VIDEO_MAX } from "./telegram-campaign.service";

type TelegramMedia = { file_id?: string; file_size?: number; mime_type?: string; file_name?: string };

export type StaffCampaignMessage = {
  chat?: { id?: number | string; type?: string };
  from?: { id?: number | string };
  message_id?: number;
  media_group_id?: string;
  text?: string;
  caption?: string;
  photo?: TelegramMedia[];
  video?: TelegramMedia;
  document?: TelegramMedia;
};

export type StaffCampaignCallback = {
  id?: string;
  data?: string;
  message?: Pick<StaffCampaignMessage, "chat" | "message_id">;
  from?: { id?: number | string };
};

export type StaffCampaignMedia = { id: string; name: string; type: string };

const uploadFormat = "Bitta matn, JPG, PNG, WebP, PDF yoki MP4 video yuboring.";

function maxBytes(type: string) {
  return type === "video/mp4" ? CAMPAIGN_VIDEO_MAX : CAMPAIGN_FILE_MAX;
}

export function staffCampaignContent(message: StaffCampaignMessage) {
  if (message.media_group_id) throw new BadRequestException("Albom o‘rniga bitta rasm yoki video yuboring.");
  const attachment = message.photo?.at(-1) ?? message.video ?? message.document;
  const body = ((attachment ? message.caption : message.text) ?? "").trim();
  if (!attachment) {
    if (!body) throw new BadRequestException(uploadFormat);
    if (body.length > 4096) throw new BadRequestException("Matn 4096 belgidan oshmasligi kerak.");
    return { body, media: null };
  }
  const type = message.photo?.length ? "image/jpeg"
    : message.video ? attachment.mime_type || "video/mp4" : attachment.mime_type ?? "";
  if (!CAMPAIGN_FILE_TYPES.test(type) || !attachment.file_id || !/^[\w-]{4,512}$/.test(attachment.file_id)) {
    throw new BadRequestException(uploadFormat);
  }
  if (typeof attachment.file_size === "number" && attachment.file_size > maxBytes(type)) {
    throw new BadRequestException("Rasm yoki PDF 5 MB, MP4 video 8 MB dan oshmasligi kerak.");
  }
  if (body.length > 1024) throw new BadRequestException("Fayl izohi 1024 belgidan oshmasligi kerak.");
  return {
    body,
    media: {
      id: attachment.file_id,
      name: attachment.file_name?.slice(0, 128) || "reklama",
      type,
    },
  };
}

export async function downloadStaffCampaignFile(
  staffToken: string,
  media: StaffCampaignMedia,
  request: typeof fetch = fetch,
) {
  const limit = maxBytes(media.type);
  const signal = AbortSignal.timeout(18_000);
  const loadError = "Telegram faylini yuklab bo‘lmadi. Qayta urinib ko‘ring.";
  let buffer: Buffer;
  try {
    const lookup = await request("https://api.telegram.org/bot" + staffToken + "/getFile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file_id: media.id }),
      signal,
      redirect: "error",
    });
    if (!lookup.ok) throw new Error(loadError);
    const info = await lookup.json() as { ok?: boolean; result?: { file_path?: string; file_size?: number } };
    const filePath = info.result?.file_path;
    if (!info.ok || !filePath || !/^[\w-]+\/[\w.-]+$/.test(filePath) ||
      filePath.endsWith("/.") || filePath.endsWith("/..") || (info.result?.file_size ?? 0) > limit) {
      throw new Error(loadError);
    }
    const response = await request("https://api.telegram.org/file/bot" + staffToken + "/" + filePath, {
      signal,
      redirect: "error",
    });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) throw new Error(loadError);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > limit) throw new Error(loadError);
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    buffer = Buffer.concat(chunks, size);
  } catch {
    throw new ServiceUnavailableException(loadError);
  }
  const valid = new FileTypeValidator({ fileType: new RegExp("^" + media.type + "$") });
  if (!await valid.isValid({ buffer, mimetype: media.type } as Express.Multer.File)) {
    throw new BadRequestException("Fayl mazmuni tanlangan turga mos kelmadi.");
  }
  return { buffer, mimetype: media.type, originalname: media.name } as Express.Multer.File;
}
