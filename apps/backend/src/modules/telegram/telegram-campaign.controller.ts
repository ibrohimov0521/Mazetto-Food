import { Body, Controller, FileTypeValidator, Get, Header, MaxFileSizeValidator, ParseFilePipe, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { CAMPAIGN_FILE_MAX, CAMPAIGN_FILE_TYPES, TelegramCampaignService } from "./telegram-campaign.service";

@Controller("homepage/telegram-campaigns")
@Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
export class TelegramCampaignController {
  constructor(private readonly campaigns: TelegramCampaignService) {}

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
  setQueue(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.campaigns.setQueuePaused(actor, body);
  }

  @Post(":campaignId/cancel")
  cancel(@CurrentUser() actor: AuthenticatedUser, @Param("campaignId") campaignId: string) {
    return this.campaigns.cancel(actor, campaignId);
  }

  @Post()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor("file", {
    limits: { files: 1, fields: 4, parts: 6, fileSize: CAMPAIGN_FILE_MAX, fieldSize: 1_250_000 },
  }))
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: unknown,
    @UploadedFile(new ParseFilePipe({
      fileIsRequired: false,
      validators: [
        new MaxFileSizeValidator({ maxSize: CAMPAIGN_FILE_MAX + 1 }),
        new FileTypeValidator({ fileType: CAMPAIGN_FILE_TYPES }),
      ],
    })) file?: Express.Multer.File,
  ) {
    return this.campaigns.create(actor, body, file);
  }
}
