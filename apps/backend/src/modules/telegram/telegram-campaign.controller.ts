import { Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { TelegramCampaignService } from "./telegram-campaign.service";
import { TelegramCampaignWorker } from "./telegram-campaign.worker";

@Controller("homepage/telegram-campaigns")
@Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
export class TelegramCampaignController {
  constructor(
    private readonly campaigns: TelegramCampaignService,
    private readonly worker: TelegramCampaignWorker,
  ) {}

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
}
