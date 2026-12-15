import { Body, Controller, FileTypeValidator, Get, Header, MaxFileSizeValidator, ParseFilePipe, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { CAMPAIGN_VIDEO_MAX, CAMPAIGN_FILE_TYPES, TelegramCampaignService } from "./telegram-campaign.service";

import { TelegramCampaignWorker } from "./telegram-campaign.worker";

class CampaignFileTypeValidator extends FileTypeValidator {
  override async isValid(file?: Express.Multer.File) {
    if (!file || !CAMPAIGN_FILE_TYPES.test(file.mimetype)) return false;
    // The detected type must match the type used to choose the Telegram method.
    const exactType = new RegExp("^" + file.mimetype + "$");
    return new FileTypeValidator({ fileType: exactType }).isValid(file);
  }

  override buildErrorMessage() {
    return "PDF, JPG, PNG, WebP yoki MP4 formatidagi faylni tanlang.";
  }
}

@Controller("homepage/telegram-campaigns")
@Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
export class TelegramCampaignController {
  constructor(
    private readonly campaigns: TelegramCampaignService,
    private readonly worker: TelegramCampaignWorker,
  ) {}

  @Get("audience")
  @Header("Cache-Control", "private, no-store")
  audience(@CurrentUser() actor: AuthenticatedUser, @Query() query: unknown) {
    return this.campaigns.list(actor, query);
  }

  @Post("preview")
  preview(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.campaigns.preview(actor, body);
  }

  @Get()
  history(@CurrentUser() actor: AuthenticatedUser) {
    return this.campaigns.history(actor);
  }

  @Get("queue")
  queue(@CurrentUser() actor: AuthenticatedUser) {
    return this.campaigns.queueStatus(actor);
  }

  @Patch("queue")
  async setQueue(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    const status = await this.campaigns.setQueuePaused(actor, body);
    if (status.changed && !status.paused) void this.worker.tick();
    return status;
  }

  @Post(":campaignId/cancel")
  cancel(@CurrentUser() actor: AuthenticatedUser, @Param("campaignId") campaignId: string) {
    return this.campaigns.cancel(actor, campaignId);
  }

  @Post()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor("file", {
    limits: { files: 1, fields: 4, parts: 6, fileSize: CAMPAIGN_VIDEO_MAX + 1, fieldSize: 1_250_000 },
  }))
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: unknown,
    @UploadedFile(new ParseFilePipe({
      fileIsRequired: false,
      validators: [
        new MaxFileSizeValidator({
          maxSize: CAMPAIGN_VIDEO_MAX + 1,
          message: "Fayl hajmi 8 MB dan oshmasligi kerak.",
        }),
        new CampaignFileTypeValidator({ fileType: CAMPAIGN_FILE_TYPES }),
      ],
    })) file?: Express.Multer.File,
  ) {
    const campaign = await this.campaigns.create(actor, body, file);
    void this.worker.tick();
    return campaign;
  }
}
